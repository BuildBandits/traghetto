import { Hono } from "hono";
import type { ApiError, HealthResponse } from "@calendarbridge/shared";
import pkg from "../package.json";

const app = new Hono<{ Bindings: Env }>().basePath("/api");

// Public health check: no secrets, bindings or infrastructure details.
app.get("/health", (c) => c.json<HealthResponse>({ status: "ok", version: pkg.version }));

app.notFound((c) =>
  c.json<ApiError>({ error: { category: "not_found", message: "Not found" } }, 404),
);

app.onError((err, c) => {
  console.error(JSON.stringify({ event: "unhandled_error", message: err.message }));
  return c.json<ApiError>(
    { error: { category: "unexpected_error", message: "Unexpected error" } },
    500,
  );
});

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
