/* global process, console */
// Deploys Traghetto: build, apply D1 migrations, then deploy the Worker.
// Migrations run first so new code never meets an old schema. On the very first deploy the D1
// database does not exist yet (wrangler deploy provisions it), so deploy first and migrate after.
// `pnpm run deploy --no-workers-dev` turns the workers.dev address off for this deploy only,
// through a temporary copy of wrangler.jsonc, leaving the shared default untouched.
import { spawnSync } from "node:child_process";
import { readFileSync, rmSync, writeFileSync } from "node:fs";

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

let deployCmd = "pnpm exec wrangler deploy";
const tempConfig = ".wrangler.deploy.jsonc";
if (process.argv.includes("--no-workers-dev")) {
  const config = readFileSync("wrangler.jsonc", "utf8").replace(
    /^\{/m,
    '{\n  "workers_dev": false,',
  );
  if (!config.includes('"workers_dev": false')) fail("--no-workers-dev (no top-level { found)");
  writeFileSync(tempConfig, config);
  process.on("exit", () => rmSync(tempConfig, { force: true }));
  deployCmd += ` --config ${tempConfig}`;
}

const migrate = run("pnpm exec wrangler d1 migrations apply DB --remote", { capture: true });
if (migrate.ok) {
  if (!run(deployCmd).ok) fail("wrangler deploy");
} else if (/Couldn't find a D1 DB/i.test(migrate.output)) {
  console.log("\nFirst deploy: provisioning resources, then applying migrations.\n");
  if (!run(deployCmd).ok) fail("wrangler deploy");
  if (!run("pnpm exec wrangler d1 migrations apply DB --remote").ok) fail("migrations");
} else {
  fail("migrations");
}
