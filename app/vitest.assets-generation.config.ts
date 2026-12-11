import { defineConfig } from "vitest/config";
import postgres from "./vitest.postgres.config";
export default defineConfig({
  ...postgres,
  test: {
    ...postgres.test,
    include: [
      "tests/integration/asset-generation.postgres.ts",
      "tests/services/assets/*.test.ts",
    ],
    coverage: {
      provider: "v8",
      reporter: ["text", "json-summary"],
      reportsDirectory:
        "../.codex/artifacts/asset-library-implementation-20261204/generation-coverage",
      include: [
        "src/services/assets/generation.ts",
        "src/services/assets/generation-provider.ts",
        "src/services/assets/private-media.ts",
        "src/services/assets/extraction.ts",
        "src/services/assets/worker.ts",
        "src/services/assets/worker-state.ts",
      ],
    },
  },
});
