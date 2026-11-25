import {
  createExecutionContext,
  createMessageBatch,
  createScheduledController,
  env,
  getQueueResult,
  waitOnExecutionContext,
} from "cloudflare:test";
import { describe, expect, it } from "vitest";
import worker from "../src/index";

describe("scheduled and queue handlers (0.1.0 stubs)", () => {
  it("scheduler tick completes without dispatching jobs", async () => {
    const ctx = createExecutionContext();
    await worker.scheduled!(createScheduledController({ cron: "*/5 * * * *" }), env, ctx);
    await waitOnExecutionContext(ctx);
    const jobs = await env.DB.prepare("SELECT COUNT(*) AS n FROM sync_jobs").first<{ n: number }>();
    expect(jobs?.n).toBe(0);
  });

  it("queue consumer acknowledges messages", async () => {
    const batch = createMessageBatch("calendarbridge-sync", [
      { id: "m1", timestamp: new Date(), attempts: 1, body: { profileId: "p1" } },
    ]);
    const ctx = createExecutionContext();
    await worker.queue!(batch, env, ctx);
    const result = await getQueueResult(batch, ctx);
    expect(result.explicitAcks).toEqual(["m1"]);
  });
});
