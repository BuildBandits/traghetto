import { applyD1Migrations, env } from "cloudflare:test";

await applyD1Migrations(env.DB, env.TEST_MIGRATIONS);

// Miniflare delivers queued messages to the real consumer, which would sync with the real providers
// while a test is running. Tests run the jobs themselves, so messages sent by the routes are dropped.
env.SYNC_QUEUE.send = async () => ({}) as QueueSendResponse;
env.SYNC_QUEUE.sendBatch = async () => ({}) as QueueSendBatchResponse;
