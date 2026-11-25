/**
 * Job lease helpers (ADR 0004). A lease is acquired with one conditional UPDATE, so two
 * concurrent invocations cannot both win. Times are Unix epoch milliseconds.
 */

export async function acquireJobLease(
  db: D1Database,
  jobId: string,
  owner: string,
  now: number,
  ttlMs: number,
): Promise<boolean> {
  const result = await db
    .prepare(
      `UPDATE sync_jobs
          SET status = 'running', lease_owner = ?1, lease_expires_at = ?2, updated_at = ?3,
              attempt = attempt + 1
        WHERE id = ?4
          AND status IN ('queued', 'running', 'deferred')
          AND (lease_expires_at IS NULL OR lease_expires_at < ?3)`,
    )
    .bind(owner, now + ttlMs, now, jobId)
    .run();
  return result.meta.changes === 1;
}

export async function releaseJobLease(
  db: D1Database,
  jobId: string,
  owner: string,
  now: number,
  status: "succeeded" | "failed" | "deferred",
): Promise<boolean> {
  const result = await db
    .prepare(
      `UPDATE sync_jobs
          SET status = ?1, lease_owner = NULL, lease_expires_at = NULL, updated_at = ?2,
              finished_at = CASE WHEN ?1 = 'deferred' THEN NULL ELSE ?2 END
        WHERE id = ?3 AND lease_owner = ?4`,
    )
    .bind(status, now, jobId, owner)
    .run();
  return result.meta.changes === 1;
}
