import { defineConfig } from "@playwright/test";

// À lancer par `npm run test:e2e`, qui construit d'abord le site.
export default defineConfig({
  testDir: "tests/e2e",
  outputDir: `${process.env.E2E_DIST ?? "node_modules/.tmp/e2e"}-resultats`,
  // Chaque processus a son propre serveur et sa propre base (helpers.ts).
  workers: Number(process.env.E2E_WORKERS ?? 4),
  fullyParallel: true,
  timeout: 120_000,
  expect: { timeout: 20_000 },
  reporter: [["list"]],
  use: {
    channel: "chrome",
    viewport: { width: 360, height: 640 },
    locale: "fr-FR",
    permissions: ["microphone"],
    actionTimeout: 20_000,
    launchOptions: {
      args: [
        "--use-fake-device-for-media-stream",
        "--use-fake-ui-for-media-stream",
        // Aucun accès réseau hors du poste : ni cartes, ni Telegram.
        "--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE localhost, EXCLUDE 127.0.0.1",
      ],
    },
  },
});
