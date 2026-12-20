import { expect, test } from "@playwright/test";
import { hookScript, hookVerdict } from "../../tests/fixtures/drama-hooks";
import { validateDramaHookReview } from "../../src/lib/drama-hook-review";
import type { DramaMarketResearch } from "../../src/lib/drama-market-research";

const report: DramaMarketResearch = {
  version: 1,
  inputFingerprint: "a".repeat(64),
  input: {
    worldview: "一家即将关门的老饭店",
    genre: "家庭逆袭",
    style: "realistic",
  },
  retrievedAt: "2026-12-03T12:00:00.000Z",
  ranking: {
    status: "AUTH_REQUIRED",
    url: "https://www.dataeye.com/drama/",
    boardName: "DataEye短剧热力榜",
    metric: "DataEye短剧热力值（不等于播放量）",
    requestedDate: "2026-12-03",
    updatedAt: null,
    reason: "HTTP 401：官方榜单需要授权，未取得实时排名。",
    entries: [],
  },
  searches: [
    {
      query: "短剧 热榜 家庭",
      status: "AVAILABLE",
      reason: "已取得公开搜索摘要",
    },
  ],
  sources: [
    {
      id: "src1",
      title: "公开剧集介绍",
      url: "https://example.com/drama-review",
      provider: "SECONDARY",
      scope: "SEARCH_SNIPPET",
      publishedAt: "2026-12-02",
      accessedAt: "2026-12-03T12:00:00.000Z",
      text: "母亲发现虚假账本，通过原始收据追查真相。",
      contentHash: "b".repeat(64),
    },
  ],
  analysis: {
    status: "PARTIAL",
    summary: "可研究家庭信任与账本信息差，官方当日排名未知。",
    works: [
      {
        title: "账本风波",
        sourceId: "src1",
        evidenceQuote: "母亲发现虚假账本",
        premiseObserved: "介绍提及母亲与账本冲突",
        hookHypothesis: "推断：观众想知道谁篡改账目",
        payoffHypothesis: "推断：收据可能兑现查证承诺",
        originalApplication: "原创采用餐馆查账，不复制台词",
        limitations: "仅搜索摘要，未观看原剧",
      },
    ],
    recommendations: ["让具体单据推动冲突"],
    unknowns: ["当日真实排名及完整剧情未知"],
  },
};
function record() {
  const script = hookScript();
  script.hookReview = validateDramaHookReview(script, hookVerdict(), {
    model: "mock-review",
    reviewedAt: "2026-12-03T12:00:00.000Z",
  });
  return {
    id: "script1",
    projectId: "drama-project",
    scriptDoc: script,
    filmTitle: script.filmTitle,
    version: 1,
    storyboard: null,
    gridImageUrl: null,
  };
}

test("世界观交接给时间分镜并在刷新后恢复生成状态", async ({ page }) => {
  const project = {
    id: "drama-project",
    title: "账本",
    style: "realistic",
    aspectRatio: "9:16",
    characters: [],
    scenes: [],
    generationParams: {},
  };
  let processing = false;
  let generated: Record<string, unknown> | undefined;
  await page.route("**/api/**", async (route) => {
    const request = route.request();
    const url = new URL(request.url());
    if (url.pathname.endsWith("/drama-project")) {
      if (request.method() === "PATCH")
        project.generationParams = request.postDataJSON().generationParams;
      return route.fulfill({ json: project });
    }
    if (url.pathname.endsWith("/drama-script")) {
      if (request.method() === "POST") {
        generated = request.postDataJSON();
        processing = true;
        return route.fulfill({ json: { taskId: "script-task" } });
      }
      return route.fulfill({
        json: {
          scripts: [],
          task: processing ? { status: "PROCESSING" } : null,
        },
      });
    }
    return route.fulfill({ json: { status: "PROCESSING" } });
  });
  await page.goto("/drama-research.html?mode=writing");
  await expect(page.getByRole("button", { name: "生成短剧脚本" })).toHaveCount(
    0
  );
  await page.getByLabel("短剧世界观").fill("老饭店的老板正在寻找遗失账本");
  await page.getByLabel("主角身份").fill("林秀兰");
  await page.getByRole("button", { name: "保存世界观" }).click();
  await expect(
    page.getByRole("link", { name: "去时间分镜生成脚本" })
  ).toBeVisible();
  await page.goto("/drama-research.html?mode=storyboard");
  await expect(page.getByText("老饭店的老板正在寻找遗失账本")).toBeVisible();
  await expect(
    page.getByRole("button", { name: "搜索剧查查与公开榜单" })
  ).toHaveCount(0);
  await page.getByRole("button", { name: "生成短剧脚本", exact: true }).click();
  await expect
    .poll(() => generated?.worldview)
    .toBe("老饭店的老板正在寻找遗失账本");
  expect(generated?.protagonist).toBe("林秀兰");
  await page.reload();
  await expect(
    page.getByRole("button", { name: "正在生成短剧脚本并审核…" })
  ).toBeDisabled();
});

