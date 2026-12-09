/* global process, console */
// Starts CalendarBridge under workerd (ADR 0013, optional container target).
// workerd reads a wrangler.json but not environment variables or .dev.vars, so this writes one
// from the environment, then replaces itself with `workerd serve`.
import { spawn } from "node:child_process";
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const env = process.env;

// Same names as .dev.vars.example and apps/worker/src/env.d.ts.
const SECRETS = [
  "ENCRYPTION_KEY",
  "ENCRYPTION_KEY_ID",
  "ADMIN_PASSWORD",
  "PUBLIC_URL",
  "MICROSOFT_CLIENT_ID",
  "MICROSOFT_CLIENT_SECRET",
  "MICROSOFT_TENANT_ID",
  "GOOGLE_CLIENT_ID",
  "GOOGLE_CLIENT_SECRET",
];
for (const name of ["ENCRYPTION_KEY", "ADMIN_PASSWORD"]) {
  if (!env[name]) {
    console.error(`${name} is not set. See docs/deployment/container.md.`);
    process.exit(1);
  }
}

const migrationsDir = join(root, "migrations");
const migrations = readdirSync(migrationsDir)
  .filter((f) => f.endsWith(".sql"))
  .sort()
  .map((name) => ({ name, sql: readFileSync(join(migrationsDir, name), "utf8") }));

const vars = { APP_ENV: "container", CB_MIGRATIONS: migrations };
for (const name of SECRETS) if (env[name]) vars[name] = env[name];

// Mirrors wrangler.jsonc; workerd refuses fields it does not know (minify, observability, env).
const config = {
  name: "calendarbridge",
  main: env.CB_MAIN ?? join(root, "apps/worker/src/container.ts"),
  compatibility_date: "2026-11-01",
  vars,
  assets: {
    directory: join(root, "apps/web/dist"),
    binding: "ASSETS",
    not_found_handling: "single-page-application",
    run_worker_first: ["/api/*"],
  },
  d1_databases: [{ binding: "DB", database_name: "calendarbridge" }],
  queues: {
    producers: [{ binding: "SYNC_QUEUE", queue: "calendarbridge-sync" }],
    consumers: [{ queue: "calendarbridge-sync", max_batch_size: 1, max_retries: 3 }],
  },
  triggers: { crons: ["*/5 * * * *"] },
};
if (env.CB_MAIN) config.no_bundle = true;

// Holds secrets: keep it in the data directory, readable by this user only.
const dataDir = resolve(env.CB_DATA_DIR ?? join(root, ".data"));
mkdirSync(dataDir, { recursive: true });
const configPath = join(dataDir, "wrangler.json");
writeFileSync(configPath, JSON.stringify(config), { mode: 0o600 });

const workerd = env.CB_WORKERD ?? "workerd";
const port = env.PORT ?? "8787";
const child = spawn(workerd, ["serve", "--experimental", "-s", `http=*:${port}`, configPath], {
  cwd: dataDir,
  stdio: "inherit",
});
for (const signal of ["SIGINT", "SIGTERM"]) process.on(signal, () => child.kill(signal));
child.on("exit", (code, signal) => process.exit(code ?? (signal ? 1 : 0)));
