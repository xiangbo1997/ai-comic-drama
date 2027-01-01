import { defineConfig } from "@playwright/test";

// 没有设置语言环境时，Chromium 会把中文下载文件名写成 download。
process.env.LC_ALL ??= "C.UTF-8";

// 独立组件浏览器验收使用本地模拟数据，不启动需数据库的 Next 登录流程。
export default defineConfig({
  testDir: "./e2e/components",
  testMatch: "**/*.spec.ts",
  fullyParallel: true,
  workers: process.env.CI ? 2 : 4,
  forbidOnly: !!process.env.CI,
  timeout: 30_000,
  // 多个页面同时渲染时，5 秒的默认等待偶尔不够。
  expect: { timeout: 10_000 },
  reporter: "list",
  use: {
    baseURL: "http://127.0.0.1:4317",
    viewport: { width: 375, height: 812 },
    screenshot: "only-on-failure",
    trace: "retain-on-failure",
  },
  webServer: {
    command: "node e2e/components/server.mjs",
    url: "http://127.0.0.1:4317",
    reuseExistingServer: false,
    timeout: 60_000,
  },
});