test("真实任务结果显示授权边界和推断，输入变化不重用旧研究ID", async ({
  page,
}) => {
  const generates: Record<string, unknown>[] = [];
  let searches = 0;
  const researchInputs: Record<string, typeof report.input> = {};
  await page.route("**/api/**", async (route) => {
    const path = new URL(route.request().url()).pathname;
    if (path.endsWith("/drama-research")) {
      searches++;
      researchInputs[`research-${searches}`] = route.request().postDataJSON();
      return route.fulfill({ json: { taskId: `research-${searches}` } });
    }
    if (path.includes("/api/script/parse/research-"))
      return route.fulfill({
        json: {
          status: "COMPLETED",
          result: { ...report, input: researchInputs[path.split("/").at(-1)!] },
        },
      });
    if (path.endsWith("/drama-script") && route.request().method() === "POST") {
      generates.push(route.request().postDataJSON());
      return route.fulfill({ json: { taskId: "script-task" } });
    }
    if (path === "/api/script/parse/script-task")
      return route.fulfill({
        json: {
          status: "COMPLETED",
          result: { scriptId: "script1", ...hookScript() },
        },
      });
    if (path.endsWith("/drama-script"))
      return route.fulfill({ json: { scripts: [] } });
    return route.fulfill({ json: [] });
  });
  await page.goto("/drama-research.html");
  await page.getByRole("button", { name: "搜索剧查查与公开榜单" }).click();
  await expect(page.getByText(/HTTP 401/)).toBeVisible({ timeout: 10000 });
  await expect(
    page.getByText("DataEye短剧热力值（不等于播放量）")
  ).toBeVisible();
  await expect(
    page.getByRole("link", { name: "官方榜单入口" })
  ).toHaveAttribute("href", "https://www.dataeye.com/drama/");
  await expect(page.getByText("推断：观众想知道谁篡改账目")).toBeVisible();
  await page.getByText(/来源证据/).click();
  await expect(page.getByText("搜索摘要（未读取原文）")).toBeVisible();
  await expect(
    page.getByRole("link", { name: "公开剧集介绍", exact: true })
  ).toHaveAttribute("href", "https://example.com/drama-review");
  await page.getByRole("button", { name: "生成短剧脚本", exact: true }).click();
  await expect.poll(() => generates.length).toBe(1);
  expect(generates[0].researchTaskId).toBe("research-1");
  await expect(
    page.getByRole("button", { name: "生成短剧脚本", exact: true })
  ).toBeEnabled();
  await page.getByLabel("短剧世界观").fill("新的饭店故事");
  await page.getByRole("button", { name: "生成短剧脚本", exact: true }).click();
  await expect.poll(() => generates.length).toBe(2);
  expect(generates[1].researchTaskId).toBeUndefined();
  await expect(
    page.getByRole("button", { name: "生成短剧脚本", exact: true })
  ).toBeEnabled();
  await page.getByRole("button", { name: "搜索剧查查与公开榜单" }).click();
  await expect(page.getByText(/HTTP 401/)).toBeVisible();
  await page.getByRole("button", { name: "更换题材" }).click();
  await page.getByRole("button", { name: "生成短剧脚本", exact: true }).click();
  await expect.poll(() => generates.length).toBe(3);
  expect(generates[2].researchTaskId).toBeUndefined();
  expect(generates[2].genre).toBe("悬疑");
  await expect(
    page.getByRole("button", { name: "生成短剧脚本", exact: true })
  ).toBeEnabled();
  await page.getByRole("button", { name: "搜索剧查查与公开榜单" }).click();
  await expect(page.getByText(/HTTP 401/)).toBeVisible();
  await page.getByRole("button", { name: "更换画风" }).click();
  await page.getByRole("button", { name: "生成短剧脚本", exact: true }).click();
  await expect.poll(() => generates.length).toBe(4);
  expect(generates[3].researchTaskId).toBeUndefined();
  expect(generates[3].style).toBe("anime");
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth
    )
  ).toBe(true);
});

