import { defineConfig } from "vitest/config";
import postgres from "./vitest.postgres.config";

// 复用隔离库强制校验，同时统计每日任务新增逻辑的定向覆盖率。
export default defineConfig({
  ...postgres,
  test: {
    ...postgres.test,
    include: [
      "tests/integration/short-video-automation.postgres.ts",
      "tests/lib/short-video-automation.test.ts",
    ],
    setupFiles: ["./tests/setup.ts"],
    coverage: {
      provider: "v8",
      reporter: ["text", "json-summary"],
      reportsDirectory: "/tmp/ai-comic-automation-coverage",
      include: [
        "src/lib/short-video/automation.ts",
        "src/services/short-video/automation*.ts",
      ],
      thresholds: { lines: 80, functions: 80, statements: 80 },
    },
  },
});
