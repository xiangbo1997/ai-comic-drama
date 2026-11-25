import { expect, test, type Page } from "@playwright/test";
import { automationConfig } from "../../tests/fixtures/short-video-automation";
async function setup(page: Page, enabled = true) {
  const tasks: Record<string, unknown>[] = [];
  const writes: { path: string; body: Record<string, unknown> }[] = [];
  await page.route("**/api/short-videos/**", async (route) => {
    const path = new URL(route.request().url()).pathname.split(
      "/api/short-videos/"
    )[1];
    if (route.request().method() !== "GET") {
      const body = route.request().postDataJSON();
      writes.push({ path, body });
      if (path === "automations")
        tasks.push({
          id: "a1",
          version: 1,
          enabled: false,
          name: "每日猫咪",
          config: body.config,
          nextRunAt: "2026-11-25T01:00:00Z",
          days: [],
        });
      if (path.endsWith("/actions")) {
        tasks[0].enabled = body.action !== "pause";
        tasks[0].version = Number(tasks[0].version) + 1;
      }
      return route.fulfill({ json: tasks[0] });
    }
    if (path === "automations")
      return route.fulfill({ json: { items: tasks, enabled } });
    if (path === "capabilities")
      return route.fulfill({
        json: {
          automationEnabled: enabled,
          autoSubmitEnabled: true,
          platforms: [{ platform: "DOUYIN", publish: "MANUAL" }],
        },
      });
    if (path === "models")
      return route.fulfill({
        json: {
          items: [
            {
              id: "llm",
              selectedModel: "text-model",
              provider: { category: "LLM", name: "文本" },
            },
            {
              id: "image",
              selectedModel: "image-model",
              provider: { category: "IMAGE", name: "图片" },
            },
          ],
        },
      });
    if (path === "templates")
      return route.fulfill({
        json: { items: [{ id: "template", name: "打工动物" }] },
      });
    if (path.startsWith("accounts"))
      return route.fulfill({
        json: {
          items: [
            {
              id: "account",
              platform: "DOUYIN",
              displayName: "我的抖音",
              mode: "MANUAL",
            },
          ],
        },
      });
    return route.fulfill({ json: {} });
  });
  return { tasks, writes };
}
test("无需账号即可创建打包任务、费用授权、启停和立即执行；小屏无溢出", async ({
  page,
}) => {
  const { writes } = await setup(page);
  await page.goto("/short-video-automation.html");
  await expect(page.getByText(/无需绑定抖音账号/)).toBeVisible();
  await expect(page.getByLabel("抖音发布账号")).toHaveCount(0);
  await expect(page.getByLabel("发布方式")).toHaveCount(0);
  await page.getByLabel("任务名称").fill("每日猫咪");
  await page.getByLabel("搜索与创作方向").fill("猫咪打工");
  await page
    .getByLabel("我同意启用后每天自动调用所选模型，供应方可能另行收费")
    .check();
  await page.getByRole("button", { name: "保存每日任务" }).click();
  await expect(page.getByRole("heading", { name: "每日猫咪" })).toBeVisible();
  expect(writes[0].body.config).toMatchObject({
    query: "猫咪打工",
    allowPaidCalls: true,
    renderMode: "motion",
    publishMode: "PACKAGE",
    accountId: null,
  });
  await page.getByRole("button", { name: "启用", exact: true }).click();
  await expect(
    page.getByRole("button", { name: "暂停", exact: true })
  ).toBeVisible();
  await page.getByRole("button", { name: "立即执行今天的任务" }).click();
  await page.getByRole("button", { name: "暂停", exact: true }).click();
  expect(writes.slice(1).map((x) => x.body.action)).toEqual([
    "enable",
    "run_now",
    "pause",
  ]);
  await expect(page.getByRole("button", { name: "修改设置" })).toBeEnabled();
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= window.innerWidth
    )
  ).toBe(true);
});
test("运行开关关闭时可保存计划但不能启用", async ({ page }) => {
  const { tasks } = await setup(page, false);
  tasks.push({
    id: "a1",
    version: 1,
    enabled: false,
    name: "已有任务",
    config: automationConfig,
    nextRunAt: "2026-11-25T01:00:00Z",
    days: [],
  });
  await page.goto("/short-video-automation.html");
  await expect(
    page.getByRole("button", { name: "启用", exact: true })
  ).toBeDisabled();
  await expect(page.getByText(/每日任务运行开关尚未开启/)).toBeVisible();
});
test("历史提供已完成发布包下载，未完成条目不能下载且不声称发布成功", async ({
  page,
}) => {
  const { tasks } = await setup(page);
  tasks.push({
    id: "a1",
    version: 1,
    enabled: true,
    name: "待接入任务",
    config: { ...automationConfig, publishMode: "AUTO" },
    nextRunAt: "2026-11-25T01:00:00Z",
    days: [
      {
        id: "day",
        localDate: "2026-11-24",
        status: "COMPLETED",
        allocatedCredits: 30,
        items: [
          {
            id: "item",
            slot: 0,
            status: "PACKAGE_READY",
            videoId: "video1",
            errorSummary: null,
          },
        ],
      },
    ],
  });
  await page.goto("/short-video-automation.html");
  await expect(
    page.getByRole("link", { name: "下载完整发布包 1" })
  ).toHaveAttribute(
    "href",
    "/api/short-videos/automations/a1/items/item/package"
  );
  await expect(page.getByText("发布包已就绪，待下载")).toBeVisible();
  await expect(page.getByRole("link", { name: "打开作品 1" })).toHaveAttribute(
    "href",
    "/short-videos/video1"
  );
  await expect(page.getByText("预算已分配 30 积分")).toBeVisible();
  await expect(page.getByText("已发布", { exact: true })).toHaveCount(0);
});
