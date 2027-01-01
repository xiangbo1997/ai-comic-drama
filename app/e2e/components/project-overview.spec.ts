import { expect, test } from "@playwright/test";

test.beforeEach(({ page }) =>
  page.route("**/api/ai-models/metrics**", (route) =>
    route.fulfill({ json: { days: 30, truncated: false, models: [] } })
  )
);

const overview = {
  project: {
    id: "overview-project",
    title: "测试项目",
    status: "DRAFT",
    episodeNumber: 1,
  },
  stages: [
    { id: "G0", state: "ready", detail: "需求已确认", locked: false },
    { id: "G1", state: "blocked", detail: "缺少骨架审核", locked: false },
  ],
  stageSummary: {
    ready: 1,
    blocked: 1,
    stale: 0,
    running: 0,
    unknown: 0,
    nextGate: "G1",
    nextAction: "处理故事骨架",
  },
  tasks: [
    {
      id: "unknown-task",
      source: "generation",
      status: "UNKNOWN",
      errorCode: "unknown_result",
      error: null,
      retryable: false,
      mayHaveCharged: null,
      operationId: "operation-1",
      nextAction: "核对原任务",
      updatedAt: "2026-12-23T00:00:00.000Z",
    },
    {
      id: "failed-task",
      source: "writing",
      typeLabel: "剧本写作",
      model: "writer-model",
      createdAt: "2026-12-23T00:00:00.000Z",
      completedAt: "2026-12-23T00:01:00.000Z",
      cost: null,
      durationMs: 60_000,
      durationIncludesQueue: true,
      status: "FAILED",
      errorCode: "provider_failed",
      error: "上游暂时失败",
      retryable: true,
      mayHaveCharged: false,
      operationId: null,
      nextAction: "重试当前任务",
      updatedAt: "2026-12-23T00:01:00.000Z",
    },
  ],
  taskSummary: {
    total: 2,
    active: 1,
    failed: 1,
    unknown: 1,
  },
  preflight: { status: "blocked", blockerCount: 1 },
  providerHealth: {
    total: 1,
    healthy: 1,
    failed: 0,
    unverified: 0,
    disabled: 0,
    providers: [
      {
        id: "config-1",
        name: "视频服务商",
        category: "VIDEO",
        selectedModel: "video-model",
        state: "HEALTHY",
        lastTestedAt: "2026-12-23T00:00:00.000Z",
        nextAction: "连接测试通过，可继续预检",
      },
    ],
  },
  blockers: [
    {
      source: "stage",
      code: "G1",
      message: "缺少骨架审核",
      action: "处理故事骨架",
    },
    {
      source: "task",
      code: "unknown_result",
      message: "任务回执未知",
      action: "核对原任务",
    },
  ],
};

const preflight = {
  manifestRevision: 3,
  manifestHash: "manifest-hash",
  status: "blocked",
  blockers: [
    {
      code: "MODEL_MISSING",
      message: "第 1 镜：请先选择视频模型。",
      action: "选择视频模型",
      shotId: "shot-1",
    },
  ],
  summary: {
    shots: 2,
    ready: 1,
    completed: 0,
    unknown: 1,
    stale: 0,
    estimatedCredits: 120,
  },
  estimatedCreditsByShot: { "shot-1": null, "shot-2": 120 },
  sources: { storyboardVersion: 4, boardVersion: 3, timelineVersion: 2 },
};

