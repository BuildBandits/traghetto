import { ProviderError } from "@traghetto/core";
import { acquireJobLease, releaseJobLease } from "@traghetto/database";
import type { SyncJobMessage } from "@traghetto/shared";
import { type Deps, randomId } from "../context";
import { runCleanup } from "./cleanup";
import { type ProfileRow, recordRun, runProfile } from "./engine";
import { runTwoWay } from "./twoway";

const LEASE_MS = 5 * 60 * 1000;
const MAX_DISPATCH_PER_TICK = 50;
const BACKOFF_MINUTES = 30;

/**
 * Cron ticks do not arrive at exact intervals. Without this margin, a tick a few milliseconds
 * early skipped the profile until the next one: every 5 minutes became every 10.
 */
const TICK_JITTER_MS = 60_000;

/** Central scheduler (ADR 0003): one queue message per due profile. */
export async function dispatchDueProfiles(env: Env, now: number): Promise<number> {
  const { results } = await env.DB.prepare(
    `SELECT id, sync_interval_minutes FROM sync_profiles
      WHERE ((enabled = 1 AND health_status NOT IN ('paused', 'reauth_required'))
          OR removing_at IS NOT NULL)
        AND (next_run_at IS NULL OR next_run_at <= ?)
      ORDER BY next_run_at LIMIT ?`,
  )
    .bind(now + TICK_JITTER_MS, MAX_DISPATCH_PER_TICK)
    .all<{ id: string; sync_interval_minutes: number }>();

  if (results.length > 0) {
    await env.SYNC_QUEUE.sendBatch(
      results.map((p) => ({
        body: { profileId: p.id, trigger: "schedule" } satisfies SyncJobMessage,
      })),
    );
    // Claim the slot now so the next tick does not dispatch the same profile again.
    await env.DB.batch(
      results.map((p) =>
        env.DB.prepare("UPDATE sync_profiles SET next_run_at = ? WHERE id = ?").bind(
          now + p.sync_interval_minutes * 60_000,
          p.id,
        ),
      ),
    );
  }
  // Each user's retention (Settings → Keep activity for), 30 days by default. One delete per
  // user on the (user_id, started_at/created_at) indexes: D1 reads only the rows it deletes. A
  // single delete with a per-row retention lookup scanned the whole table on every tick.
  const { results: retention } = await env.DB.prepare(
    `SELECT u.id, COALESCE(s.activity_retention_days, 30) AS days
       FROM users u LEFT JOIN user_settings s ON s.user_id = u.id`,
  ).all<{ id: string; days: number }>();
  await env.DB.batch([
    ...retention.flatMap((u) => [
      env.DB.prepare("DELETE FROM sync_runs WHERE user_id = ? AND started_at < ?").bind(
        u.id,
        now - u.days * 86_400_000,
      ),
      env.DB.prepare("DELETE FROM sync_conflicts WHERE user_id = ? AND created_at < ?").bind(
        u.id,
        now - u.days * 86_400_000,
      ),
    ]),
    env.DB.prepare("DELETE FROM auth_challenges WHERE expires_at < ?").bind(now),
    // Ended sessions go with their device details (privacy policy).
    env.DB.prepare("DELETE FROM sessions WHERE revoked_at IS NOT NULL OR expires_at < ?").bind(now),
  ]);
  return results.length;
}

