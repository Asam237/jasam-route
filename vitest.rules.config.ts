import { defineConfig } from "vitest/config";

// Tests des règles Firestore et Storage : `npm run test:rules` (émulateurs requis).
// `npm test` utilise vite.config.ts et n'inclut pas ces fichiers.
export default defineConfig({
  test: {
    environment: "node",
    include: ["tests/rules/**/*.test.ts"],
    testTimeout: 30_000,
    hookTimeout: 60_000,
  },
});
