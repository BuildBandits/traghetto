/* global process, console */
// Deploys CalendarBridge: build, apply D1 migrations, then deploy the Worker.
// Migrations run first so new code never meets an old schema. On the very first deploy the D1
// database does not exist yet (wrangler deploy provisions it), so deploy first and migrate after.
import { spawnSync } from "node:child_process";

const run = (cmd, { capture = false } = {}) => {
  const res = spawnSync(cmd, {
    shell: true,
    stdio: capture ? ["inherit", "pipe", "pipe"] : "inherit",
    encoding: "utf8",
  });
  if (capture) {
    process.stdout.write(res.stdout ?? "");
    process.stderr.write(res.stderr ?? "");
  }
  return { ok: res.status === 0, output: `${res.stdout ?? ""}${res.stderr ?? ""}` };
};

const fail = (step) => {
  console.error(`\nDeploy failed at: ${step}`);
  process.exit(1);
};

if (!run("pnpm build").ok) fail("build");

const migrate = run("pnpm exec wrangler d1 migrations apply DB --remote", { capture: true });
if (migrate.ok) {
  if (!run("pnpm exec wrangler deploy").ok) fail("wrangler deploy");
} else if (/Couldn't find a D1 DB/i.test(migrate.output)) {
  console.log("\nFirst deploy: provisioning resources, then applying migrations.\n");
  if (!run("pnpm exec wrangler deploy").ok) fail("wrangler deploy");
  if (!run("pnpm exec wrangler d1 migrations apply DB --remote").ok) fail("migrations");
} else {
  fail("migrations");
}
