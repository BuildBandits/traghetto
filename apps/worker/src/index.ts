import type { SyncJobMessage } from "@calendarbridge/shared";
import { createApp } from "./app";
import type { Deps } from "./context";
import { dispatchDueProfiles, processSyncMessage } from "./sync/jobs";

const deps: Deps = { fetch: (input, init) => fetch(input, init), now: () => Date.now() };
const app = createApp(deps);

const handler: ExportedHandler<Env, SyncJobMessage> = {
  fetch: app.fetch,

  // Central scheduler (ADR 0003): dispatches due profiles to the queue.
  async scheduled(_controller, env) {
    const dispatched = await dispatchDueProfiles(env, deps.now());
    console.log(JSON.stringify({ event: "scheduler_tick", dispatched }));
  },

  // One bounded run per message (ADR 0008). Errors are recorded, then the message is acked.
  async queue(batch, env) {
    for (const message of batch.messages) {
      await processSyncMessage(env, deps, message.body);
      message.ack();
    }
  },
};

export default handler;
