/* global process, console */
// Deploys Traghetto: build, apply D1 migrations, then deploy the Worker.
// Migrations run first so new code never meets an old schema. On the very first deploy the D1
// database does not exist yet (wrangler deploy provisions it), so deploy first and migrate after.
// Deploy-only options, applied through a temporary copy of wrangler.jsonc so the shared default
// stays untouched: `--no-workers-dev` turns the workers.dev address off; `--with-email` adds the
// optional EMAIL binding (Cloudflare Email Service) for the e-mail report.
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
const extra = [
  process.argv.includes("--no-workers-dev") && '"workers_dev": false,',
  process.argv.includes("--with-email") && '"send_email": [{ "name": "EMAIL", "remote": true }],',
].filter(Boolean);
if (extra.length) {
  const config = readFileSync("wrangler.jsonc", "utf8").replace(
    /^\{/m,
    `{\n  ${extra.join("\n  ")}`,
  );
  if (!config.includes(extra[0])) fail("deploy options (no top-level { found)");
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
