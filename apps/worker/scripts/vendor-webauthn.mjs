/* global console, URL */
// Pre-bundles @simplewebauthn/server into one ESM file that Wrangler uploads as a separate module
// (find_additional_modules + rules in wrangler.jsonc). The main bundle then no longer carries
// ~340 KB of passkey code that every cold start had to parse, though only passkey routes use it.
// Runs on postinstall; the output is gitignored.
import { build } from "esbuild";
import { writeFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";

const outDir = fileURLToPath(new URL("../src/vendor/", import.meta.url));

await build({
  stdin: { contents: 'export * from "@simplewebauthn/server";', resolveDir: outDir + ".." },
  bundle: true,
  format: "esm",
  // Same resolution Wrangler uses for Workers.
  platform: "browser",
  conditions: ["workerd", "worker", "browser"],
  target: "es2022",
  minify: true,
  outfile: outDir + "webauthn.js",
  logLevel: "warning",
});
await writeFile(outDir + "webauthn.d.ts", 'export * from "@simplewebauthn/server";\n');
console.log("vendored @simplewebauthn/server -> apps/worker/src/vendor/webauthn.js");