for (const width of [375, 1440]) {
  test(`${width}px 项目总览打开任务抽屉并显示未知任务风险`, async ({
    page,
  }) => {
    await page.setViewportSize({ width, height: 812 });
    await page.route("**/api/projects/overview-project/overview", (route) =>
      route.fulfill({ json: overview })
    );
    await page.route(
      "**/api/projects/overview-project/video-board/preflight",
      (route) => route.fulfill({ json: { preflight } })
    );
    await page.goto("/project-overview.html");

    await expect(page.getByRole("heading", { name: "测试项目" })).toBeVisible();
    await page.getByRole("button", { name: /任务中心/ }).click();
    const drawer = page.getByRole("dialog", { name: "项目任务中心" });
    await expect(drawer).toBeVisible();
    await expect(drawer).toContainText("结果待核对");
    await expect(drawer).toContainText("可能已扣费，先核对原任务");
    await expect(drawer).toContainText("上游暂时失败");
    const progress = drawer.getByRole("group", { name: "按进度筛选" });
    const source = drawer.getByRole("group", { name: "按来源筛选" });
    await source.getByRole("button", { name: "剧本 1" }).click();
    await expect(drawer.getByRole("listitem")).toHaveCount(1);
    await drawer.getByText("任务详情").click();
    await expect(drawer).toContainText("writer-model");
    await expect(drawer).toContainText("1 分（含排队）");
    expect(
      await drawer.evaluate((node) => node.scrollWidth <= node.clientWidth)
    ).toBe(true);
    await page.screenshot({ path: `test-results/tasks-${width}.png` });
    await progress.getByRole("button", { name: "已完成 0" }).click();
    await expect(drawer).toContainText("没有符合");
    await drawer.getByRole("button", { name: "清除筛选" }).click();
    await expect(drawer.getByRole("listitem")).toHaveCount(2);
    await drawer.getByRole("button", { name: "关闭任务中心" }).click();
    await expect(drawer).toBeHidden();
  });

  test(`${width}px 项目总览显示生成预检详情和阻塞动作`, async ({ page }) => {
    await page.setViewportSize({ width, height: 812 });
    await page.route("**/api/projects/overview-project/overview", (route) =>
      route.fulfill({ json: overview })
    );
    await page.route(
      "**/api/projects/overview-project/video-board/preflight",
      (route) => route.fulfill({ json: { preflight } })
    );
    await page.goto("/project-overview.html");

    await page.getByRole("button", { name: "打开制作预检" }).click();
    const panel = page.getByRole("region", { name: "项目生成预检" });
    await expect(panel).toBeVisible();
    await expect(panel).toContainText("清单 v3");
    await expect(panel).toContainText("第 1 镜：请先选择视频模型");
    await expect(panel).toContainText("120 积分");
  });

  test(`${width}px 项目总览读取失败后保留入口并可重试`, async ({ page }) => {
    await page.setViewportSize({ width, height: 812 });
    let failed = true;
    await page.route("**/api/projects/overview-project/overview", (route) => {
      if (failed)
        return route.fulfill({ status: 500, json: { error: "读取失败" } });
      return route.fulfill({ json: overview });
    });
    await page.goto("/project-overview.html");
    await expect(page.getByRole("alert")).toContainText("读取失败");
    failed = false;
    await page.getByRole("button", { name: "重试读取项目总览" }).click();
    await expect(page.getByRole("heading", { name: "测试项目" })).toBeVisible();
  });
}

test("375px 发布后复盘没有曲线时也能记录后台数据", async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 812 });
  await page.route("**/api/projects/overview-project/overview", (route) =>
    route.fulfill({ json: overview })
  );
  await page.route(
    "**/api/projects/overview-project/video-board/preflight",
    (route) => route.fulfill({ json: { preflight } })
  );
  const bodies: unknown[] = [];
  await page.route(
    "**/api/projects/overview-project/performance",
    async (route) => {
      if (route.request().method() === "GET")
        return route.fulfill({ json: { reviews: [] } });
      const body = route.request().postDataJSON();
      bodies.push(body);
      return route.fulfill({
        json: {
          review: {
            ...body,
            id: "r1",
            biggestDrop: null,
            recommendation: "已记录这次数据。",
            createdAt: "2027-01-01T00:00:00Z",
            baseVersion: "v1",
          },
        },
      });
    }
  );
  await page.goto("/project-overview.html");
  const panel = page.getByRole("region", { name: "发布后数据复盘" });
  const save = panel.getByRole("button", { name: /保存数据/ });
  await save.click();
  await expect(panel.getByRole("status")).toContainText("至少一项后台数据");
  await panel.getByLabel("3 秒以上播放率").fill("120");
  await save.click();
  await expect(panel.getByRole("status")).toContainText("0 到 100");
  expect(bodies).toEqual([]);
  await panel.getByLabel("3 秒以上播放率").fill("46");
  await panel.getByLabel("平均停留时长").fill("21.5");
  await save.click();
  await expect(panel.getByRole("article")).toContainText(
    "3 秒以上播放率 46% · 平均停留时长 21.5秒"
  );
  expect(bodies).toEqual([
    { points: [], threeSecondPercent: 46, averageWatchSeconds: 21.5 },
  ]);
  expect(
    await page.evaluate(() => document.documentElement.scrollWidth)
  ).toBeLessThanOrEqual(375);
});
