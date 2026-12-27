import { defineConfig } from "@playwright/test";

// À lancer par `npm run test:e2e` : émulateurs et version de production sont préparés par tests/e2e/run.mjs.
export default defineConfig({
  testDir: "tests/e2e",
  outputDir: `${process.env.E2E_DIST ?? "node_modules/.tmp/e2e"}-resultats`,
  // Les émulateurs sont partagés et vidés entre les essais : un seul à la fois.
  workers: 1,
  timeout: 120_000,
  expect: { timeout: 20_000 },
  reporter: [["list"]],
  use: {
    baseURL: "http://localhost:4187",
    channel: "chrome",
    viewport: { width: 360, height: 640 },
    locale: "fr-FR",
    permissions: ["microphone"],
    actionTimeout: 20_000,
    launchOptions: {
      args: [
        "--use-fake-device-for-media-stream",
        "--use-fake-ui-for-media-stream",
        // Aucun accès réseau hors du poste : ni vrai Firebase, ni cartes, ni Telegram.
        "--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE localhost, EXCLUDE 127.0.0.1",
      ],
    },
  },
  webServer: {
    command: `npx vite preview --outDir "${process.env.E2E_DIST}" --port 4187 --strictPort`,
    url: "http://localhost:4187",
    reuseExistingServer: false,
  },
});
