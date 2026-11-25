import { defineConfig } from "vitest/config";
import postgres from "./vitest.postgres.config";
export default defineConfig({
  ...postgres,
  test: {
    ...postgres.test,
    include: [
      "tests/lib/short-video-browser.test.ts",
      "tests/services/short-video-browser-driver.test.ts",
      "tests/integration/short-video-browser.postgres.ts",
    ],
    setupFiles: ["./tests/setup.ts"],
    coverage: {
      provider: "v8",
      reporter: ["text", "json-summary"],
      reportsDirectory: "/tmp/comic-browser-coverage",
      include: [
        "src/lib/short-video/browser.ts",
        "src/services/short-video/browser/*.ts",
      ],
      thresholds: { lines: 80, statements: 80, functions: 80 },
    },
  },
});
