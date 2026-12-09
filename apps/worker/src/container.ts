// Entry point for the optional container target (ADR 0013): the same Worker, run by workerd.
// workerd does not apply D1 migrations, so this applies the pending ones before the first event.
// The container's start script passes them in CB_MIGRATIONS (vars), read from migrations/.
import type { SyncJobMessage } from "@calendarbridge/shared";
import handler from "./index";

type Migration = { name: string; sql: string };
type ContainerEnv = Env & { CB_MIGRATIONS?: Migration[] };

let ready: Promise<void> | undefined;

/**
 * Splits a migration file into statements, dropping comments. Knows quotes and comments only:
 * shortcut: no BEGIN...END bodies (triggers); none in migrations/ yet, add when one appears.
 */
export function splitSql(sql: string): string[] {
  const statements: string[] = [];
  let current = "";
  for (let i = 0; i < sql.length; i++) {
    const ch = sql[i]!;
    if (ch === "-" && sql[i + 1] === "-") {
      const end = sql.indexOf("\n", i);
      i = end === -1 ? sql.length : end - 1;
    } else if (ch === "/" && sql[i + 1] === "*") {
      const end = sql.indexOf("*/", i + 2);
      i = end === -1 ? sql.length : end + 1;
    } else if (ch === "'" || ch === '"' || ch === "`") {
      const end = sql.indexOf(ch, i + 1); // a doubled quote is two adjacent strings: same text
      const stop = end === -1 ? sql.length : end + 1;
      current += sql.slice(i, stop);
      i = stop - 1;
    } else if (ch === ";") {
      if (current.trim()) statements.push(current.trim());
      current = "";
    } else {
      current += ch;
    }
  }
  if (current.trim()) statements.push(current.trim());
  return statements;
}

// Same bookkeeping table as `wrangler d1 migrations apply`, so the two stay interchangeable.
async function migrate(env: ContainerEnv): Promise<void> {
  await env.DB.exec(
    "CREATE TABLE IF NOT EXISTS d1_migrations (id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT UNIQUE, applied_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP NOT NULL)",
  );
  const { results } = await env.DB.prepare("SELECT name FROM d1_migrations").all<{
    name: string;
  }>();
  const applied = new Set(results.map((r) => r.name));
  for (const { name, sql } of env.CB_MIGRATIONS ?? []) {
    if (applied.has(name)) continue;
    if (!/^[\w.-]+$/.test(name)) throw new Error(`Invalid migration name: ${name}`);
    // One batch call is one transaction in workerd's D1: the schema change and its record land together.
    await env.DB.batch([
      ...splitSql(sql).map((statement) => env.DB.prepare(statement)),
      env.DB.prepare("INSERT INTO d1_migrations (name) VALUES (?)").bind(name),
    ]);
    console.log(JSON.stringify({ event: "migration_applied", name }));
  }
}

function ensureMigrated(env: ContainerEnv): Promise<void> {
  ready ??= migrate(env).catch((error: unknown) => {
    ready = undefined; // retry on the next event
    throw error;
  });
  return ready;
}

const container: ExportedHandler<ContainerEnv, SyncJobMessage> = {
  async fetch(request, env, ctx) {
    await ensureMigrated(env);
    return handler.fetch!(request, env, ctx);
  },
  async scheduled(controller, env, ctx) {
    await ensureMigrated(env);
    return handler.scheduled!(controller, env, ctx);
  },
  async queue(batch, env, ctx) {
    await ensureMigrated(env);
    return handler.queue!(batch, env, ctx);
  },
};

export default container;