test("研究进行中变更输入，迟到回包不能重新选中旧任务", async ({ page }) => {
  let polled = false;
  const generates: Record<string, unknown>[] = [];
  await page.route("**/api/**", async (route) => {
    const path = new URL(route.request().url()).pathname;
    if (path.endsWith("/drama-research"))
      return route.fulfill({ json: { taskId: "old-research" } });
    if (path === "/api/script/parse/old-research") {
      polled = true;
      return route.fulfill({ json: { status: "PROCESSING" } });
    }
    if (path.endsWith("/drama-script") && route.request().method() === "POST") {
      generates.push(route.request().postDataJSON());
      return route.fulfill({ json: { taskId: "script-task" } });
    }
    return route.fulfill({ json: { scripts: [], status: "PROCESSING" } });
  });
  await page.goto("/drama-research.html");
  await page.getByRole("button", { name: "搜索剧查查与公开榜单" }).click();
  await expect.poll(() => polled).toBe(true);
  await page.getByLabel("短剧世界观").fill("另一个故事");
  await page.getByRole("button", { name: "生成短剧脚本", exact: true }).click();
  await expect.poll(() => generates.length).toBe(1);
  expect(generates[0].researchTaskId).toBeUndefined();
});

for (const mode of [
  "missing",
  "UNKNOWN",
  "NEEDS_REVISION",
  "PASS",
  "malformed",
] as const) {
  test(`${mode}审核状态决定直转可用性，展示承诺与兑现证据`, async ({
    page,
  }) => {
    const script = record();
    if (mode === "missing") delete script.scriptDoc.hookReview;
    else if (mode === "malformed") {
      Object.assign(script.scriptDoc, {
        hookPlan: {},
        hookReview: { status: "PASS", pass: true },
      });
    } else if (mode !== "PASS") {
      script.scriptDoc.hookReview!.status = mode;
      script.scriptDoc.hookReview!.pass = false;
    }
    await page.route("**/api/**", async (route) =>
      route.fulfill({ json: { scripts: [script] } })
    );
    await page.goto("/drama-research.html");
    const apply = page.getByRole("button", {
      name: "直接生成分镜列表",
      exact: true,
    });
    if (mode !== "malformed")
      await expect(
        page.getByText("本集证明欠款已付，阻止贴封条")
      ).toBeVisible();
    if (mode !== "malformed")
      await expect(
        page.getByText("经办人核对流水后收回封条", { exact: true }).first()
      ).toBeVisible();
    if (mode === "PASS") {
      await expect(apply).toBeEnabled();
      await apply.click();
      await expect(page.locator("body")).toHaveAttribute("data-applied", "4");
    } else {
      await expect(apply).toBeDisabled();
      await expect(
        page.getByText(
          mode === "missing"
            ? "未审核"
            : mode === "UNKNOWN" || mode === "malformed"
              ? "审核未知"
              : "需修订",
          { exact: true }
        )
      ).toBeVisible();
    }
  });
}

