import type { QueueMessage, SyncJobMessage } from "@traghetto/shared";
import { createApp } from "./app";
import type { Deps } from "./context";
import { dispatchDueProfiles, processSyncMessage } from "./sync/jobs";

const deps: Deps = { fetch: (input, init) => fetch(input, init), now: () => Date.now() };
const app = createApp(deps);

const handler: ExportedHandler<Env, QueueMessage> = {
  fetch: app.fetch,

  // Central scheduler (ADR 0003): dispatches due profiles to the queue.
  async scheduled(_controller, env) {
    const dispatched = await dispatchDueProfiles(env, deps.now());
    console.log(JSON.stringify({ event: "scheduler_tick", dispatched }));
  },

  // One bounded run per message (ADR 0008). Errors are recorded, then the message is acked.
  async queue(batch, env) {
    for (const message of batch.messages) {
      const body = message.body;
      if ("kind" in body) {
        // Wired in Task 8.
      } else {
        await processSyncMessage(env, deps, body satisfies SyncJobMessage);
      }
      message.ack();
    }
  },
};

export default handler;
