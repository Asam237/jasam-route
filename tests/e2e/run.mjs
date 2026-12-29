// Construit le site puis lance les essais dans le navigateur, sur un serveur Cloudflare local (Miniflare).
// Usage : npm run test:e2e [-- <arguments playwright>]
import { spawnSync } from "node:child_process";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(fileURLToPath(new URL("../..", import.meta.url)));
const dist = join(tmpdir(), "jasam-e2e-dist");
const env = { ...process.env, VITE_TELEGRAM_BOT_USERNAME: "bot_fictif", E2E_DIST: dist };
const run = (args) => spawnSync(process.execPath, args, { cwd: root, stdio: "inherit", env }).status ?? 1;

let status = run(["node_modules/vite/bin/vite.js", "build", "--outDir", dist, "--emptyOutDir", "--logLevel", "warn"]);
if (status === 0) status = run(["node_modules/@playwright/test/cli.js", "test", ...process.argv.slice(2)]);
process.exit(status);