test("未通过的生成任务保留待修稿和五维原因，不当作成功脚本", async ({
  page,
}) => {
  const draft = record().scriptDoc;
  draft.hookReview!.status = "NEEDS_REVISION";
  draft.hookReview!.pass = false;
  draft.hookReview!.issues = ["兑现镜没有解决封门问题，需要补可见行动结果"];
  draft.marketResearch = report;
  await page.route("**/api/**", async (route) => {
    const path = new URL(route.request().url()).pathname;
    if (path.endsWith("/drama-script") && route.request().method() === "POST")
      return route.fulfill({ json: { taskId: "rejected-task" } });
    if (path === "/api/script/parse/rejected-task")
      return route.fulfill({
        json: {
          status: "FAILED",
          error: "独立审核未通过",
          rejectedDraft: draft,
        },
      });
    return route.fulfill({ json: { scripts: [] } });
  });
  await page.goto("/drama-research.html");
  await page.getByRole("button", { name: "生成短剧脚本", exact: true }).click();
  await expect(
    page.getByText("待修稿 · 未通过生成验收", { exact: true })
  ).toBeVisible({ timeout: 10000 });
  await expect(
    page.getByText("兑现镜没有解决封门问题，需要补可见行动结果", {
      exact: true,
    })
  ).toBeVisible();
  await expect(
    page.getByRole("button", { name: "直接生成分镜列表", exact: true })
  ).toBeDisabled();
  await page.getByText("查看或复制待修稿 JSON", { exact: true }).click();
  const json = JSON.parse(await page.getByLabel("待修稿完整JSON").inputValue());
  expect(json.hookReview.pass).toBe(false);
  expect(json.hookReview.issues).toContain(
    "兑现镜没有解决封门问题，需要补可见行动结果"
  );
  await expect(
    page.getByRole("button", { name: "以当前设定重写并审核", exact: true })
  ).toBeEnabled();
});

for (const width of [375, 1280]) {
  test(`待修稿原样重审并恢复状态（${width}px）`, async ({ page }) => {
    await page.setViewportSize({ width, height: 900 });
    const approved = record();
    const draft = {
      ...approved.scriptDoc,
      hookReview: {
        ...approved.scriptDoc.hookReview!,
        status: "NEEDS_REVISION",
        pass: false,
        issues: ["分镜口播预算不足"],
      },
    };
    let status = "FAILED";
    const requests: unknown[] = [];
    await page.route("**/api/**", async (route) => {
      if (route.request().method() === "POST") {
        requests.push(route.request().postDataJSON());
        if (requests.length === 1)
          return route.fulfill({
            status: 400,
            json: { error: "请先配置审核模型" },
          });
        status = "PROCESSING";
        return route.fulfill({ json: { taskId: "review-task" } });
      }
      return route.fulfill({
        json: {
          scripts: status === "COMPLETED" ? [approved] : [],
          task: {
            id: status === "FAILED" ? "old-task" : "review-task",
            status,
            rejectedDraft: status === "COMPLETED" ? undefined : draft,
          },
        },
      });
    });
    await page.goto("/drama-research.html");
    const retry = page.getByRole("button", {
      name: "重新审核原稿",
      exact: true,
    });
    await retry.click();
    await expect(
      page.getByRole("alert").filter({ hasText: "请先配置审核模型" }).first()
    ).toBeVisible();
    await expect(retry).toBeEnabled();
    await retry.click();
    const reviewing = page.getByRole("button", { name: "正在重新审核原稿…" });
    await expect(reviewing).toBeDisabled();
    await expect.poll(() => requests.length).toBe(2);
    expect(requests).toEqual([
      { reviewDraftTaskId: "old-task" },
      { reviewDraftTaskId: "old-task" },
    ]);
    await page.reload();
    await expect(reviewing).toBeDisabled();
    await expect(
      page.getByRole("button", { name: "生成短剧脚本", exact: true })
    ).toBeDisabled();
    status = "COMPLETED";
    await expect(
      page.getByText("脚本文本审核通过", { exact: true })
    ).toBeVisible();
    await expect(retry).toHaveCount(0);
  });
}