/** Runs one profile under a lease. Never throws for provider errors: they are recorded. */
export async function processSyncMessage(env: Env, deps: Deps, msg: SyncJobMessage): Promise<void> {
  const now = deps.now();
  const profile = await env.DB.prepare("SELECT * FROM sync_profiles WHERE id = ?")
    .bind(msg.profileId)
    .first<ProfileRow>();
  if (!profile) return;
  if (profile.removing_at !== null) return processCleanup(env, deps, profile);
  if (!profile.enabled || profile.health_status === "paused") return;

  // One active job per profile (unique partial index); reuse it if it exists.
  await env.DB.prepare(
    `INSERT INTO sync_jobs (id, profile_id, user_id, status, created_at, updated_at)
     VALUES (?1, ?2, ?3, 'queued', ?4, ?4) ON CONFLICT DO NOTHING`,
  )
    .bind(randomId(), profile.id, profile.user_id, now)
    .run();
  const job = await env.DB.prepare(
    "SELECT id FROM sync_jobs WHERE profile_id = ? AND status IN ('queued', 'running', 'deferred')",
  )
    .bind(profile.id)
    .first<{ id: string }>();
  if (!job) return;
  const owner = randomId();
  if (!(await acquireJobLease(env.DB, job.id, owner, now, LEASE_MS))) {
    console.log(JSON.stringify({ event: "sync_skipped_locked", profileId: profile.id }));
    return;
  }

  try {
    const result =
      profile.direction === "bidirectional"
        ? await runTwoWay(env, deps, profile)
        : await runProfile(env, deps, profile);
    await recordRun(env, profile, msg.trigger, now, deps.now(), result);
    await releaseJobLease(
      env.DB,
      job.id,
      owner,
      deps.now(),
      result.outcome === "partial" ? "deferred" : "succeeded",
    );
    if (result.more) {
      await env.SYNC_QUEUE.send({ profileId: profile.id, trigger: "continuation" });
    }
    console.log(JSON.stringify({ event: "sync_run", profileId: profile.id, ...result }));
  } catch (err) {
    const category = err instanceof ProviderError ? err.category : "unexpected_error";
    const health = category === "authentication_required" ? "reauth_required" : "degraded";
    const retryAt =
      category === "rate_limited" || category === "provider_unavailable"
        ? deps.now() + BACKOFF_MINUTES * 60_000
        : null;
    await env.DB.prepare(
      `UPDATE sync_profiles SET health_status = ?1, health_reason = ?2, last_run_at = ?3,
         next_run_at = COALESCE(?4, next_run_at), updated_at = ?3 WHERE id = ?5`,
    )
      .bind(
        health,
        // The answer about an empty calendar link holds until the deletion is finished.
        retryAt && profile.health_reason === "empty_feed_confirmed"
          ? profile.health_reason
          : category,
        deps.now(),
        retryAt,
        profile.id,
      )
      .run();
    await recordRun(env, profile, msg.trigger, now, deps.now(), {
      outcome: "failed",
      created: 0,
      updated: 0,
      deleted: 0,
      skipped: 0,
      calls: 0,
      errorCategory: category,
      errorMessage: err instanceof Error ? err.message : "unknown",
    });
    await releaseJobLease(env.DB, job.id, owner, deps.now(), "failed");
    // Message only: provider errors never contain tokens (see requestToken).
    console.warn(
      JSON.stringify({
        event: "sync_failed",
        profileId: profile.id,
        category,
        message: err instanceof Error ? err.message : "unknown",
      }),
    );
  }
}

/** One slice of removing a profile's copies, under the profile lease (ADR 0012). */
async function processCleanup(env: Env, deps: Deps, profile: ProfileRow): Promise<void> {
  try {
    const result = await withProfileLease(env, deps, profile, () => runCleanup(env, deps, profile));
    if (result === null) return; // A run holds the lease; the scheduler retries.
    if (result.remaining > 0) {
      await env.DB.prepare(
        "UPDATE sync_profiles SET health_status = 'unknown', health_reason = NULL WHERE id = ?",
      )
        .bind(profile.id)
        .run();
      await env.SYNC_QUEUE.send({ profileId: profile.id, trigger: "continuation" });
    }
    console.log(JSON.stringify({ event: "profile_cleanup", profileId: profile.id, ...result }));
  } catch (err) {
    const category = err instanceof ProviderError ? err.category : "unexpected_error";
    // Shown on the profile; the scheduler retries later, or the person deletes without cleanup.
    await env.DB.prepare(
      `UPDATE sync_profiles SET health_status = 'degraded', health_reason = ?1,
         next_run_at = ?2, updated_at = ?3 WHERE id = ?4`,
    )
      .bind(category, deps.now() + BACKOFF_MINUTES * 60_000, deps.now(), profile.id)
      .run();
    console.warn(
      JSON.stringify({ event: "profile_cleanup_failed", profileId: profile.id, category }),
    );
  }
}

/**
 * Runs fn while holding the profile's job lease, so it never overlaps a sync run.
 * Returns null when a run currently holds the lease.
 */
export async function withProfileLease<T>(
  env: Env,
  deps: Deps,
  profile: { id: string; user_id: string },
  fn: () => Promise<T>,
): Promise<T | null> {
  const now = deps.now();
  await env.DB.prepare(
    `INSERT INTO sync_jobs (id, profile_id, user_id, status, created_at, updated_at)
     VALUES (?1, ?2, ?3, 'queued', ?4, ?4) ON CONFLICT DO NOTHING`,
  )
    .bind(randomId(), profile.id, profile.user_id, now)
    .run();
  const job = await env.DB.prepare(
    "SELECT id FROM sync_jobs WHERE profile_id = ? AND status IN ('queued', 'running', 'deferred')",
  )
    .bind(profile.id)
    .first<{ id: string }>();
  const owner = randomId();
  if (!job || !(await acquireJobLease(env.DB, job.id, owner, now, LEASE_MS))) return null;
  try {
    return await fn();
  } finally {
    await releaseJobLease(env.DB, job.id, owner, deps.now(), "succeeded");
  }
}
