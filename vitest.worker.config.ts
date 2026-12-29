import { defineConfig } from "vitest/config";

// Serveur complet en local (Miniflare) : `npm run test:worker`. Un serveur par fichier, fichiers en parallèle.
export default defineConfig({
  test: { environment: "node", include: ["worker/test/**/*.test.ts"], testTimeout: 30_000, hookTimeout: 60_000 },
});
