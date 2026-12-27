// Lance les essais de bout en bout sur les émulateurs locaux (projet fictif demo-jasam-route).
// Usage : npm run test:e2e [-- <arguments playwright>]
import { spawnSync } from "node:child_process";
import { existsSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(fileURLToPath(new URL("../..", import.meta.url)));
const project = "demo-jasam-route";
const dist = join(tmpdir(), "jasam-e2e-dist");
const stubLog = join(tmpdir(), "jasam-e2e-telegram.log");
const lib = join(root, "functions", "lib");
const created = [];

function temp(path, content) {
  if (existsSync(path)) return;
  writeFileSync(path, content);
  created.push(path);
}

const env = {
  ...process.env,
  VITE_FIREBASE_API_KEY: "fake-api-key",
  VITE_FIREBASE_AUTH_DOMAIN: `${project}.firebaseapp.com`,
  VITE_FIREBASE_PROJECT_ID: project,
  VITE_FIREBASE_STORAGE_BUCKET: `${project}.appspot.com`,
  VITE_FIREBASE_MESSAGING_SENDER_ID: "1",
  VITE_FIREBASE_APP_ID: "1:1:web:e2e",
  VITE_USE_EMULATORS: "true",
  VITE_APPCHECK_SITE_KEY: "",
  VITE_TELEGRAM_BOT_USERNAME: "bot_fictif",
  E2E_DIST: dist,
  TELEGRAM_STUB_LOG: stubLog,
};

const run = (args, extra = {}) =>
  spawnSync(process.execPath, args, { cwd: root, stdio: "inherit", env: { ...env, ...extra } }).status ?? 1;
const bin = (p) => join(root, "node_modules", p);

let status = 1;
try {
  const hadLib = existsSync(lib);
  if (!hadLib) created.push(lib);
  status = run([bin("typescript/bin/tsc"), "-p", "functions/tsconfig.json"]);
  if (status === 0) status = run([bin("vite/bin/vite.js"), "build", "--outDir", dist, "--emptyOutDir", "--logLevel", "warn"]);
  if (status === 0) {
    rmSync(stubLog, { force: true });
    temp(join(root, "functions", `.env.${project}`), "ADMIN_EMAILS=admin@e2e.test\nAPP_URL=http://localhost:4187\nADMIN_TELEGRAM_CHAT_ID=\n");
    temp(join(root, "functions", ".secret.local"), "TELEGRAM_BOT_TOKEN=fictif\nTELEGRAM_WEBHOOK_SECRET=fictif\n");
    const extra = process.argv.slice(2).join(" ");
    status = run(
      [
        bin("firebase-tools/lib/bin/firebase.js"), "emulators:exec", "--project", project,
        "--only", "auth,firestore,storage,functions", `npx playwright test ${extra}`,
      ],
      { NODE_OPTIONS: `--require ${join(root, "tests/e2e/telegram-stub.cjs").replaceAll("\\", "/")}` },
    );
  }
} finally {
  for (const p of created) rmSync(p, { recursive: true, force: true });
}
process.exit(status);
