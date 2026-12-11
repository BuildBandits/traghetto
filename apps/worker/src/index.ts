import type { QueueMessage, SyncJobMessage } from "@traghetto/shared";
import { createApp } from "./app";
import type { Deps } from "./context";
import { MailError } from "./mail/sender";
import { dispatchDueReports, processReportMessage } from "./report/jobs";
import { dispatchDueProfiles, processSyncMessage } from "./sync/jobs";

const deps: Deps = { fetch: (input, init) => fetch(input, init), now: () => Date.now() };
const app = createApp(deps);

const handler: ExportedHandler<Env, QueueMessage> = {
  fetch: app.fetch,

  // Central scheduler (ADR 0003): dispatches due profiles to the queue.
  async scheduled(_controller, env) {
    const dispatched = await dispatchDueProfiles(env, deps.now());
    let reports = 0;
    try {
      reports = await dispatchDueReports(env, deps.now());
    } catch {
      // Never details: they could contain addresses.
      console.log(JSON.stringify({ event: "report_dispatch_failed" }));
    }
    console.log(JSON.stringify({ event: "scheduler_tick", dispatched, reports }));
  },

  // One bounded run per message (ADR 0008). Errors are recorded, then the message is acked.
  async queue(batch, env) {
    for (const message of batch.messages) {
      const body = message.body;
      if ("kind" in body) {
        try {
          await processReportMessage(env, deps, body);
        } catch (err) {
          // Only a temporary send failure is retried; anything else is acked below.
          if (err instanceof MailError && err.kind === "temporary") {
            message.retry(
              err.retryDelaySeconds ? { delaySeconds: err.retryDelaySeconds } : undefined,
            );
            continue;
          }
          console.log(JSON.stringify({ event: "report_job_failed" }));
        }
      } else {
        await processSyncMessage(env, deps, body satisfies SyncJobMessage);
      }
      message.ack();
    }
  },
};

export default handler;
