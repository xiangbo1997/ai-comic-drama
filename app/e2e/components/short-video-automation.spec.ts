import { expect, test, type Page } from "@playwright/test";
import { AutomationConfigZ } from "@/lib/short-video/automation";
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
          name: (body.config as { name: string }).name,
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
    if (path === "skills")
      return route.fulfill({
        json: {
          items: [
            {
              id: "sound-skill",
              name: "声波对照动画",
              version: 2,
              enabled: true,
            },
          ],
        },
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
  await expect(page.getByText(/生活物理使用专用原理动画/)).toBeVisible();
  await page.getByLabel("要做的视频种类").selectOption("ABSTRACT");
  await expect(page.getByLabel("抖音发布账号")).toHaveCount(0);
  await expect(page.getByLabel("生成后的发布方式")).toHaveValue("PACKAGE");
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

for (const width of [390, 1366]) {
  test(`生活物理场景/来源/Skill保存、等待反馈、失败保留与重试 ${width}`, async ({
    page,
  }) => {
    await page.setViewportSize({ width, height: 900 });
    const { writes } = await setup(page);
    let release!: () => void;
    const waiting = new Promise<void>((resolve) => {
      release = resolve;
    });
    let rejected = false;
    await page.route("**/api/short-videos/automations", async (route) => {
      if (route.request().method() !== "POST" || rejected)
        return route.fallback();
      rejected = true;
      await waiting;
      await route.fulfill({
        status: 409,
        json: { error: { message: "所选 Skill 已修改，请重新选择" } },
      });
    });
    await page.goto("/short-video-automation.html");
    await expect(page.getByLabel("选题来源平台")).toHaveValue("XIAOHONGSHU");
    await page.getByLabel("生活物理种类").selectOption("SOUND");
    await page.getByLabel("动画 Skill（可选）").selectOption("sound-skill");
    await page.getByLabel("任务名称").fill("声音科普定时任务");
    await expect(page.getByLabel("图片模型", { exact: true })).toHaveCount(0);
    await page.getByLabel("生成后的发布方式").selectOption("AUTO");
    await expect(
      page.getByText(/小红书自动发布通道尚未接入或核验/)
    ).toBeVisible();
    await page.getByLabel("生成后的发布方式").selectOption("PACKAGE");
    await page.getByRole("button", { name: "保存每日任务" }).click();
    await expect(
      page.getByRole("button", { name: "正在保存任务设置…" })
    ).toBeDisabled();
    await expect(page.getByLabel("生活物理种类")).toBeDisabled();
    release();
    await expect(page.getByRole("alert")).toContainText("所选 Skill 已修改");
    await expect(page.getByLabel("任务名称")).toHaveValue("声音科普定时任务");
    await expect(page.getByLabel("生活物理种类")).toHaveValue("SOUND");
    await page.getByRole("button", { name: "保存每日任务" }).click();
    await expect(
      page.getByRole("heading", { name: "声音科普定时任务", exact: true })
    ).toBeVisible();
    expect(writes[0].body.config).toMatchObject({
      contentType: "LIFE_PHYSICS",
      scienceCategory: "SOUND",
      sourcePlatforms: ["XIAOHONGSHU"],
      scienceSkills: [{ id: "sound-skill", version: 2 }],
      deliveryMode: "PACKAGE",
      targetPlatform: "XIAOHONGSHU",
    });
    expect(
      await page.evaluate(
        () => document.documentElement.scrollWidth <= window.innerWidth
      )
    ).toBe(true);
  });
  test(`现有科普任务1直接修改，刷新后恢复已存场景 ${width}`, async ({
    page,
  }) => {
    await page.setViewportSize({ width, height: 900 });
    await setup(page);
    let config = AutomationConfigZ.parse({
      ...automationConfig,
      contentType: "LIFE_PHYSICS",
      videosPerDay: 3,
      scienceCategory: "SOUND",
      sourcePlatforms: ["XIAOHONGSHU"],
      targetPlatform: "XIAOHONGSHU",
    });
    const changed: unknown[] = [];
    await page.route(
      "**/api/short-videos/science-daily/settings",
      async (route) => {
        if (route.request().method() === "PATCH") {
          const body = route.request().postDataJSON();
          changed.push(body);
          config = body.config;
          return route.fulfill({
            json: { saved: true, version: "b".repeat(64) },
          });
        }
        return route.fulfill({ json: { config, version: "a".repeat(64) } });
      }
    );
    await page.goto("/short-video-automation.html?legacy=1");
    await expect(
      page.getByRole("heading", { name: "修改：生活物理科普定时任务1" })
    ).toBeVisible();
    await expect(page.getByLabel("每天开始制作时间")).toBeDisabled();
    await expect(page.getByLabel("生活物理种类")).toHaveValue("SOUND");
    await page.getByLabel("生活物理种类").selectOption("OPTICS");
    await page.getByRole("button", { name: "保存修改" }).click();
    await expect(page.getByRole("status")).toContainText("下次批次生效");
    expect(changed[0]).toMatchObject({
      expectedVersion: "a".repeat(64),
      config: { scienceCategory: "OPTICS" },
    });
    await page.reload();
    await expect(page.getByLabel("生活物理种类")).toHaveValue("OPTICS");
    await page.screenshot({
      path: `../.codex/artifacts/science-automation-20261211/task1-${width}.png`,
      fullPage: true,
    });
    expect(
      await page.evaluate(
        () => document.documentElement.scrollWidth <= window.innerWidth
      )
    ).toBe(true);
  });
}
