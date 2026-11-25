import {
  createExecutionContext,
  createMessageBatch,
  createScheduledController,
  env,
  getQueueResult,
  waitOnExecutionContext,
} from "cloudflare:test";
import { beforeEach, describe, expect, it } from "vitest";
import worker from "../src/index";
import { resetDb } from "./helpers";

beforeEach(resetDb);

describe("scheduled and queue handlers", () => {
  it("scheduler tick with no profiles dispatches nothing", async () => {
    const ctx = createExecutionContext();
    await worker.scheduled!(createScheduledController({ cron: "*/5 * * * *" }), env, ctx);
    await waitOnExecutionContext(ctx);
    expect(await env.DB.prepare("SELECT COUNT(*) AS n FROM sync_jobs").first("n")).toBe(0);
  });

  it("queue consumer acknowledges messages for unknown profiles", async () => {
    const batch = createMessageBatch("calendarbridge-sync", [
      {
        id: "m1",
        timestamp: new Date(),
        attempts: 1,
        body: { profileId: "missing", trigger: "schedule" as const },
      },
    ]);
    const ctx = createExecutionContext();
    await worker.queue!(batch, env, ctx);
    const result = await getQueueResult(batch, ctx);
    expect(result.explicitAcks).toEqual(["m1"]);
  });
});
