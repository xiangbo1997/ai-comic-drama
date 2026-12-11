import { test, expect } from "@playwright/test";
import { AutomationConfigZ } from "@/lib/short-video/automation";
import { automationConfig } from "../../tests/fixtures/short-video-automation";
const task = {
  series: "这东西，凭什么？",
  enabled: true,
  schedulerStatus: "ENABLED",
  runAt: "09:00",
  timeZone: "Asia/Shanghai",
  videosPerDay: 3,
  nextRunAt: "2026-12-01T01:00:00Z",
  today: "2026-11-30",
  collectionUrl: "/short-videos/collection",
  days: [
    {
      date: "2026-11-30",
      status: "COMPLETED",
      ready: 3,
      items: [4, 5, 6].map((episode) => ({
        episode,
        status: "READY",
        title: `生活问题${episode}`,
        url: `/short-videos/v${episode}`,
        packageUrl: `/api/download?url=package${episode}`,
      })),
    },
    { date: "2026-11-29", status: "NEEDS_ATTENTION", ready: 0, items: [] },
  ],
};
for (const width of [375, 1280])
  test(`实际任务替代抽象新建表单，直接下载，宽${width}`, async ({ page }) => {
    await page.setViewportSize({ width, height: 900 });
    const writes: string[] = [];
    const errors: string[] = [];
    page.on("pageerror", (e) => errors.push(e.message));
    await page.route("**/api/short-videos/**", (route) => {
      if (route.request().method() !== "GET") {
        writes.push(route.request().url());
        return route.abort();
      }
      const url = new URL(route.request().url());
      if (url.pathname.endsWith("/science-daily"))
        return route.fulfill({ json: { task } });
      if (url.pathname.endsWith("/science-daily/settings"))
        return route.fulfill({
          json: {
            version: "a".repeat(64),
            config: AutomationConfigZ.parse({
              ...automationConfig,
              contentType: "LIFE_PHYSICS",
              videosPerDay: 3,
            }),
          },
        });
      if (url.pathname.endsWith("/capabilities"))
        return route.fulfill({
          json: { platforms: [], autoSubmitEnabled: true },
        });
      return route.fulfill({ json: { items: [], enabled: true } });
    });
    await page.goto("/science-task.html");
    await expect(page.getByText("《这东西，凭什么？》科普日更")).toBeVisible();
    await expect(page.getByText("已启用", { exact: true })).toBeVisible();
    await expect(page.getByText(/每天 3 条/)).toBeVisible();
    await expect(
      page.getByRole("link", { name: "下载完整发布包 004" })
    ).toHaveAttribute("href", "/api/download?url=package4");
    await expect(
      page.getByText("制作中断，待核对恢复", { exact: false })
    ).toBeVisible();
    await expect(
      page.getByRole("button", { name: "保存每日任务" })
    ).toHaveCount(0);
    await expect(page.getByText(/还没有每日任务/)).toHaveCount(0);
    await page.getByRole("button", { name: "刷新记录" }).click();
    await expect(page.getByText("已启用", { exact: true })).toBeVisible();
    expect(
      await page.evaluate(
        () => document.documentElement.scrollWidth <= innerWidth
      )
    ).toBe(true);
    expect(writes).toEqual([]);
    expect(errors).toEqual([]);
  });
test("状态接口失败不假报无任务，也不展示旧创建表单", async ({ page }) => {
  await page.route("**/api/short-videos/science-daily", (r) =>
    r.fulfill({ status: 503, json: { error: "private" } })
  );
  await page.goto("/science-task.html");
  await expect(page.getByRole("alert")).toContainText("任务状态读取失败");
  await expect(page.getByRole("button", { name: "保存每日任务" })).toHaveCount(
    0
  );
  await expect(page.getByText("已启用", { exact: true })).toHaveCount(0);
});
