import { createApp } from "./app";

const app = createApp({ fetch: (input, init) => fetch(input, init), now: () => Date.now() });

const handler: ExportedHandler<Env> = {
  fetch: app.fetch,

  // Central scheduler (ADR 0003). Profile selection and dispatch arrive in 0.3.0.
  async scheduled(controller) {
    console.log(
      JSON.stringify({
        event: "scheduler_tick",
        cron: controller.cron,
        note: "sync not implemented yet; no profiles dispatched",
      }),
    );
  },

  // Sync job consumer. Acknowledges without doing work until the engine exists.
  async queue(batch) {
    for (const message of batch.messages) {
      console.log(
        JSON.stringify({
          event: "sync_job_skipped",
          messageId: message.id,
          note: "sync not implemented yet",
        }),
      );
      message.ack();
    }
  },
};

export default handler;
