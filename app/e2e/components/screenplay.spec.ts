import { expect, test } from "@playwright/test";
import { mockStoryCard, openMore, startFromStory } from "./screenplay-new";
import {
  defaultWritingSettings,
  SKELETON_DIMENSIONS,
  PLAN_DIMENSIONS,
  UNIT_DIMENSIONS,
  WritingSettingsZ,
} from "../../src/lib/screenplay/contracts";
import {
  DEFAULT_WRITING_SKILL_OPTIONS,
  STORY_ARCHITECT_SKILL_ID,
} from "../../src/lib/screenplay/skills";
import type {
  WritingArtifactSnapshot,
  WritingSnapshot,
} from "../../src/lib/screenplay/types";
import {
  writingCreativeSettings,
  writingStoryRequirements,
} from "../../src/lib/screenplay/story-requirements";

function requirementsBaseline(
  state: WritingSnapshot,
  revisionId = "baseline-1"
) {
  return {
    revisionId,
    contentHash: `hash-${revisionId}`,
    title: state.title,
    requirements: state.settings.requirements,
    storyRequirements: writingStoryRequirements(state.title, state.settings),
    creativeSettings: writingCreativeSettings(state.settings),
    confirmedAt: state.updatedAt,
    references: state.references,
  };
}

function snapshot(): WritingSnapshot {
  const artifact: WritingArtifactSnapshot = {
    id: "skeleton-1",
    kind: "skeleton",
    unitKey: "global",
    revisionId: "rev-1",
    version: 1,
    content: { title: "开门", characters: [] },
    text: "林秀兰通过选择拿回老店，三个年轻人各自独立，结局完整。",
    contentHash: "hash-1",
    dependenciesHash: "dependencies-1",
    locked: false,
    stale: false,
    confirmed: false,
    projectionStatus: "current",
    review: {
      status: "pass",
      summary: "当前稿已审",
      dimensions: [
        {
          key: "dialogue",
          label: "对白质量",
          status: "unknown",
          score: null,
          reason: "无对白原文",
          evidence: [],
        },
      ],
      issues: [],
      contentHash: "hash-1",
      dependenciesHash: "dependencies-1",
      readManifest: [],
      model: "test-model",
      createdAt: new Date().toISOString(),
    },
  };
  return {
    id: "writing-1",
    title: "被赶出门那天",
    version: 1,
    settings: {
      ...defaultWritingSettings(),
      requirements: "林秀兰拿回老店。",
      configId: "llm-1",
      modelId: "model-1",
    },
    status: "paused",
    runMode: "step",
    budgetLimit: 20,
    budgetUsed: 2,
    activeJob: null,
    error: null,
    units: [],
    artifacts: [artifact],
    references: [],
    jobs: [],
    updatedAt: new Date().toISOString(),
  };
}

for (const width of [375, 1280]) {
  test(`故事需求分析、审核与确认后进入骨架（${width}px）`, async ({ page }) => {
    test.setTimeout(60_000);
    await page.setViewportSize({ width, height: 900 });
    const state = snapshot();
    const idea: WritingArtifactSnapshot = {
      ...state.artifacts[0],
      id: "idea-1",
      kind: "idea" as const,
      revisionId: "initial-idea",
      text: state.settings.requirements,
      review: null,
    };
    state.artifacts = [idea];
    let releaseAnalysis!: () => void;
    const pendingAnalysis = new Promise<void>((resolve) => {
      releaseAnalysis = resolve;
    });
    const requests: Array<Record<string, unknown>> = [];
    await page.route("**/api/**", async (route) => {
      const request = route.request();
      const path = new URL(request.url()).pathname;
      if (path.endsWith("/writing-1/jobs")) {
        const body = request.postDataJSON();
        requests.push(body);
        if (body.action === "inspect_requirements") {
          await pendingAnalysis;
          state.requirementsAnalysis = {
            analysis: "已有主角，需要细化经营目标。",
            tags: [{ category: "genre", label: "市井生活" }],
          };
        } else if (body.action === "analyze_requirements") {
          idea.candidate = {
            revisionId: "suggestion-1",
            text: "",
            content: {
              requirementsSuggestions: {
                analysis: "已有主角，缺明确受众。",
                suggestions: [
                  {
                    id: "suggest-audience",
                    field: "protagonistGoal",
                    value: "家庭题材短剧观众",
                    reason: "围绕母亲与家庭权益。",
                    evidence: state.settings.requirements,
                  },
                  {
                    id: "suggest-emotion",
                    field: "sellingPoints",
                    value: "重开老店的成就感",
                    reason: "适合围绕已有目标设计情绪回报。",
                  },
                ],
              },
            },
          };
        } else if (body.action === "review") {
          idea.review = {
            ...snapshot().artifacts[0].review!,
            status: "pass",
            dependenciesHash: idea.dependenciesHash,
            contentHash: idea.contentHash,
            issues: [
              {
                status: "VERIFY_REQUIRED",
                severity: "suggestion",
                requirementField: "protagonistGoal",
                location: "主角目标",
                message: "需要进一步核对受众定位。",
                evidence: "家庭题材短剧观众",
                proposedChange: "核对目标受众与发行方向。",
              },
            ],
          };
        }
        state.version++;
      } else if (path.endsWith("/requirements-suggestions")) {
        const body = request.postDataJSON();
        requests.push(body);
        state.settings.storyBrief = { protagonistGoal: "家庭题材短剧观众" };
        idea.revisionId = "confirmed-idea";
        idea.review = null;
        idea.candidate = undefined;
        state.version++;
      } else if (path.endsWith("/requirements-baseline")) {
        requests.push(request.postDataJSON());
        state.requirementsBaseline = requirementsBaseline(
          state,
          idea.revisionId
        );
        state.version++;
      } else if (path.endsWith("/writing-1") && request.method() === "PATCH") {
        state.settings = request.postDataJSON().settings;
        idea.revisionId = "newer-draft";
        idea.review = null;
        state.version++;
      }
      await route.fulfill({
        json: path.startsWith("/api/screenplays/writing-1")
          ? state
          : path.endsWith("/configs")
            ? { configs: [] }
            : [],
      });
    });

    await page.goto("/screenplay.html?advanced=1&stage=requirements");
    const panel = page.getByRole("region", { name: "分析与确认故事需求" });
    const confirm = panel.getByRole("button", { name: "确认故事需求基准" });
    const openSkeleton = panel.getByRole("button", { name: "前往骨架与人物" });
    await expect(confirm).toBeDisabled();
    await expect(openSkeleton).toBeDisabled();
    await expect(page.getByRole("group", { name: "作品类型" })).toBeVisible();
    const sections = page.getByRole("navigation", { name: "故事需求区域" });
    await expect(sections.getByRole("link")).toHaveText([
      "01 项目规格",
      "02 故事创意",
      "03 创作要求",
      "04 参考资料",
      "05 需求审核与确认",
    ]);
    await page.locator("#story-idea summary").first().click();
    await expect(
      page.getByRole("button", { name: "AI 分析创意" })
    ).toBeHidden();
    await sections.getByRole("link", { name: "02 故事创意" }).click();
    await page.getByRole("button", { name: "AI 分析创意" }).click();
    try {
      await expect(
        page.getByRole("button", { name: "正在分析创意…" })
      ).toBeDisabled();
    } finally {
      releaseAnalysis();
    }
    await expect(page.getByText("已有主角，需要细化经营目标。")).toBeVisible();
    await expect(
      page.getByRole("button", { name: "添加市井生活" })
    ).toBeVisible();
    await expect(page.getByLabel("故事需求", { exact: true })).toHaveValue(
      state.settings.requirements
    );
    await page.getByRole("button", { name: "AI 完善创意" }).click();
    await expect(page.getByText("已有主角，缺明确受众。")).toBeVisible();
    await page.reload();
    await page.getByRole("checkbox", { name: /主角目标/ }).check();
    await page.getByRole("button", { name: "采用选中的需求建议" }).click();
    await expect
      .poll(() => requests[2])
      .toEqual({
        candidateRevisionId: "suggestion-1",
        suggestionIds: ["suggest-audience"],
        expectedVersion: 3,
      });
    await expect(confirm).toBeDisabled();
    await panel.getByRole("button", { name: "审核故事需求" }).click();
    await expect(confirm).toBeEnabled();
    await panel.getByRole("button", { name: "定位到主角目标" }).click();
    await expect(page.getByRole("textbox", { name: "主角目标" })).toBeFocused();
    await expect(
      page.getByRole("region", { name: "故事需求基线预览" })
    ).toBeVisible();
    await expect(openSkeleton).toBeDisabled();
    await confirm.click();
    await expect
      .poll(() => requests[4])
      .toEqual({
        revisionId: "confirmed-idea",
        expectedVersion: 5,
      });
    await expect(
      panel.getByText("当前基准已确认", { exact: false })
    ).toBeVisible();
    await openSkeleton.click();
    await expect(
      page.getByRole("button", { name: "生成故事骨架", exact: true })
    ).toBeEnabled();
    expect(requests[0]).toMatchObject({
      action: "inspect_requirements",
      artifactKind: "idea",
      unitKey: "global",
    });
    expect(requests[1]).toMatchObject({ action: "analyze_requirements" });
  });
}

for (const viewport of [
  { width: 375, height: 812 },
  { width: 1280, height: 900 },
]) {
  test(`骨架模型与 Skill 独立保存并恢复（${viewport.width}px）`, async ({
    page,
  }) => {
    await page.setViewportSize(viewport);
    let state = snapshot();
    const configs = ["需求模型", "骨架模型"].map((name, index) => ({
      id: `llm-${index + 1}`,
      selectedModel: `model-${index + 1}`,
      provider: {
        category: "LLM",
        name: "测试通道",
        models: [{ id: `model-${index + 1}`, name }],
      },
      testStatus: "SUCCESS",
    }));
    let saves = 0;
    let releaseSave!: () => void;
    const pendingSave = new Promise<void>((resolve) => {
      releaseSave = resolve;
    });
    await page.route("**/api/**", async (route) => {
      const request = route.request();
      const path = new URL(request.url()).pathname;
      if (path === "/api/writing-skills")
        return route.fulfill({ json: DEFAULT_WRITING_SKILL_OPTIONS });
      if (path === "/api/screenplays/writing-1") {
        if (request.method() === "PATCH") {
          if (++saves === 1) {
            await pendingSave;
            return route.fulfill({
              status: 503,
              json: { error: "暂时无法保存，请重试" },
            });
          }
          state = {
            ...state,
            settings: request.postDataJSON().settings,
            version: state.version + 1,
          };
        }
        return route.fulfill({ json: state });
      }
      if (path === "/api/writing-skills")
        return route.fulfill({ json: DEFAULT_WRITING_SKILL_OPTIONS });
      return route.fulfill({
        json: path.endsWith("/configs") ? { configs } : [],
      });
    });

    await page.goto("/screenplay.html?advanced=1");
    await page.getByRole("button", { name: "2. 故事结构和人物" }).click();
    const skeletonSettings = page
      .locator("summary")
      .filter({ hasText: "骨架审核模型与 Skill" });
    await expect(skeletonSettings).toContainText("沿用作品模型 · model-1");
    await page.getByText("骨架审核模型与 Skill", { exact: true }).click();
    const region = page.getByRole("region", { name: "骨架审核模型与 Skill" });
    const doctor = region.getByRole("checkbox", { name: /Drama Story Doctor/ });
    const save = region.getByRole("button", {
      name: "保存骨架审核设置",
      exact: true,
    });
    await expect(doctor).toBeChecked();
    await expect(doctor).toBeEnabled();
    await expect(
      page.getByRole("button", { name: "重新生成故事骨架", exact: true })
    ).toBeDisabled();
    await region.getByRole("button", { name: "需求模型", exact: true }).click();
    await region.getByRole("button", { name: "骨架模型 测试通道" }).click();
    await save.click();
    try {
      await expect(
        region.getByRole("button", { name: "保存骨架审核设置中…" })
      ).toBeDisabled();
    } finally {
      releaseSave();
    }
    await expect(region.getByRole("alert")).toContainText("当前选择已保留");
    await expect(region.getByText("骨架审核模型 · model-2")).toBeVisible();
    await save.click();
    await expect(save).toBeDisabled();
    expect(state.settings).toMatchObject({
      configId: "llm-1",
      modelId: "model-1",
      skeletonSettings: { model: { configId: "llm-2", modelId: "model-2" } },
    });
    await page.reload();
    await expect(skeletonSettings).toContainText("骨架审核模型 · model-2");
    await page.getByText("骨架审核模型与 Skill", { exact: true }).click();
    await expect(region.getByText("骨架审核模型 · model-2")).toBeVisible();
    await expect(doctor).toBeChecked();
    await region.getByRole("button", { name: "沿用作品模型" }).click();
    await save.click();
    await expect(save).toBeDisabled();
    await expect(region.getByText("沿用作品模型 · model-1")).toBeVisible();
    expect(state.settings.skeletonSettings).toBeUndefined();

    await page.getByRole("button", { name: "3. 分集安排" }).click();
    await page.getByText("规划模型与 Skill", { exact: true }).click();
    const planning = page.getByRole("region", { name: "规划模型与 Skill" });
    await expect(
      planning.getByRole("radio", { name: "全剧规划师" })
    ).toBeChecked();
    await planning
      .getByRole("button", { name: "需求模型", exact: true })
      .click();
    await planning.getByRole("button", { name: "骨架模型 测试通道" }).click();
    await planning.getByRole("radio", { name: "情节与连续性规划" }).check();
    await planning
      .getByRole("button", { name: "保存规划设置", exact: true })
      .click();
    await expect
      .poll(() => state.settings.planSettings)
      .toEqual({
        model: { configId: "llm-2", modelId: "model-2" },
        skillId: "story-continuity-planner",
      });
    await page.reload();
    await page.getByText("规划模型与 Skill", { exact: true }).click();
    await expect(
      planning.getByRole("radio", { name: "情节与连续性规划" })
    ).toBeChecked();
    await expect(planning.getByText("规划模型 · model-2")).toBeVisible();
  });
}

for (const width of [375, 1366]) {
  test(`自动写作停下后显示停在哪里和下一步（${width}px）`, async ({ page }) => {
    await page.setViewportSize({ width, height: 812 });
    const state = snapshot();
    state.status = "needs_review";
    state.runMode = "auto";
    state.artifacts = [];
    state.jobs = [
      {
        id: "job-1",
        action: "write",
        artifactKind: "script",
        unitKey: "episode-1",
        status: "COMPLETED",
        error: null,
        stop: {
          code: "budget_exhausted",
          stage: "script",
          at: new Date().toISOString(),
        },
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
      } as unknown as WritingSnapshot["jobs"][number],
    ];
    await page.route("**/api/**", (route) => {
      const path = new URL(route.request().url()).pathname;
      if (path === "/api/screenplays/writing-1")
        return route.fulfill({ json: state });
      if (path === "/api/ai-models/configs")
        return route.fulfill({ json: { configs: [] } });
      return route.fulfill({ json: [] });
    });
    await page.goto("/screenplay.html?advanced=1");
    const notice = page.getByLabel("停止原因");
    await expect(notice).toContainText("停在正文，文字调用额度用完。");
    await expect(notice).toContainText("把累计文字调用上限调高");
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth)
    ).toBeLessThanOrEqual(width);
  });
}

test("特别要求可组合，互斥地名自动替换，保存后恢复用途", async ({ page }) => {
  let state = snapshot();
  await page.route("**/api/**", async (route) => {
    const request = route.request();
    const path = new URL(request.url()).pathname;
    if (path === "/api/screenplays/writing-1") {
      if (request.method() === "PATCH") {
        state = {
          ...state,
          settings: request.postDataJSON().settings,
          version: state.version + 1,
        };
      }
      return route.fulfill({ json: state });
    }
    return route.fulfill({
      json: path.endsWith("/configs") ? { configs: [] } : [],
    });
  });
  await page.goto("/screenplay.html?advanced=1");
  await page.getByText("表达要求预设", { exact: false }).click();
  await page.getByLabel("对齐真实地名").check();
  await page.getByLabel("避开真实地名").check();
  await expect(page.getByLabel("对齐真实地名")).not.toBeChecked();
  await page.getByLabel("嵌入行业知识").check();
  await page.getByLabel("参考资料用途").selectOption("continue");
  await page.getByRole("button", { name: "保存故事需求" }).click();
  await expect
    .poll(() => state.settings.specialRequirements)
    .toEqual(["fictional_places", "industry_knowledge"]);
  await page.reload();
  await page.getByText("表达要求预设", { exact: false }).click();
  await expect(page.getByLabel("避开真实地名")).toBeChecked();
  await expect(page.getByLabel("嵌入行业知识")).toBeChecked();
  await expect(page.getByLabel("参考资料用途")).toHaveValue("continue");
  await page
    .getByRole("navigation", { name: "写作阶段" })
    .getByRole("button", { name: /故事结构和人物/ })
    .click();
  await expect(
    page.getByRole("button", { name: "重新生成故事骨架" })
  ).toBeDisabled();
});
for (const viewport of [
  { width: 375, height: 812 },
  { width: 1280, height: 900 },
]) {
  test(`保存12集重新生成，模型失效时指出旧稿并可返回需求（${viewport.width}）`, async ({
    page,
  }) => {
    await page.setViewportSize(viewport);
    let state = snapshot();
    state.requirementsBaseline = requirementsBaseline(state);
    state.artifacts[0].text = "第40集：旧结局。";
    let queuedVersion: number | undefined;
    const modelUnavailable =
      "作品保存的文字 AI 模型已不可用。请返回故事需求，重新选择可用模型并保存。此次未发起模型调用，现有稿件已保留。";
    await page.route("**/api/**", async (route) => {
      const request = route.request();
      const path = new URL(request.url()).pathname;
      if (path === "/api/screenplays/writing-1") {
        if (request.method() === "PATCH") {
          state = {
            ...state,
            settings: request.postDataJSON().settings,
            version: state.version + 1,
          };
          state.artifacts = state.artifacts.map((artifact) => ({
            ...artifact,
            stale: true,
          }));
        }
        return route.fulfill({ json: state });
      }
      if (path.endsWith("/writing-1/jobs")) {
        queuedVersion = request.postDataJSON().expectedVersion;
        state = {
          ...state,
          status: "failed",
          error: modelUnavailable,
          version: state.version + 1,
        };
        return route.fulfill({ json: state });
      }
      return route.fulfill({
        json: path.endsWith("/configs") ? { configs: [] } : [],
      });
    });
    await page.goto("/screenplay.html?advanced=1");
    await page.getByLabel("全剧集数").fill("12");
    await page.getByLabel("单集目标字数").fill("600");
    const generate = page.getByRole("button", {
      name: "重新生成故事骨架",
      exact: true,
    });
    await expect(generate).toHaveCount(0);
    await page
      .getByRole("button", { name: "保存故事需求", exact: true })
      .click();
    await expect(page.getByText("需求已保存", { exact: false })).toBeVisible();
    await page
      .getByRole("navigation", { name: "写作阶段" })
      .getByRole("button", { name: /故事结构和人物/ })
      .click();
    await generate.click();
    await expect.poll(() => queuedVersion).toBe(2);
    await expect(page.getByRole("alert")).toContainText(modelUnavailable);
    await expect(
      page.getByText("下方是旧版骨架。", { exact: false })
    ).toBeVisible();
    await page
      .getByRole("alert")
      .getByRole("button", { name: "返回故事需求", exact: true })
      .click();
    await expect(page.getByLabel("全剧集数")).toHaveValue("12");
  });
}
for (const viewport of [
  { width: 375, height: 812 },
  { width: 1280, height: 900 },
]) {
  test(`短剧默认启用各阶段 Skill，旧 Skill 已从目录移除（${viewport.width}px）`, async ({
    page,
  }) => {
    await page.setViewportSize(viewport);
    await page.route("**/api/**", (route) => {
      const path = new URL(route.request().url()).pathname;
      const json =
        path === "/api/screenplays/writing-1"
          ? snapshot()
          : path === "/api/writing-skills"
            ? DEFAULT_WRITING_SKILL_OPTIONS
            : path.endsWith("/configs")
              ? { configs: [] }
              : [];
      return route.fulfill({ json });
    });

    await page.goto("/screenplay.html?mode=new");
    await openMore(page);
    const architect = page.getByRole("checkbox", {
      name: "专业短剧故事架构师",
    });
    const retiredSkill = page.getByRole("checkbox", { name: "短剧叙事与场面" });
    await expect(architect).toHaveCount(0);
    await page.locator("#writing-production-settings summary").click();
    await expect(page.getByLabel("内置 Skill 匹配方式")).toHaveValue("auto");
    await expect(retiredSkill).toHaveCount(0);

    await page.goto("/screenplay.html?advanced=1");
    await expect(architect).toHaveCount(0);
    await page.locator("#writing-production-settings summary").click();
    await expect(page.getByLabel("内置 Skill 匹配方式")).toHaveValue("auto");
    await expect(retiredSkill).toHaveCount(0);
    await page.getByRole("button", { name: "2. 故事结构和人物" }).click();
    await page.getByText("骨架审核模型与 Skill", { exact: true }).click();
    await expect(
      page.getByRole("checkbox", { name: /Drama Story Doctor/ })
    ).toBeChecked();
    await page.getByRole("button", { name: "3. 分集安排" }).click();
    await page.getByText("规划模型与 Skill", { exact: true }).click();
    await expect(page.getByRole("radio", { name: "全剧规划师" })).toBeChecked();
    await page.getByRole("button", { name: "4. 分集写作" }).click();
    await page.getByText("分集写作 Skill", { exact: true }).click();
    await expect(
      page.getByRole("checkbox", { name: "分集剧本撰写" })
    ).toBeChecked();
    const auditor = page.getByRole("checkbox", { name: "剧本质量审核" });
    await expect(auditor).toBeChecked();
    await page.getByRole("button", { name: "5. 检查和下载" }).click();
    await page.getByText("全剧终审 Skill", { exact: true }).click();
    await expect(auditor).toBeChecked();
  });

  test(`故事需求 Skill 可取消、失败后重试并恢复（${viewport.width}px）`, async ({
    page,
  }) => {
    await page.setViewportSize(viewport);
    let state = snapshot();
    let saveCount = 0;
    let releaseSave!: () => void;
    const savePending = new Promise<void>((resolve) => (releaseSave = resolve));
    await page.route("**/api/**", async (route) => {
      const request = route.request();
      const path = new URL(request.url()).pathname;
      if (path === "/api/writing-skills")
        return route.fulfill({ json: DEFAULT_WRITING_SKILL_OPTIONS });
      if (path === "/api/screenplays/writing-1") {
        if (request.method() === "PATCH") {
          saveCount += 1;
          if (saveCount === 1) {
            await savePending;
            return route.fulfill({
              status: 503,
              json: { error: "保存暂不可用，请重试" },
            });
          }
          state = {
            ...state,
            settings: WritingSettingsZ.parse(request.postDataJSON().settings),
            version: state.version + 1,
          };
        }
        return route.fulfill({ json: state });
      }
      return route.fulfill({
        json:
          path === "/api/writing-skills"
            ? DEFAULT_WRITING_SKILL_OPTIONS
            : path.endsWith("/configs")
              ? { configs: [] }
              : [],
      });
    });

    await page.goto("/screenplay.html?advanced=1");
    const architect = page.getByRole("checkbox", {
      name: "专业短剧故事架构师",
    });
    await page.locator("#writing-production-settings summary").click();
    await page.getByLabel("内置 Skill 匹配方式").selectOption("manual");
    const save = page.getByRole("button", {
      name: "保存生产设置",
      exact: true,
    });
    await expect(architect).toBeChecked();
    await architect.uncheck();
    await expect(
      page.getByRole("button", { name: "重新生成故事骨架" })
    ).toHaveCount(0);
    await save.click();
    try {
      await expect(
        page.getByRole("button", { name: "保存生产设置中…" })
      ).toBeDisabled();
      await expect(architect).toBeDisabled();
    } finally {
      releaseSave();
    }
    await expect(page.getByRole("alert")).toContainText("保存暂不可用，请重试");
    await expect(architect).not.toBeChecked();
    await save.click();
    await expect
      .poll(() => state.settings.moduleSkills?.story?.builtinIds)
      .toEqual([]);
    await expect(save).toBeDisabled();
    await page.reload();
    await page.locator("#writing-production-settings summary").click();
    await expect(architect).not.toBeChecked();
    await architect.check();
    await save.click();
    await expect
      .poll(() => state.settings.moduleSkills?.story?.builtinIds)
      .toEqual([STORY_ARCHITECT_SKILL_ID]);
    await expect(save).toBeDisabled();
    await page.reload();
    await page.locator("#writing-production-settings summary").click();
    await expect(architect).toBeChecked();
  });
}
test("三体裁字段独立，大类标签随需求真实保存", async ({ page }) => {
  let created: Record<string, unknown> | undefined;
  await page.route("**/api/**", async (route) => {
    const path = new URL(route.request().url()).pathname;
    if (path === "/api/screenplays") {
      if (route.request().method() === "GET")
        return route.fulfill({ json: [] });
      created = route.request().postDataJSON();
      return route.fulfill({
        json: { ...snapshot(), settings: created!.settings },
      });
    }
    if (path === "/api/writing-authors") return route.fulfill({ json: [] });
    if (path === "/api/writing-skills")
      return route.fulfill({ json: DEFAULT_WRITING_SKILL_OPTIONS });
    if (path === "/api/ai-models/configs")
      return route.fulfill({ json: { configs: [] } });
    return route.fulfill({
      status: 500,
      json: { error: `Unexpected ${path}` },
    });
  });
  await mockStoryCard(page);
  await page.goto("/screenplay.html?mode=new");
  await openMore(page, "作品类型和字数", "题材标签和限制");
  await page.getByRole("button", { name: "电影", exact: true }).click();
  await expect(page.getByLabel("目标片长（分钟）")).toBeVisible();
  await expect(page.getByLabel("集数", { exact: true })).toHaveCount(0);
  await page.getByRole("button", { name: "广告口播", exact: true }).click();
  await expect(page.getByLabel("目标受众")).toBeVisible();
  await page.getByRole("button", { name: "短剧", exact: true }).click();
  await expect(
    page.getByRole("checkbox", { name: "专业短剧故事架构师" })
  ).toHaveCount(0);
  await page.getByText("标签库与模板", { exact: true }).click();
  await page.getByRole("button", { name: "展开标签库" }).click();
  await page.getByRole("button", { name: "身份认知冲突", exact: true }).click();
  await page
    .getByLabel("你的故事")
    .fill("林秀兰拿回老店，把三个年轻人培养成能独当一面的人。");
  await startFromStory(page);
  await expect.poll(() => created).toBeTruthy();
  const settings = created!.settings as {
    tags: string[];
    specification: { medium: string };
  };
  expect(settings.specification.medium).toBe("short_drama");
  expect(settings.tags.length).toBe(1);
  await expect(page.locator("body")).toHaveAttribute(
    "data-navigation",
    "/screenplays/writing-1?stage=script"
  );
});
test("人工修改CAS保存并锁定，不因切阶段或轮询丢输入；未知维度不虚补分", async ({
  page,
}) => {
  let state = snapshot();
  let patch: Record<string, unknown> | undefined;
  let media = 0;
  await page.route("**/api/**", async (route) => {
    const request = route.request(),
      path = new URL(request.url()).pathname;
    if (path === "/api/screenplays/writing-1")
      return route.fulfill({ json: state });
    if (path === "/api/writing-authors") return route.fulfill({ json: [] });
    if (path === "/api/ai-models/configs")
      return route.fulfill({ json: { configs: [] } });
    if (path === "/api/screenplays/writing-1/artifacts") {
      patch = request.postDataJSON();
      state = {
        ...state,
        version: 2,
        artifacts: state.artifacts.map((a) => ({
          ...a,
          text: patch!.text as string,
          locked: true,
          version: 2,
          revisionId: "human-revision",
          projectionStatus: "stale",
          stale: true,
        })),
      };
      return route.fulfill({ json: state });
    }
    if (/generate\/(image|video|tts)/.test(path)) media++;
    return route.fulfill({
      status: 500,
      json: { error: `Unexpected ${path}` },
    });
  });
  await page.goto("/screenplay.html?advanced=1");
  await page.getByRole("button", { name: "2. 故事结构和人物" }).click();
  await expect(page.getByText("证据不足", { exact: true })).toBeVisible();
  const text = page.getByLabel("故事骨架编辑区");
  await text.fill("人工确认主角必须亲手拿回钥匙，结局保留老店。");
  await page.getByRole("button", { name: "3. 分集安排" }).click();
  await expect(
    page.getByText("请先保存当前修改，再切换步骤或集。")
  ).toBeVisible();
  await expect(text).toHaveValue(
    "人工确认主角必须亲手拿回钥匙，结局保留老店。"
  );
  await page.getByRole("button", { name: "保存并锁定" }).click();
  await expect
    .poll(() => patch)
    .toMatchObject({ expectedVersion: 1, locked: true });
  await expect(
    page
      .getByRole("region", { name: "十维自检" })
      .getByText("审核已过时", { exact: true })
  ).toBeVisible();
  await expect(page.getByRole("button", { name: "解锁此对象" })).toBeVisible();
  expect(media).toBe(0);
});
for (const width of [375, 1280]) {
  test(`全剧规划按钮从提交到后台完成持续反馈（${width}）`, async ({ page }) => {
    await page.setViewportSize({ width, height: 850 });
    const state = snapshot();
    let release!: () => void;
    const pending = new Promise<void>((resolve) => (release = resolve));
    let requests = 0;
    await page.route("**/api/**", async (route) => {
      const path = new URL(route.request().url()).pathname;
      if (path.endsWith("/jobs")) {
        requests++;
        await pending;
        state.activeJob = {
          id: "plan-job",
          action: "plan",
          artifactKind: "plan",
          unitKey: "global",
          status: "SUBMITTING",
          error: null,
          createdAt: state.updatedAt,
          updatedAt: state.updatedAt,
        };
        state.version++;
      }
      return route.fulfill({
        json: path.includes("/screenplays/")
          ? state
          : path.endsWith("/configs")
            ? { configs: [] }
            : [],
      });
    });
    const planStage = page.getByRole("button", { name: "3. 分集安排" });
    const plan = page.getByRole("group", { name: "全剧规划操作" });
    const loading = plan.getByRole("button", { name: "生成全剧规划中…" });
    await page.goto("/screenplay.html?advanced=1");
    await planStage.click();
    await plan.getByRole("button", { name: "生成全剧规划" }).click();
    await expect(loading).toBeDisabled();
    await expect(loading).toHaveAttribute("aria-busy", "true");
    await page.getByRole("button", { name: "2. 故事结构和人物" }).click();
    const review = page.getByRole("button", { name: "重新审核" });
    await expect(review).toBeDisabled();
    await expect(review).not.toHaveAttribute("aria-busy", "true");
    release();
    await expect(page.getByText("全剧规划 · 全剧规划 · 处理中")).toBeVisible();
    await page.reload();
    await planStage.click();
    await expect(loading).toBeDisabled();
    state.activeJob = null;
    state.error = "规划生成未完成，请重试";
    state.version++;
    await expect(page.getByRole("alert")).toHaveText("规划生成未完成，请重试");
    await expect(
      plan.getByRole("button", { name: "生成全剧规划" })
    ).toBeEnabled();
    await plan.getByRole("button", { name: "生成全剧规划" }).click();
    await expect(loading).toBeDisabled();
    state.activeJob = null;
    state.error = null;
    state.version++;
    state.artifacts.push({
      ...state.artifacts[0],
      kind: "plan",
      id: "plan-1",
      text: "十二集全剧规划。",
      review: null,
    });
    await expect(page.getByLabel("全剧规划编辑区")).toHaveValue(
      "十二集全剧规划。"
    );
    await expect(loading).toHaveCount(0);
    expect(requests).toBe(2);
  });
}

test("全剧规划指向待审骨架，保存并解析后可在十维区审核当前稿", async ({
  page,
}) => {
  const state = snapshot();
  const skeleton = state.artifacts[0];
  skeleton.review = null;
  const actions: unknown[] = [];
  const editedText = "林秀兰签收还款，重新安排工作与探望。";
  let releaseSave!: () => void;
  let releaseReview!: () => void;
  const savePending = new Promise<void>((resolve) => (releaseSave = resolve));
  const reviewPending = new Promise<void>(
    (resolve) => (releaseReview = resolve)
  );
  await page.route("**/api/**", async (route) => {
    const request = route.request();
    const path = new URL(request.url()).pathname;
    if (path === "/api/screenplays/writing-1/artifacts") {
      const body = request.postDataJSON();
      actions.push(body);
      await savePending;
      skeleton.projectionStatus = "stale";
      skeleton.text = body.text;
      state.version++;
    }
    if (path === "/api/screenplays/writing-1/jobs") {
      const body = request.postDataJSON();
      actions.push(body);
      if (body.action === "parse") skeleton.projectionStatus = "current";
      if (body.action === "review") {
        await reviewPending;
        skeleton.review = {
          ...snapshot().artifacts[0].review!,
          status: "needs_review",
        };
      }
      state.version++;
    }
    return route.fulfill({
      json: path.startsWith("/api/screenplays/writing-1")
        ? state
        : path.endsWith("/configs")
          ? { configs: [] }
          : [],
    });
  });
  await page.goto("/screenplay.html?advanced=1");
  await page.getByRole("button", { name: "3. 分集安排" }).click();
  await expect(
    page.getByRole("button", { name: "生成全剧规划" })
  ).toBeDisabled();
  await page.getByRole("button", { name: "前往故事骨架" }).click();
  const toolbar = page.getByRole("group", { name: "故事骨架操作" });
  const save = toolbar.getByRole("button", { name: "保存并锁定" });
  const reviewActions = page.getByRole("group", { name: "骨架审核与修复" });
  const review = reviewActions.getByRole("button", { name: "审核当前版本" });
  await expect(save).toBeDisabled();
  await expect(review).toBeEnabled();
  await page.getByLabel("故事骨架编辑区").fill(editedText);
  await expect(review).toBeDisabled();
  await save.click();
  await expect(toolbar.getByRole("button", { name: "保存中…" })).toBeDisabled();
  releaseSave();
  await expect(
    page.getByText("原稿已保存。重新解析后可审核当前版本。")
  ).toBeVisible();
  await expect(review).toBeDisabled();
  await toolbar.getByRole("button", { name: "重新解析原稿" }).click();
  await expect(review).toBeEnabled();
  await review.click();
  await expect(
    reviewActions.getByRole("button", { name: "审核中…" })
  ).toBeDisabled();
  await expect(
    page.getByText("正在审核当前版本。离开页面后审核会继续。")
  ).toBeVisible();
  releaseReview();
  await expect(page.getByText("当前版本审核已完成，需修订。")).toBeVisible();
  await expect(page.getByRole("region", { name: "十维自检" })).toBeInViewport();
  await expect
    .poll(() => actions)
    .toMatchObject([
      { text: editedText, expectedVersion: 1, locked: true },
      { action: "parse", artifactKind: "skeleton", expectedVersion: 2 },
      { action: "review", artifactKind: "skeleton", expectedVersion: 3 },
    ]);
});
test("待审稿可以下载，剧本页由用户自行交接文件", async ({ page }) => {
  const state = snapshot();
  state.units = [
    {
      id: "u1",
      key: "ep1",
      order: 1,
      title: "拿回钥匙",
      unitType: "episode",
      parentKey: null,
      summary: "她拿回老店钥匙",
    },
  ];
  state.artifacts.push({
    ...state.artifacts[0],
    id: "script-1",
    kind: "script",
    unitKey: "ep1",
    confirmed: false,
    review: null,
  });
  await page.route("**/api/**", async (route) => {
    const path = new URL(route.request().url()).pathname;
    if (path === "/api/screenplays/writing-1")
      return route.fulfill({ json: state });
    if (path === "/api/writing-authors") return route.fulfill({ json: [] });
    if (path === "/api/ai-models/configs")
      return route.fulfill({ json: { configs: [] } });
    return route.fulfill({
      status: 500,
      json: { error: `Unexpected ${path}` },
    });
  });
  await page.goto("/screenplay.html?advanced=1");
  await page.getByRole("button", { name: "5. 检查和下载" }).click();
  await expect(
    page.getByRole("button", { name: "以当前单元创建制作草稿" })
  ).toHaveCount(0);
  await expect(page.locator('a[href^="/storyboards"]')).toHaveCount(0);
  await page.getByText("下载", { exact: true }).click();
  await expect(page.getByRole("link", { name: "下载文件" })).toHaveAttribute(
    "href",
    "/api/screenplays/writing-1/export?format=docx&unitKey=ep1"
  );
});

for (const width of [375, 1280]) {
  test(`创作 Agent 成稿可在正文页确认并跟踪需求审核（${width}px）`, async ({
    page,
  }) => {
    await page.setViewportSize({ width, height: 900 });
    const state = snapshot();
    state.origin = "creation_agent";
    const idea: WritingArtifactSnapshot = {
      ...state.artifacts[0],
      kind: "idea",
      text: state.settings.requirements,
      review: null,
    };
    state.artifacts = [
      idea,
      {
        ...idea,
        id: "script",
        kind: "script",
        unitKey: "episode-1",
        revisionId: "script-rev",
        text: "母亲：我自己开门。",
        content: { creationAgent: true },
      },
    ];
    state.units = [
      {
        id: "u",
        key: "episode-1",
        order: 1,
        title: "钥匙",
        unitType: "episode",
        parentKey: null,
        summary: "",
      },
    ];
    const posts: unknown[] = [];
    await page.route("**/api/**", (route) => {
      const path = new URL(route.request().url()).pathname;
      if (path.endsWith("/jobs") && route.request().method() === "POST") {
        const body = route.request().postDataJSON();
        posts.push(body);
        state.version++;
        state.activeJob = {
          ...body,
          id: "job",
          status: "QUEUED",
          createdAt: state.updatedAt,
          updatedAt: state.updatedAt,
        };
        return route.fulfill({ json: state });
      }
      return route.fulfill({
        json:
          path === "/api/screenplays/writing-1"
            ? state
            : path.endsWith("/configs")
              ? { configs: [] }
              : [],
      });
    });
    await page.goto("/screenplay.html?advanced=1&stage=script");
    await page.getByRole("button", { name: "确认并审核故事需求" }).click();
    const waiting = page.getByRole("button", {
      name: "正在审核故事需求…",
      exact: true,
    });
    await expect(waiting).toBeDisabled();
    await page.reload();
    await expect(waiting).toBeDisabled();
    expect(posts).toEqual([
      expect.objectContaining({
        confirmRequirements: true,
        action: "review",
        artifactKind: "idea",
        expectedVersion: 1,
      }),
    ]);
    state.activeJob = null;
    state.requirementsBaseline = requirementsBaseline(state, idea.revisionId);
    state.version++;
    await page.reload();
    await expect(page.getByText(/故事需求基准已经确认/).first()).toBeVisible();
    await expect(
      page.getByRole("button", { name: "生成故事骨架", exact: true })
    ).toBeEnabled();
    await expect(page.getByLabel("剧本编辑区")).toHaveValue(
      "母亲：我自己开门。"
    );
  });

  test(`已有 Agent 正文时先打开稿件并按实际保存工件提供下载（${width}px）`, async ({
    page,
  }) => {
    await page.setViewportSize({ width, height: 900 });
    const state = snapshot();
    state.origin = "creation_agent";
    state.creationPlan = {
      sourceTaskId: "creation-task-1",
      contentHash: "creation-plan-hash",
      text: "第1集：婆媳在饭桌上争执，主角作出选择。",
    };
    state.settings = {
      ...defaultWritingSettings("short_drama"),
      specification: {
        medium: "short_drama",
        episodeCount: 2,
        targetEpisodeSeconds: 75,
      },
    };
    state.units = [
      {
        id: "unit-1",
        key: "episode-1",
        order: 1,
        title: "拿回钥匙",
        unitType: "episode",
        parentKey: null,
        summary: "",
      },
    ];
    const skeleton = state.artifacts[0];
    const script: WritingArtifactSnapshot = {
      ...skeleton,
      id: "script-1",
      kind: "script",
      unitKey: "episode-1",
      content: { creationAgent: true, episodeNumber: 1 },
      text: "林秀兰：我自己开门。\n△ 她把钥匙收进衣袋。",
      review: null,
    };
    state.artifacts = [script];
    await page.route("**/api/**", (route) => {
      const path = new URL(route.request().url()).pathname;
      const json =
        path === "/api/screenplays/writing-1"
          ? state
          : path.endsWith("/configs")
            ? { configs: [] }
            : [];
      return route.fulfill({ json });
    });

    await page.goto("/screenplay.html?advanced=1");
    await expect(
      page.getByText("这是创作 Agent 生成的稿件。", { exact: false })
    ).toBeVisible();
    await expect(
      page.getByText("已保存 1/2 集正文。", { exact: false })
    ).toBeVisible();
    await expect(
      page.getByText("正式故事骨架尚未生成。", { exact: false })
    ).toBeVisible();
    await page.getByRole("button", { name: "4. 分集写作" }).click();
    await expect(page.getByLabel("剧本编辑区")).toHaveValue(script.text);
    await expect(page.getByRole("region", { name: "本集大纲" })).toHaveCount(0);
    await expect(
      page.getByText("分集写作 Skill", { exact: true })
    ).toBeVisible();
    await expect(
      page.getByRole("button", { name: "保存分集写作 Skill" })
    ).toBeHidden();
    await page.getByRole("button", { name: "前往全剧规划" }).click();
    await expect(page.getByRole("region", { name: "故事画布" })).toHaveCount(0);
    await page.getByRole("button", { name: "前往故事骨架" }).click();
    await expect(page.getByText("请先确认故事需求基准。")).toBeVisible();
    await expect(
      page.getByRole("button", { name: "生成故事骨架", exact: true })
    ).toBeDisabled();

    await page.getByRole("button", { name: "5. 检查和下载" }).click();
    await page.getByText("下载", { exact: true }).click();
    const downloads = page.getByLabel("下载什么");
    await expect(page.getByRole("link", { name: "下载文件" })).toHaveAttribute(
      "href",
      /format=docx&unitKey=episode-1/
    );
    await expect(downloads.locator("option")).toHaveText(["剧本"]);
    await page.getByLabel("文件格式").selectOption("json");
    await expect(page.getByRole("link", { name: "下载文件" })).toHaveAttribute(
      "href",
      /format=json&unitKey=episode-1/
    );
    await expect(
      page.getByRole("button", { name: "检查整部剧" })
    ).toBeDisabled();

    state.artifacts.push(
      skeleton,
      { ...skeleton, id: "plan-1", kind: "plan", text: "全剧十集规划。" },
      {
        ...skeleton,
        id: "outline-1",
        kind: "outline",
        unitKey: "episode-1",
        text: "林秀兰拒绝交出钥匙。",
      }
    );
    await page.reload();
    await page.getByText("下载", { exact: true }).click();
    await expect(downloads.locator("option")).toHaveText([
      "剧本",
      "故事和人物",
      "每集安排",
      "大纲",
    ]);
    const file = page.getByRole("link", { name: "下载文件" });
    await downloads.selectOption("plan");
    await expect(file).toHaveAttribute(
      "href",
      "/api/screenplays/writing-1/export?format=txt&kind=plan"
    );
    await downloads.selectOption("outline");
    await expect(file).toHaveAttribute(
      "href",
      "/api/screenplays/writing-1/export?format=txt&kind=outline&unitKey=episode-1"
    );
  });
}

test("文字调用用完时能再加，没用完不显示按钮", async ({ page }) => {
  const state = snapshot();
  state.budgetLimit = 300;
  state.budgetUsed = 21;
  state.requirementsBaseline = requirementsBaseline(state);
  const posts: Record<string, unknown>[] = [];
  await page.route("**/api/**", async (route) => {
    const path = new URL(route.request().url()).pathname;
    if (path === "/api/screenplays/writing-1/resume") {
      posts.push(route.request().postDataJSON());
      state.budgetLimit = 350;
    }
    return route.fulfill({
      json: path.startsWith("/api/screenplays/writing-1")
        ? state
        : path.endsWith("/configs")
          ? { configs: [] }
          : [],
    });
  });
  await page.goto("/screenplay.html?advanced=1");
  const add = page.getByRole("button", { name: "再加 50 次文字调用" });
  await expect(
    page.getByText(/已用 21 次文字模型，最多\s*300 次/)
  ).toBeVisible();
  await expect(add).toHaveCount(0);
  state.budgetUsed = 300;
  await page.reload();
  await add.click();
  await page.getByRole("button", { name: "继续自动写作" }).click();
  await expect.poll(() => posts).toMatchObject([{ budgetLimit: 350 }]);
});

test("另一编辑器未保存时全部生成入口禁用，锁稿修订与润色也禁用", async ({
  page,
}) => {
  const state = snapshot();
  state.units = [
    {
      id: "u1",
      key: "e1",
      order: 1,
      title: "拿回钥匙",
      unitType: "episode",
      parentKey: null,
      summary: "她拿回钥匙",
    },
  ];
  const base = state.artifacts[0];
  state.artifacts.push({
    ...base,
    id: "outline-1",
    kind: "outline",
    unitKey: "e1",
    revisionId: "outline-rev",
  });
  state.artifacts.push({
    ...base,
    id: "script-1",
    kind: "script",
    unitKey: "e1",
    revisionId: "script-rev",
    locked: true,
  });
  let jobs = 0;
  await page.route("**/api/**", async (route) => {
    const path = new URL(route.request().url()).pathname;
    if (path.endsWith("/jobs")) jobs++;
    if (path === "/api/screenplays/writing-1")
      return route.fulfill({ json: state });
    if (path === "/api/writing-authors") return route.fulfill({ json: [] });
    if (path === "/api/ai-models/configs")
      return route.fulfill({ json: { configs: [] } });
    return route.fulfill({
      status: 500,
      json: { error: `Unexpected ${path}` },
    });
  });
  await page.goto("/screenplay.html?advanced=1");
  await page.getByRole("button", { name: "4. 分集写作" }).click();
  const script = page.getByRole("region", { name: "剧本", exact: true });
  await expect(
    script.getByRole("button", { name: "按审核修复" })
  ).toBeDisabled();
  await expect(script.getByRole("button", { name: "台词润色" })).toBeDisabled();
  await page
    .getByLabel("本集大纲编辑区")
    .fill("尚未保存的大纲，必须先提交再写毛坯。");
  await expect(
    page.getByRole("button", { name: "生成分场大纲" })
  ).toBeDisabled();
  await expect(script.getByRole("button", { name: "重新审核" })).toBeDisabled();
  await expect(
    page.getByText("有未保存修改，请先保存后再生成或审核。", { exact: true })
  ).toBeVisible();
  expect(jobs).toBe(0);
});

test("只有失败候选的单元画布不称正文已保存", async ({ page }) => {
  const state = snapshot();
  state.units = [
    {
      id: "u1",
      key: "e1",
      order: 1,
      title: "拿回钥匙",
      unitType: "episode",
      parentKey: null,
      summary: "她拿回钥匙",
    },
  ];
  state.artifacts.push(
    {
      ...state.artifacts[0],
      id: "plan-1",
      kind: "plan",
      revisionId: "plan-revision",
      text: "第一集，拿回钥匙。",
      content: {},
    },
    {
      ...state.artifacts[0],
      id: "script-1",
      kind: "script",
      unitKey: "e1",
      revisionId: "",
      text: "",
      review: null,
      candidate: {
        revisionId: "bad-candidate",
        text: "未通过结构校验的候选",
        content: {},
      },
    }
  );
  await page.route("**/api/**", async (route) => {
    const path = new URL(route.request().url()).pathname;
    if (path === "/api/screenplays/writing-1")
      return route.fulfill({ json: state });
    if (path === "/api/writing-authors") return route.fulfill({ json: [] });
    if (path === "/api/ai-models/configs")
      return route.fulfill({ json: { configs: [] } });
    return route.fulfill({
      status: 500,
      json: { error: `Unexpected ${path}` },
    });
  });
  await page.goto("/screenplay.html?advanced=1");
  await page.getByRole("button", { name: "3. 分集安排" }).click();
  await expect(
    page.getByText("仅候选，正文待写", { exact: false })
  ).toBeVisible();
  await expect(page.getByText("正文已保存", { exact: false })).toHaveCount(0);
  await page.getByRole("button", { name: "4. 分集写作" }).click();
  await expect(
    page.getByText("仅有候选，当前正文尚未保存。", { exact: true })
  ).toBeVisible();
});

for (const width of [375, 1280]) {
  test(`正文首稿显示保存等待，失败保留原稿并可重试（${width}px）`, async ({
    page,
  }) => {
    const state = snapshot();
    state.units = [
      {
        id: "u1",
        key: "e1",
        order: 1,
        title: "开门",
        unitType: "episode",
        parentKey: null,
        summary: "她开了店门",
      },
    ];
    const original =
      "1-1 内 日 老店\n△林秀兰用钥匙推开门。\n林秀兰：今天还开门。\n";
    let submitCount = 0;
    let finishFailure!: () => void;
    const failResponse = new Promise<void>((resolve) => {
      finishFailure = resolve;
    });
    await page.setViewportSize({ width, height: 850 });
    await page.route("**/api/**", async (route) => {
      const path = new URL(route.request().url()).pathname;
      if (path.endsWith("/script-draft")) {
        submitCount++;
        expect(route.request().postDataJSON()).toEqual({
          unitKey: "e1",
          text: original,
          expectedVersion: 1,
        });
        if (submitCount === 1) {
          await failResponse;
          return route.fulfill({
            status: 409,
            json: { error: "本作品有写作任务，完成后可保存正文首稿" },
          });
        }
        state.version++;
        state.artifacts.push({
          ...state.artifacts[0],
          id: "script-1",
          kind: "script",
          unitKey: "e1",
          revisionId: "human-1",
          text: original,
          content: { manualFirstDraft: true },
          locked: true,
          projectionStatus: "stale",
          review: null,
        });
      }
      return route.fulfill({
        json: path.includes("/screenplays/")
          ? state
          : path.endsWith("/configs")
            ? { configs: [] }
            : [],
      });
    });
    await page.goto("/screenplay.html?advanced=1");
    const episodePage = page.getByRole("button", { name: "4. 分集写作" });
    await episodePage.click();
    const input = page.getByLabel("本集正文首稿");
    const save = page.getByRole("button", {
      name: "保存正文首稿",
      exact: true,
    });
    await input.fill(original);
    await save.click();
    await expect(
      page.getByRole("button", { name: "保存正文首稿中…" })
    ).toHaveAttribute("aria-busy", "true");
    finishFailure();
    await expect(
      page.getByText("本作品有写作任务，完成后可保存正文首稿")
    ).toBeVisible();
    await expect(input).toHaveValue(original);
    await save.click();
    await expect(page.getByText(/正文首稿已保存。完成「/)).toBeVisible();
    await expect(
      page.getByRole("button", { name: "重新解析原稿" })
    ).toBeDisabled();
    await page.reload();
    await episodePage.click();
    await expect(page.getByLabel("剧本编辑区")).toHaveValue(original);
  });

  test(`全剧规划和分集直接修复后自动审核（${width}px）`, async ({ page }) => {
    test.setTimeout(90_000);
    await page.setViewportSize({ width, height: 900 });
    const state = snapshot();
    const base = state.artifacts[0];
    const reportFor = (
      target: WritingArtifactSnapshot,
      score: number,
      final = false
    ) => ({
      ...base.review!,
      id: `review-${target.revisionId}`,
      status: final ? ("pass" as const) : ("needs_review" as const),
      contentHash: target.contentHash,
      dimensions: (target.kind === "plan"
        ? PLAN_DIMENSIONS
        : UNIT_DIMENSIONS
      ).map(([key, label]) => ({
        key,
        label,
        status: "assessed" as const,
        score,
        reason: "原稿依据",
        evidence: [target.text],
      })),
      issues: final
        ? []
        : [
            {
              severity: "warning" as const,
              dimensionKey: "rhythm",
              location: "开场",
              message: "补足节奏变化",
              evidence: target.text,
              proposedChange: "补交接动作",
            },
          ],
    });
    const plan: WritingArtifactSnapshot = {
      ...base,
      id: "plan",
      kind: "plan",
      revisionId: "plan-original",
      text: "当前全剧规划",
      locked: true,
    };
    const episodes = (["outline", "beats", "script"] as const).map((kind) => ({
      ...base,
      id: kind,
      kind,
      unitKey: "e1",
      revisionId: kind + "-original",
      text: kind + "原稿",
    }));
    for (const target of [plan, ...episodes])
      target.review = reportFor(target, 7);
    state.units = [
      {
        id: "u1",
        key: "e1",
        order: 1,
        title: "第1集",
        unitType: "episode",
        parentKey: null,
        summary: "开门",
      },
    ];
    state.artifacts.push(plan, ...episodes);
    const active = (
      target: WritingArtifactSnapshot,
      action: "revise" | "review" | "polish"
    ) => ({
      id: `${target.id}-${action}`,
      status: "PROCESSING",
      action,
      artifactKind: target.kind,
      unitKey: target.unitKey,
      directRepair: action !== "polish",
      error: null,
      createdAt: state.updatedAt,
      updatedAt: state.updatedAt,
    });
    await page.route("**/api/**", async (route) => {
      const path = new URL(route.request().url()).pathname;
      if (path.endsWith("/artifacts") && route.request().method() === "PATCH") {
        expect(route.request().postDataJSON()).toEqual({
          artifactId: plan.id,
          expectedVersion: state.version,
          locked: false,
        });
        plan.locked = false;
        state.version++;
      }
      if (path.endsWith("/jobs")) {
        const { action, artifactKind, reviewCandidateRevisionId } = route
          .request()
          .postDataJSON();
        expect(reviewCandidateRevisionId).toBeUndefined();
        const target = state.artifacts.find(
          (artifact) => artifact.kind === artifactKind
        )!;
        state.activeJob = {
          ...active(target, action),
          directRepair: action === "revise",
        };
        state.status = "running";
        state.version++;
      }
      return route.fulfill({
        json: path.includes("/screenplays/")
          ? state
          : path.endsWith("/configs")
            ? { configs: [] }
            : [],
      });
    });
    const finish = () => {
      state.activeJob = null;
      state.status = "idle";
      state.version++;
    };
    const repair = async (
      target: WritingArtifactSnapshot,
      label: string,
      canFail = false
    ) => {
      const region = page.getByRole("region", { name: label, exact: true });
      const report = region.getByRole("region", { name: "十维自检" });
      const actions = region.getByRole("group", { name: label + "审核与修复" });
      const editor = region.getByLabel(label + "编辑区");
      await expect(
        report.locator("summary").filter({ hasText: "/10" })
      ).toHaveCount(10);
      await expect(report.getByText("70 / 100")).toBeVisible();
      expect((await actions.boundingBox())!.y).toBeGreaterThan(
        (await report.boundingBox())!.y
      );
      await expect(report.getByText("补足节奏变化")).toBeHidden();
      await report.locator("summary").filter({ hasText: "节奏" }).click();
      await expect(report.getByText("修改建议：补交接动作")).toBeVisible();
      await report.getByRole("button", { name: "定位到原句" }).click();
      await expect(editor).toBeFocused();
      await actions.getByRole("button", { name: "按审核修复" }).click();
      await expect(
        actions.getByRole("button", { name: "修复当前稿中…" })
      ).toBeDisabled();
      await expect.poll(() => state.activeJob?.artifactKind).toBe(target.kind);
      await expect(editor).toHaveValue(target.text);
      target.text += "已修复";
      target.revisionId += "-repaired";
      target.contentHash += "-repaired";
      target.review = null;
      state.activeJob = active(target, "review");
      state.version++;
      await page.reload();
      await expect(
        actions.getByRole("button", { name: "自动审核中…" })
      ).toBeDisabled();
      await expect(editor).toHaveValue(target.text);
      await expect(
        report.locator("summary").filter({ hasText: "待审核" })
      ).toHaveCount(10);
      if (canFail) {
        state.jobs = [
          {
            ...active(target, "review"),
            status: "FAILED_CONTENT",
            error: "自动审核失败",
          },
        ];
        finish();
        await expect(
          region.getByText("自动审核失败 可审核当前版本。", { exact: true })
        ).toBeVisible();
        await actions.getByRole("button", { name: "审核当前版本" }).click();
        await expect(
          actions.getByRole("button", { name: "审核中…", exact: true })
        ).toBeDisabled();
        await expect.poll(() => state.activeJob?.action).toBe("review");
      }
      target.review = reportFor(target, 9, true);
      state.jobs = [];
      finish();
      await page.reload();
      await expect(report.getByText("90 / 100")).toBeVisible();
      await expect(
        region.getByRole("button", { name: /应用候选|审核规划候选/ })
      ).toHaveCount(0);
    };
    await page.goto("/screenplay.html?advanced=1");
    await page.getByRole("button", { name: "3. 分集安排" }).click();
    const planActions = page.getByRole("group", { name: "全剧规划审核与修复" });
    const planRepair = planActions.getByRole("button", { name: "按审核修复" });
    await expect(planRepair).toBeDisabled();
    await planActions.getByRole("button", { name: "解锁全剧规划" }).click();
    await expect(planRepair).toBeEnabled();
    await expect(
      planActions.getByRole("button", { name: "解锁全剧规划" })
    ).toHaveCount(0);
    await repair(plan, "全剧规划", true);
    await page.getByRole("button", { name: "4. 分集写作" }).click();
    for (const [index, label] of ["本集大纲", "分场大纲", "剧本"].entries())
      await repair(episodes[index], label);
    const script = page.getByRole("region", { name: "剧本", exact: true });
    await script.getByRole("button", { name: "台词润色", exact: true }).click();
    await expect(
      script.getByRole("button", { name: "台词润色中…" })
    ).toBeDisabled();
    await expect.poll(() => state.activeJob?.action).toBe("polish");
    episodes[2].text += "润色";
    episodes[2].review = { ...base.review!, status: "stale" };
    finish();
    await page.reload();
    await expect(script.getByLabel("剧本编辑区")).toHaveValue(episodes[2].text);
    await expect(
      script.getByRole("button", { name: "按审核修复" })
    ).toBeDisabled();
  });
}

test("体裁数字范围与服务器合同一致", async ({ page }) => {
  await page.route("**/api/**", async (route) => {
    const path = new URL(route.request().url()).pathname;
    if (path === "/api/screenplays/writing-1")
      return route.fulfill({ json: snapshot() });
    if (path === "/api/writing-authors") return route.fulfill({ json: [] });
    if (path === "/api/ai-models/configs")
      return route.fulfill({ json: { configs: [] } });
    return route.fulfill({
      status: 500,
      json: { error: `Unexpected ${path}` },
    });
  });
  await page.goto("/screenplay.html?advanced=1");
  await expect(page.getByLabel("全剧集数")).toHaveAttribute("max", "100");
  await page.getByRole("button", { name: "电影", exact: true }).click();
  await expect(page.getByLabel("规划场次数")).toHaveAttribute("max", "300");
});

test("历史分页可比对，候选不可恢复，恢复追加新锁定版本并撤回旧审核", async ({
  page,
}) => {
  const historicalReview = snapshot().artifacts[0].review!;
  let state = snapshot();
  let restored: Record<string, unknown> | undefined;
  const cursors: Array<string | null> = [];
  const revision = (
    id: string,
    version: number,
    text: string,
    candidate = false
  ) => ({
    id,
    version,
    text,
    content: {},
    source: "human",
    candidate,
    isCurrent: id === "rev-1",
    contentHash: id,
    createdAt: new Date().toISOString(),
  });
  await page.route("**/api/**", async (route) => {
    const request = route.request(),
      url = new URL(request.url()),
      path = url.pathname;
    if (path === "/api/screenplays/writing-1")
      return route.fulfill({ json: state });
    if (path === "/api/screenplays/writing-1/history") {
      expect(url.searchParams.get("artifactId")).toBe("skeleton-1");
      expect(url.searchParams.get("limit")).toBe("10");
      const cursor = url.searchParams.get("cursor");
      cursors.push(cursor);
      return route.fulfill({
        json: {
          revisions: cursor
            ? [
                {
                  ...revision("history-old", 1, "最早的原稿，保留手艺传承。"),
                  dependenciesHash: "dependencies-1",
                  review: {
                    ...historicalReview,
                    summary: "历史审核保留了手艺传承",
                    reviewSkill: { id: "drama-story-doctor", version: "2.0.0" },
                  },
                },
              ]
            : [
                revision("rev-1", 3, state.artifacts[0].text),
                revision("candidate", 2, "未采用的候选", true),
              ],
          nextCursor: cursor ? null : "cursor-2",
        },
      });
    }
    if (path === "/api/screenplays/writing-1/restore") {
      restored = request.postDataJSON();
      state = {
        ...state,
        version: 2,
        artifacts: [
          {
            ...state.artifacts[0],
            revisionId: "restored-rev",
            version: 4,
            text: "最早的原稿，保留手艺传承。",
            locked: true,
            confirmed: false,
            projectionStatus: "stale",
            review: null,
          },
        ],
      };
      return route.fulfill({ json: state });
    }
    if (path === "/api/writing-authors") return route.fulfill({ json: [] });
    if (path === "/api/ai-models/configs")
      return route.fulfill({ json: { configs: [] } });
    return route.fulfill({
      status: 500,
      json: { error: `Unexpected ${path}` },
    });
  });
  await page.goto("/screenplay.html?advanced=1");
  await page.getByRole("button", { name: "2. 故事结构和人物" }).click();
  await page.getByRole("button", { name: "历史版本", exact: true }).click();
  const history = page.getByRole("region", { name: "故事骨架历史版本" });
  await history.getByLabel("选择历史版本").selectOption("candidate");
  await expect(
    history.getByRole("button", { name: "恢复为新版本并锁定" })
  ).toBeDisabled();
  await history.getByRole("button", { name: "加载更多版本" }).click();
  await history.getByLabel("选择历史版本").selectOption("history-old");
  await expect(
    history.getByText("最早的原稿，保留手艺传承。", { exact: true })
  ).toBeVisible();
  await history.getByText("所选版本的审核报告").click();
  await expect(history.getByText("历史审核保留了手艺传承")).toBeVisible();
  await expect(history.getByText("drama-story-doctor · 2.0.0")).toBeVisible();
  await history.getByLabel("与此版本比较").selectOption("candidate");
  await history.getByRole("button", { name: "查看文字差异" }).click();
  const changes = history.getByLabel("所选版本的文字差异");
  await expect(changes.getByText("− 最早的原稿，保留手艺传承。")).toBeVisible();
  await expect(changes.getByText("+ 未采用的候选")).toBeVisible();
  await history.getByRole("button", { name: "收起文字差异" }).click();
  await history.getByRole("button", { name: "恢复为新版本并锁定" }).click();
  await expect
    .poll(() => restored)
    .toMatchObject({
      artifactId: "skeleton-1",
      revisionId: "history-old",
      expectedVersion: 1,
    });
  await expect(page.getByLabel("故事骨架编辑区")).toHaveValue(
    "最早的原稿，保留手艺传承。"
  );
  await expect(page.getByRole("button", { name: "解锁此对象" })).toBeVisible();
  await expect(
    page
      .getByRole("region", { name: "十维自检" })
      .getByText("待审核", { exact: true })
  ).toHaveCount(10);
  expect(cursors).toContain("cursor-2");
});

test("历史恢复遇并发冲突保留当前稿，未保存时禁止恢复", async ({ page }) => {
  const state = snapshot();
  let restores = 0;
  await page.route("**/api/**", async (route) => {
    const path = new URL(route.request().url()).pathname;
    if (path === "/api/screenplays/writing-1")
      return route.fulfill({ json: state });
    if (path.endsWith("/history"))
      return route.fulfill({
        json: {
          revisions: [
            {
              id: "history-old",
              version: 1,
              text: "历史原文",
              content: {},
              createdAt: new Date().toISOString(),
              source: "human",
              contentHash: "old",
              candidate: false,
              isCurrent: false,
            },
          ],
          nextCursor: null,
        },
      });
    if (path.endsWith("/restore")) {
      restores++;
      return route.fulfill({
        status: 409,
        json: { error: "工作区已有更新，请重新读取" },
      });
    }
    if (path === "/api/writing-authors") return route.fulfill({ json: [] });
    if (path === "/api/ai-models/configs")
      return route.fulfill({ json: { configs: [] } });
    return route.fulfill({
      status: 500,
      json: { error: `Unexpected ${path}` },
    });
  });
  await page.goto("/screenplay.html?advanced=1");
  await page.getByRole("button", { name: "2. 故事结构和人物" }).click();
  await page.getByRole("button", { name: "历史版本", exact: true }).click();
  const restore = page.getByRole("button", { name: "恢复为新版本并锁定" });
  await restore.click();
  await expect(page.getByRole("alert")).toContainText(
    "工作区已有更新，请重新读取"
  );
  await expect(page.getByLabel("故事骨架编辑区")).toHaveValue(
    state.artifacts[0].text
  );
  await page.getByLabel("故事骨架编辑区").fill("尚未保存的重要手改");
  await expect(restore).toBeDisabled();
  expect(restores).toBe(1);
});

function partSnapshot(): WritingSnapshot {
  const state = snapshot();
  state.budgetLimit = 300;
  state.settings.specification = {
    medium: "short_drama",
    episodeCount: 20,
    targetEpisodeSeconds: 90,
  };
  state.requirementsBaseline = requirementsBaseline(state);
  state.units = Array.from({ length: 20 }, (_, index) => ({
    id: `u${index + 1}`,
    key: `e${index + 1}`,
    order: index + 1,
    title: `第${index + 1}集事件`,
    unitType: "episode" as const,
    parentKey: null,
    summary: "她通过选择拿回钥匙。",
  }));
  const base = state.artifacts[0];
  state.artifacts.push({
    ...base,
    id: "plan-1",
    kind: "plan",
    revisionId: "plan-rev-1",
    content: {
      title: state.title,
      parts: [
        { id: "p1", title: "开端", start: 1, end: 10, goal: "拿回老店" },
        { id: "p2", title: "上升", start: 11, end: 20, goal: "重开门店" },
      ],
      units: state.units.map((unit) => ({
        key: unit.key,
        order: unit.order,
        title: unit.title,
        unitType: unit.unitType,
        parentKey: unit.parentKey,
        summary: unit.summary,
      })),
      storylines: [],
      relationships: [],
      threads: [],
      events: [],
      ending: "她拿回招牌，重新开业。",
    },
  });
  for (const unit of state.units.slice(0, 12))
    for (const kind of ["outline", "beats", "script"] as const)
      state.artifacts.push({
        ...base,
        id: `${kind}-${unit.key}`,
        kind,
        unitKey: unit.key,
        revisionId: `${kind}-${unit.key}-rev`,
      });
  return state;
}

test("Part续写显示真实范围与进度，提交当前规划版本和本段单元，不重写已完成集", async ({
  page,
}) => {
  const state = partSnapshot();
  state.artifacts = state.artifacts.filter(
    (artifact) => artifact.unitKey !== "e1"
  );
  let job: Record<string, unknown> | undefined;
  await page.route("**/api/**", async (route) => {
    const path = new URL(route.request().url()).pathname;
    if (path === "/api/screenplays/writing-1")
      return route.fulfill({ json: state });
    if (path.endsWith("/jobs")) {
      job = route.request().postDataJSON();
      return route.fulfill({
        json: {
          ...state,
          status: "running",
          runMode: "auto",
          runScope: job!.scope,
          activeJob: {
            id: "part-job",
            action: "outline",
            artifactKind: "outline",
            unitKey: "e13",
            status: "SUBMITTING",
            error: null,
            createdAt: state.updatedAt,
            updatedAt: state.updatedAt,
          },
        },
      });
    }
    if (path === "/api/writing-authors") return route.fulfill({ json: [] });
    if (path === "/api/ai-models/configs")
      return route.fulfill({ json: { configs: [] } });
    return route.fulfill({
      status: 500,
      json: { error: `Unexpected ${path}` },
    });
  });
  await page.goto("/screenplay.html?advanced=1");
  await page.getByRole("button", { name: "4. 分集写作" }).click();
  await page.getByLabel("选择写作分段").selectOption("p2");
  await expect(
    page.getByText("本段正文 2/10 · 当前已审 2/10", { exact: true })
  ).toBeVisible();
  await expect(
    page.getByText("下一步：第 13 集", { exact: false })
  ).toBeVisible();
  await page.getByRole("button", { name: "续写本段", exact: true }).click();
  await expect
    .poll(() => job)
    .toMatchObject({
      action: "outline",
      artifactKind: "outline",
      unitKey: "e13",
      auto: true,
      scope: {
        planRevisionId: "plan-rev-1",
        unitKeys: Array.from({ length: 10 }, (_, index) => `e${index + 11}`),
      },
    });
  const actions = page.getByRole("region", { name: "分段续写" });
  await expect(
    actions.getByRole("button", { name: "本段写作中…" })
  ).toHaveAttribute("aria-busy", "true");
  await expect(
    actions.getByRole("button", { name: "自动写完剩余" })
  ).toBeDisabled();
  await expect(
    page.getByRole("button", { name: "生成本集大纲" })
  ).not.toHaveAttribute("aria-busy", "true");
});

test("手动审核后idle继续保留本段范围，全剧自动写完显式清除范围，本段完成不冒充全剧完成", async ({
  page,
}) => {
  let state = partSnapshot();
  const scope = {
    planRevisionId: "plan-rev-1",
    unitKeys: state.units.slice(10).map((unit) => unit.key),
  };
  Object.assign(state, { runScope: scope, status: "idle" });
  let resumed: Record<string, unknown> | undefined,
    job: Record<string, unknown> | undefined;
  await page.route("**/api/**", async (route) => {
    const path = new URL(route.request().url()).pathname;
    if (path === "/api/screenplays/writing-1")
      return route.fulfill({ json: state });
    if (path.endsWith("/resume")) {
      resumed = route.request().postDataJSON();
      state = { ...state, status: "scope_completed" };
      return route.fulfill({ json: state });
    }
    if (path.endsWith("/jobs")) {
      job = route.request().postDataJSON();
      return route.fulfill({
        json: { ...state, status: "running", runScope: null },
      });
    }
    if (path === "/api/writing-authors") return route.fulfill({ json: [] });
    if (path === "/api/ai-models/configs")
      return route.fulfill({ json: { configs: [] } });
    return route.fulfill({
      status: 500,
      json: { error: `Unexpected ${path}` },
    });
  });
  await page.goto("/screenplay.html?advanced=1");
  await page.getByRole("button", { name: "继续本段写作", exact: true }).click();
  await expect
    .poll(() => resumed)
    .toMatchObject({ expectedVersion: 1, budgetLimit: 300 });
  expect(resumed).not.toHaveProperty("scope");
  await expect(
    page.getByText("本段写作与审核已完成，全剧仍按实际进度统计", {
      exact: true,
    })
  ).toBeVisible();
  await page.getByRole("button", { name: "4. 分集写作" }).click();
  await page.getByRole("button", { name: "自动写完剩余", exact: true }).click();
  await expect
    .poll(() => job)
    .toMatchObject({ auto: true, scope: null, unitKey: "e13" });
});

test("规划已过时不能启动Part续写", async ({ page }) => {
  const state = partSnapshot();
  state.artifacts.find((artifact) => artifact.kind === "plan")!.stale = true;
  let calls = 0;
  await page.route("**/api/**", async (route) => {
    const path = new URL(route.request().url()).pathname;
    if (path === "/api/screenplays/writing-1")
      return route.fulfill({ json: state });
    if (path.endsWith("/jobs") || path.endsWith("/resume")) calls++;
    if (path === "/api/writing-authors") return route.fulfill({ json: [] });
    if (path === "/api/ai-models/configs")
      return route.fulfill({ json: { configs: [] } });
    return route.fulfill({
      status: 500,
      json: { error: `Unexpected ${path}` },
    });
  });
  await page.goto("/screenplay.html?advanced=1");
  await page.getByRole("button", { name: "4. 分集写作" }).click();
  await expect(
    page.getByText("当前规划尚未通过有效审核，请先完成规划审核再按段续写。", {
      exact: true,
    })
  ).toBeVisible();
  await expect(
    page.getByRole("button", { name: "续写本段", exact: true })
  ).toBeDisabled();
  await page.getByRole("button", { name: "前往全剧规划" }).click();
  await expect(
    page.getByRole("button", { name: "3. 分集安排" })
  ).toHaveAttribute("aria-current", "step");
  expect(calls).toBe(0);
});

test("同页未保存改稿时Part续写和全剧续写均不提交", async ({ page }) => {
  const state = partSnapshot();
  let calls = 0;
  await page.route("**/api/**", async (route) => {
    const path = new URL(route.request().url()).pathname;
    if (path === "/api/screenplays/writing-1")
      return route.fulfill({ json: state });
    if (path.endsWith("/jobs") || path.endsWith("/resume")) calls++;
    if (path === "/api/writing-authors") return route.fulfill({ json: [] });
    if (path === "/api/ai-models/configs")
      return route.fulfill({ json: { configs: [] } });
    return route.fulfill({
      status: 500,
      json: { error: `Unexpected ${path}` },
    });
  });
  await page.goto("/screenplay.html?advanced=1");
  await page.getByRole("button", { name: "4. 分集写作" }).click();
  await page.getByLabel("选择写作分段").selectOption("p2");
  await page
    .getByLabel("本集大纲编辑区")
    .fill("重要修改尚未保存，先保留这一稿。");
  await expect(
    page.getByRole("button", { name: "续写本段", exact: true })
  ).toBeDisabled();
  await expect(
    page.getByRole("button", { name: "自动写完剩余", exact: true })
  ).toBeDisabled();
  expect(calls).toBe(0);
});

test("生成多套骨架后逐套对比，采用前仍显示原骨架", async ({ page }) => {
  let state = snapshot();
  state.requirementsBaseline = requirementsBaseline(state);
  let queued: Record<string, unknown> | undefined;
  let adopted: Record<string, unknown> | undefined;
  const options = [
    {
      revisionId: "variant-one",
      option: 1,
      content: { title: "守住老店", logline: "让老店回到街坊手中" },
      text: "林秀兰收回租约，将店交给老邻居共同经营。",
    },
    {
      revisionId: "variant-two",
      option: 2,
      content: { title: "另起一灶", logline: "离开老店开新的食堂" },
      text: "林秀兰放下旧招牌，带着年轻同伴另起一灶。",
    },
  ];
  const original = state.artifacts[0];
  await page.route("**/api/**", async (route) => {
    const request = route.request();
    const path = new URL(request.url()).pathname;
    if (path === "/api/screenplays/writing-1/jobs") {
      queued = request.postDataJSON();
      state = {
        ...state,
        version: 2,
        artifacts: [{ ...original, skeletonCandidates: options }],
      };
      return route.fulfill({ json: state });
    }
    if (path === "/api/screenplays/writing-1/artifacts") {
      adopted = request.postDataJSON();
      state = {
        ...state,
        version: 3,
        artifacts: [
          {
            ...original,
            ...options[1],
            review: null,
            skeletonCandidates: [options[0]],
          },
        ],
      };
      return route.fulfill({ json: state });
    }
    if (path === "/api/screenplays/writing-1")
      return route.fulfill({ json: state });
    if (path === "/api/writing-authors") return route.fulfill({ json: [] });
    if (path === "/api/ai-models/configs")
      return route.fulfill({ json: { configs: [] } });
    return route.fulfill({ status: 500, json: { error: path } });
  });

  await page.goto("/screenplay.html?stage=skeleton");
  await page.getByLabel("骨架方案数").selectOption("2");
  await expect(
    page.getByText("生成多套骨架使用一次文字模型调用", { exact: false })
  ).toBeVisible();
  await page
    .getByRole("button", { name: "重新生成故事骨架", exact: true })
    .click();
  await expect
    .poll(() => queued)
    .toMatchObject({ skeletonOptionCount: 2, auto: false });
  await expect(page.getByLabel("故事骨架编辑区")).toHaveValue(original.text);
  await page.getByText("方案 2 · 另起一灶").click();
  await expect(page.getByText(options[1].text, { exact: true })).toBeVisible();
  await page.getByRole("button", { name: "采用方案 2", exact: true }).click();
  await expect
    .poll(() => adopted)
    .toMatchObject({
      applyCandidateRevisionId: options[1].revisionId,
      expectedVersion: 2,
    });
  await expect(page.getByLabel("故事骨架编辑区")).toHaveValue(options[1].text);
  await expect(
    page.getByRole("button", { name: "采用方案 1", exact: true })
  ).toBeVisible();
});

test("套用内置标签、保存个人模板并在另一个草稿复用", async ({ page }) => {
  let template: { id: string; name: string; tags: string[] } | undefined;
  let created: WritingSnapshot["settings"] | undefined;
  await page.route("**/api/**", async (route) => {
    const request = route.request();
    const path = new URL(request.url()).pathname;
    if (path === "/api/writing-tag-templates") {
      if (request.method() === "POST") {
        template = { id: "saved-template", ...request.postDataJSON() };
        return route.fulfill({ json: template });
      }
      return route.fulfill({ json: template ? [template] : [] });
    }
    if (path === "/api/writing-tag-templates/saved-template") {
      template = undefined;
      return route.fulfill({ json: { deleted: true } });
    }
    if (path === "/api/screenplays/writing-1")
      return route.fulfill({ json: snapshot() });
    if (path === "/api/screenplays" && request.method() === "POST") {
      created = request.postDataJSON().settings;
      return route.fulfill({ json: { ...snapshot(), settings: created } });
    }
    return route.fulfill({
      json: path.endsWith("/configs") ? { configs: [] } : [],
    });
  });
  await page.goto("/screenplay.html?advanced=1");
  await page.getByRole("link", { name: "03 创作要求" }).click();
  await page.getByText("标签库与模板", { exact: true }).click();
  await page.getByRole("button", { name: "展开标签库" }).click();
  await page.getByRole("button", { name: "现实生活", exact: true }).click();
  await page.getByRole("button", { name: "乡村社会", exact: true }).click();
  await page
    .getByRole("region", { name: "标签库" })
    .getByRole("button", { name: "当代村庄", exact: true })
    .click();
  await expect(page.getByRole("button", { name: "当代村庄 ×" })).toBeVisible();
  await expect(
    page.getByRole("button", { name: "现实生活 · 大类 ×" })
  ).toHaveCount(0);
  await page.getByRole("button", { name: "标签模板", exact: true }).click();
  await page
    .getByLabel("选择标签模板")
    .selectOption({ label: "乡村家庭伦理 · 照护与权益（内置）" });
  await page.getByRole("button", { name: "套用模板", exact: true }).click();
  await page.getByRole("button", { name: "家庭偏心 ×", exact: true }).click();
  await page.getByRole("button", { name: "家庭伦理冲突", exact: true }).click();
  await page.getByRole("button", { name: "夫妻矛盾", exact: true }).click();
  await page.getByLabel("模板名称").fill("农村家庭短剧");
  await page.getByRole("button", { name: "保存为模板" }).click();
  await expect(page.getByText("标签模板已保存", { exact: true })).toBeVisible();
  expect(template?.tags).toContain("conflict:family:夫妻矛盾");
  await mockStoryCard(page);
  await page.goto("/screenplay.html?mode=new");
  await page.getByLabel("你的故事").fill("隔壁两家因为轮流照顾父亲吵起来。");
  await openMore(page, "题材标签和限制");
  await page.getByText("标签库与模板", { exact: true }).click();
  await page.getByRole("button", { name: "标签模板", exact: true }).click();
  await page.getByLabel("选择标签模板").selectOption({ label: "农村家庭短剧" });
  await page.getByRole("button", { name: "套用模板", exact: true }).click();
  await expect(page.getByRole("button", { name: "夫妻矛盾 ×" })).toBeVisible();
  await expect(page.getByLabel("你的故事")).toHaveValue(
    "隔壁两家因为轮流照顾父亲吵起来。"
  );
  await page.getByRole("button", { name: "删除模板" }).click();
  await page.getByRole("button", { name: "确认删除" }).click();
  await expect(page.getByText("标签模板已删除", { exact: true })).toBeVisible();
  await expect(page.getByRole("button", { name: "夫妻矛盾 ×" })).toBeVisible();
  await startFromStory(page);
  await expect.poll(() => created?.tags).toContain("conflict:family:夫妻矛盾");
  expect(created?.requirements).toBe("隔壁两家因为轮流照顾父亲吵起来。");
});

for (const viewport of [
  { width: 375, height: 812 },
  { width: 1280, height: 900 },
]) {
  test(`骨架十维内定位和勾选，直接修复后自动审核（${viewport.width}）`, async ({
    page,
  }) => {
    await page.setViewportSize(viewport);
    const state = snapshot();
    const original = state.artifacts[0];
    const originalText = original.text;
    const before = "林秀兰通过选择拿回老店";
    const issue = {
      severity: "suggestion" as const,
      repair: "author" as const,
      dimensionKey: "character",
      location: "开场",
      evidence: before,
      message: "补足交接动作",
      proposedChange: "增加签收",
      comparison: { before, after: "林秀兰签下收据，拿回老店" },
    };
    const dimensions = SKELETON_DIMENSIONS.map(([key, label]) => ({
      key,
      label,
      status: "assessed" as const,
      score: 7,
      reason: "已核对原句",
      evidence: [before],
    }));
    original.review = { ...original.review!, dimensions, issues: [issue] };
    const requests: Array<{ action: string; revisionIssueNumbers?: number[] }> =
      [];
    let release!: () => void;
    const pending = new Promise<void>((resolve) => (release = resolve));
    const active = (
      action: "revise" | "review"
    ): NonNullable<WritingSnapshot["activeJob"]> => ({
      id: action === "revise" ? "repair" : "automatic-audit",
      status: "PROCESSING",
      action,
      artifactKind: "skeleton",
      unitKey: "global",
      directRepair: true,
      createdAt: state.updatedAt,
      updatedAt: state.updatedAt,
      error: null,
    });
    await page.route("**/api/**", async (route) => {
      const path = new URL(route.request().url()).pathname;
      if (path.endsWith("/jobs")) {
        const body = route.request().postDataJSON();
        requests.push(body);
        if (body.action === "revise") {
          await pending;
          state.activeJob = active("revise");
          state.status = "running";
        } else {
          state.activeJob = null;
          state.status = "idle";
          state.jobs = [];
          original.review = {
            ...snapshot().artifacts[0].review!,
            contentHash: original.contentHash,
            dimensions: dimensions.map((dimension) => ({
              ...dimension,
              score: 9,
              evidence: [issue.comparison.after],
            })),
            issues: [
              {
                ...issue,
                repair: "follow_up",
                followUp: "readthrough",
                dimensionKey: "rhythm",
                evidence: issue.comparison.after,
                message: "实际节奏待读演计时",
                location: "第 1 集",
              },
            ],
            summary: "修复后的骨架已审核",
          };
        }
        state.version++;
      }
      return route.fulfill({
        json: path.includes("/api/screenplays/writing-1")
          ? state
          : path.endsWith("/configs")
            ? { configs: [] }
            : [],
      });
    });

    await page.goto("/screenplay.html?advanced=1");
    await page.getByRole("button", { name: "2. 故事结构和人物" }).click();
    const report = page.getByRole("region", { name: "十维自检" });
    const actions = page.getByRole("group", { name: "骨架审核与修复" });
    const revise = actions.getByRole("button", { name: "按审核修复" });
    const review = actions.getByRole("button", {
      name: "重新审核",
      exact: true,
    });
    await expect(
      report.locator("details > summary").filter({ hasText: "/10" })
    ).toHaveCount(10);
    await expect(report.getByText("70 / 100")).toBeVisible();
    expect((await actions.boundingBox())!.y).toBeGreaterThan(
      (await report.boundingBox())!.y
    );
    await expect(revise).toBeDisabled();
    await expect(
      report.getByText("补足交接动作", { exact: true })
    ).toBeHidden();
    await report.locator("summary").filter({ hasText: "人物塑造" }).click();
    await expect(report.getByText("修改建议：增加签收")).toBeVisible();
    await report.getByRole("button", { name: "定位到原句" }).click();
    const editor = page.getByLabel("故事骨架编辑区");
    await expect(editor).toBeFocused();
    expect(
      await editor.evaluate((field: HTMLTextAreaElement) =>
        field.value.slice(field.selectionStart, field.selectionEnd)
      )
    ).toBe(before);
    await report.getByRole("checkbox", { name: /纳入本次修复/ }).check();
    await revise.click();
    const repairing = actions.getByRole("button", { name: "修复骨架中…" });
    await expect(repairing).toHaveAttribute("aria-busy", "true");
    await expect(review).toBeDisabled();
    await expect
      .poll(() =>
        requests.map(({ action, revisionIssueNumbers }) => [
          action,
          revisionIssueNumbers,
        ])
      )
      .toEqual([["revise", [1]]]);
    release();
    await expect(
      page.getByText("按审核修复 · 故事骨架 · 正在处理结果")
    ).toBeVisible();
    await page.reload();
    await expect(repairing).toBeDisabled();
    await expect(editor).toHaveValue(originalText);

    original.version++;
    original.revisionId = "repaired";
    original.contentHash = "hash-repaired";
    original.text = originalText.replace(before, issue.comparison.after);
    original.review = null;
    state.activeJob = active("review");
    state.version++;
    const autoReview = actions.getByRole("button", { name: "自动审核中…" });
    await expect(autoReview).toHaveAttribute("aria-busy", "true");
    await expect(editor).toHaveValue(original.text);
    await expect(report.getByText("70 / 100")).toHaveCount(0);
    await page.reload();
    await expect(autoReview).toBeDisabled();
    await expect(
      report.locator("summary").filter({ hasText: "待审核" })
    ).toHaveCount(10);

    state.jobs = [
      {
        ...active("review"),
        status: "FAILED_CONTENT",
        error: "自动审核暂时失败",
      },
    ];
    state.activeJob = null;
    state.status = "needs_review";
    state.version++;
    await expect(
      page.getByText("自动审核暂时失败 可审核当前版本。", { exact: true })
    ).toBeVisible({ timeout: 10_000 });
    await expect(editor).toHaveValue(original.text);
    await actions.getByRole("button", { name: "审核当前版本" }).click();
    await expect(report.getByText("90 / 100")).toBeVisible();
    await expect(report.getByText("实际节奏待读演计时")).toBeHidden();
    await report.locator("summary").filter({ hasText: "情节节奏" }).click();
    await expect(report.getByText("实际节奏待读演计时")).toBeVisible();
    await expect(
      page.getByRole("button", { name: /采用修订候选|复审修订候选/ })
    ).toHaveCount(0);
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth)
    ).toBe(viewport.width);
  });
}

for (const width of [375, 1280]) {
  test(`全剧终审在审阅与下载中定位需修分集，刷新后恢复终审状态（${width}）`, async ({
    page,
  }) => {
    await page.setViewportSize({ width, height: 850 });
    const state = partSnapshot();
    state.settings.specification = {
      medium: "short_drama",
      episodeCount: 12,
      targetEpisodeSeconds: 90,
    };
    state.units = state.units.slice(0, 12);
    state.requirementsBaseline = requirementsBaseline(state);
    const plan = state.artifacts.find((artifact) => artifact.kind === "plan")!;
    const script = state.artifacts.find(
      (artifact) => artifact.kind === "script" && artifact.unitKey === "e2"
    )!;
    const episodeReview = script.review;
    script.review = null;
    let submitted = 0;
    await page.route("**/api/**", async (route) => {
      const path = new URL(route.request().url()).pathname;
      if (path.endsWith("/jobs")) {
        expect(route.request().postDataJSON()).toMatchObject({
          action: "final_review",
          artifactKind: "plan",
          unitKey: "global",
        });
        submitted++;
        state.activeJob = {
          id: "final-job",
          action: "final_review",
          artifactKind: "plan",
          unitKey: "global",
          status: "PROCESSING",
          error: null,
          createdAt: state.updatedAt,
          updatedAt: state.updatedAt,
        };
        state.status = "running";
      }
      return route.fulfill({
        json: path.includes("/screenplays/")
          ? state
          : path.endsWith("/configs")
            ? { configs: [] }
            : [],
      });
    });
    await page.goto("/screenplay.html?advanced=1");
    const handoff = page.getByRole("button", { name: "5. 检查和下载" });
    const final = page.getByRole("region", { name: "全剧终审", exact: true });
    const start = final.getByRole("button", { name: "检查整部剧" });
    await handoff.click();
    await expect(start).toBeDisabled();
    await expect(
      final.getByText("每一集都通过审核后，可以审核全剧。")
    ).toBeVisible();
    script.review = episodeReview;
    await page.reload();
    await expect(start).toBeEnabled();
    await start.click();
    await expect(
      final.getByRole("button", { name: "全剧终审中…" })
    ).toBeDisabled();
    await page.reload();
    await expect(handoff).toHaveAttribute("aria-current", "step");
    await expect(
      final.getByRole("button", { name: "全剧终审中…" })
    ).toBeDisabled();
    state.activeJob = null;
    state.status = "needs_review";
    state.finalReview = {
      ...plan.review!,
      status: "needs_review",
      summary: "第 2 集钥匙的交接需要补足。",
      issues: [
        {
          severity: "critical",
          location: "第 2 集",
          message: "钥匙的持有人前后不一致",
          evidence: "她通过选择拿回钥匙。",
          proposedChange: "补交接动作",
        },
      ],
    };
    await final.getByRole("button", { name: "前往第 2 集" }).click();
    await expect(page.getByLabel("当前写作的集")).toHaveValue("e2");
    await expect(
      page.getByRole("button", { name: "4. 分集写作" })
    ).toHaveAttribute("aria-current", "step");
    await page.reload();
    await expect(page.getByLabel("当前写作的集")).toHaveValue("e2");
    await page.getByRole("button", { name: "3. 分集安排" }).click();
    await expect(page.getByText("当前版本审核通过。")).toBeVisible();
    await expect(page.getByText("第 2 集钥匙的交接需要补足。")).toHaveCount(0);
    expect(submitted).toBe(1);
  });
}

for (const viewport of [
  { width: 1366, height: 900 },
  { width: 390, height: 844 },
]) {
  test(`工作台阶段深链接在 ${viewport.width}px 恢复`, async ({ page }) => {
    await page.setViewportSize(viewport);
    const state = snapshot();
    state.units = [1, 2].map((order) => ({
      id: `u-${order}`,
      key: `ep-${order}`,
      order,
      title: `第 ${order} 集测试故事`,
      unitType: "episode",
      parentKey: null,
      summary: "开店",
    }));
    await page.route("**/api/**", (route) =>
      route.fulfill({
        json: route.request().url().endsWith("/writing-1") ? state : [],
      })
    );
    await page.goto("/screenplay.html?advanced=1&stage=script&unit=ep-2");
    await expect(
      page.getByRole("button", { name: "4. 分集写作" })
    ).toHaveAttribute("aria-current", "step");
    await expect(page.getByLabel("当前写作的集")).toHaveValue("ep-2");
    await page.getByRole("button", { name: "2. 故事结构和人物" }).click();
    await expect
      .poll(() => new URL(page.url()).searchParams.get("stage"))
      .toBe("skeleton");
    await page.reload();
    await expect(
      page.getByRole("button", { name: "2. 故事结构和人物" })
    ).toHaveAttribute("aria-current", "step");
    expect(
      await page.locator("body").evaluate((body) => body.scrollWidth)
    ).toBeLessThanOrEqual(viewport.width);
  });
}

test("按名称搜索作品并找到独立新建入口", async ({ page }) => {
  const first = snapshot();
  const second = { ...first, id: "writing-2", title: "找回旧围巾" };
  await page.route("**/api/**", (route) =>
    route.fulfill({ json: [first, second] })
  );
  await page.goto("/screenplay.html?mode=list");
  await expect(page.getByRole("link", { name: "新建剧本" })).toHaveAttribute(
    "href",
    "/screenplays/new"
  );
  await page.getByRole("searchbox", { name: "搜索作品" }).fill("围巾");
  await expect(page.getByRole("link", { name: /找回旧围巾/ })).toBeVisible();
  await expect(page.getByRole("link", { name: /被赶出门那天/ })).toHaveCount(0);
});

for (const width of [375, 1280]) {
  test(`各模块使用个人 Skill 库并保留已保存版本（${width}px）`, async ({
    page,
  }) => {
    await page.setViewportSize({ width, height: 900 });
    let state = snapshot();
    const first = {
      id: "0dae2cdd-cdfa-498c-a614-e5b0e1972883",
      name: "人物动作规则",
      content: "用可见动作交代人物选择。",
      version: 1,
    };
    let entries: (typeof first)[] = [];
    let saveAttempts = 0;
    let finish!: () => void;
    const wait = new Promise<void>((resolve) => {
      finish = resolve;
    });
    await page.route("**/api/**", async (route) => {
      const request = route.request();
      const path = new URL(request.url()).pathname;
      if (path === "/api/writing-skills/personal") {
        if (request.method() === "POST") {
          if (++saveAttempts === 1) {
            await wait;
            return route.fulfill({
              status: 503,
              json: { error: "暂时无法保存，请重试" },
            });
          }
          entries = [first];
          return route.fulfill({ json: first });
        }
        if (request.method() === "PATCH") {
          entries = [{ ...first, ...request.postDataJSON(), version: 2 }];
          return route.fulfill({ json: entries[0] });
        }
        if (request.method() === "DELETE") {
          entries = [];
          return route.fulfill({ json: { id: first.id } });
        }
        return route.fulfill({ json: entries });
      }
      if (path === "/api/screenplays/writing-1") {
        if (request.method() === "PATCH") {
          state = {
            ...state,
            settings: request.postDataJSON().settings,
            version: state.version + 1,
          };
        }
        return route.fulfill({ json: state });
      }
      return route.fulfill({
        json: path.endsWith("/configs") ? { configs: [] } : [],
      });
    });
    await page.goto("/screenplay.html?advanced=1");
    await page.locator("#writing-production-settings summary").click();
    const manage = page.getByRole("button", { name: "管理我的 Skill" });
    await manage.click();
    const dialog = page.getByRole("dialog");
    await dialog.getByLabel("Skill 名称").fill(first.name);
    await dialog.getByLabel("Skill 正文").fill(first.content);
    const save = dialog.getByRole("button", {
      name: "保存 Skill",
      exact: true,
    });
    await save.click();
    try {
      await expect(
        dialog.getByRole("button", { name: "保存 Skill 中…" })
      ).toBeDisabled();
    } finally {
      finish();
    }
    await expect(dialog.getByRole("alert")).toContainText("暂时无法保存");
    await expect(dialog.getByLabel("Skill 正文")).toHaveValue(first.content);
    await save.click();
    await expect(dialog.getByText(/已保存.*第 1 版/)).toBeVisible();
    await page.keyboard.press("Escape");
    await page.getByRole("checkbox", { name: first.name }).check();
    await page
      .getByRole("button", { name: "保存生产设置", exact: true })
      .click();
    await expect
      .poll(
        () => state.settings.moduleSkills?.story?.personalSkills?.[0].version
      )
      .toBe(1);

    for (const [stage, title, label] of [
      ["2. 故事结构和人物", "骨架审核模型与 Skill", "保存骨架审核设置"],
      ["3. 分集安排", "规划模型与 Skill", "保存规划设置"],
      ["4. 分集写作", "分集写作 Skill", "保存分集写作 Skill"],
      ["5. 检查和下载", "全剧终审 Skill", "保存全剧终审 Skill"],
    ]) {
      await page.getByRole("button", { name: stage, exact: true }).click();
      await page.getByText(title, { exact: true }).click();
      await expect(
        page.getByRole("group", { name: "内置 Skill" })
      ).toBeVisible();
      const option = page.getByRole("checkbox", { name: first.name });
      await expect(option).not.toBeChecked();
      await option.check();
      const saveStage = page.getByRole("button", { name: label, exact: true });
      await saveStage.click();
      await expect(saveStage).toBeDisabled();
    }
    await page.reload();
    await page.getByText("全剧终审 Skill", { exact: true }).click();
    await expect(
      page.getByRole("checkbox", { name: first.name })
    ).toBeChecked();
    await manage.click();
    await dialog.getByRole("button", { name: `编辑 ${first.name}` }).click();
    await dialog.getByLabel("Skill 正文").fill("交代行动的实际代价。");
    await save.click();
    await expect(dialog.getByText(/已保存.*第 2 版/)).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(
      page.getByText(`${first.name} · 第 1 版`, { exact: true })
    ).toBeVisible();
    await expect(
      page.getByRole("button", { name: "使用第 2 版" })
    ).toBeVisible();
    await manage.click();
    await dialog.getByRole("button", { name: `删除 ${first.name}` }).click();
    await dialog.getByRole("button", { name: "确认删除" }).click();
    await expect(dialog.getByText(/已从个人库删除/)).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(page.getByText(/第 1 版 · 已从个人库删除/)).toBeVisible();
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth)
    ).toBeLessThanOrEqual(width);
  });
}

for (const width of [375, 1280]) {
  test(`新建剧本搜索恢复、失败重试并采用建议（${width}px）`, async ({
    page,
  }) => {
    await page.setViewportSize({ width, height: 900 });
    const requirements = "我想写一部母亲重开老店的家庭短剧。";
    let submitted = 0;
    let status = "processing";
    let created:
      | { title: string; settings: { requirements: string } }
      | undefined;
    const report = {
      keywords: "家庭伦理 老店传承",
      platforms: [
        {
          platform: "douyin",
          status: "found",
          sources: [
            {
              id: "douyin-1",
              title: "家庭短剧案例",
              url: "https://www.douyin.com/video/123",
              snippet: "",
            },
          ],
        },
        { platform: "wechat_channels", status: "empty", sources: [] },
      ],
      directions: [
        {
          title: "母亲的账本",
          premise: "女主必须在一周内重开老店。",
          opening: "供货商当场收走订单。",
          progression: "女主争取预售订单，兑现首日营业。",
          rationale: "用具体的经营目标推进家庭冲突。",
          sourceIds: ["douyin-1"],
        },
      ],
    };
    await page.route("**/api/**", async (route) => {
      const request = route.request();
      const path = new URL(request.url()).pathname;
      if (path === "/api/screenplays/research") {
        if (request.method() === "POST") {
          submitted++;
          expect(request.postDataJSON()).toMatchObject({
            keywords: "",
            requirements,
            platforms: ["wechat_channels", "xiaohongshu", "douyin", "kuaishou"],
          });
          status = submitted === 1 ? "processing" : "completed";
        }
        return route.fulfill({
          json: { status, report, error: "选题建议生成失败，请重新搜索" },
        });
      }
      if (path === "/api/screenplays" && request.method() === "POST") {
        created = request.postDataJSON();
        return route.fulfill({ json: snapshot() });
      }
      if (path === "/api/writing-skills")
        return route.fulfill({ json: DEFAULT_WRITING_SKILL_OPTIONS });
      if (path === "/api/ai-models/configs")
        return route.fulfill({ json: { configs: [] } });
      return route.fulfill({ json: [] });
    });

    await mockStoryCard(page);
    await page.goto("/screenplay.html?mode=new");
    const find = page.getByRole("button", { name: "帮我找选题" });
    await find.click();
    const search = page.getByRole("button", {
      name: "搜索平台并推荐选题",
      exact: true,
    });
    const pending = page.getByRole("button", {
      name: "正在搜索平台并生成选题建议…",
    });
    const story = page.getByLabel("你的故事");
    await expect(search).toBeDisabled();
    await story.fill(requirements);
    await search.click();
    await expect(pending).toBeDisabled();
    await page.reload();
    await find.click();
    await expect(pending).toBeDisabled();
    expect(submitted).toBe(1);
    status = "failed";
    await expect(page.getByRole("alert")).toHaveText(
      "选题建议生成失败，请重新搜索"
    );
    await expect(story).toHaveValue(requirements);
    await search.click();
    await expect(
      page.getByRole("link", { name: "抖音 · 家庭短剧案例" })
    ).toBeVisible();
    await page.getByText("查看各平台公开搜索结果").click();
    await expect(page.getByText("微信视频号 · 未找到公开结果")).toBeVisible();
    await page.getByRole("button", { name: "采用此方向" }).click();
    await expect(story).toHaveValue(
      /我想写一部母亲重开老店的家庭短剧。[\s\S]+供货商当场收走订单。/
    );
    await page.reload();
    await expect(story).toHaveValue(/供货商当场收走订单。/);
    await openMore(page, "题材标签和限制");
    await page.getByText("标签库与模板", { exact: true }).click();
    await page.getByRole("button", { name: "展开标签库" }).click();
    await page
      .getByRole("button", { name: "家庭伦理冲突", exact: true })
      .click();
    await startFromStory(page);
    await expect.poll(() => created?.title).toBe("拿回老店");
    expect(created?.settings.requirements).toContain("女主争取预售订单");
  });
}

for (const width of [375, 1280]) {
  test(`养老反击模板选择、编辑、复制和导入导出（${width}px）`, async ({
    page,
  }) => {
    await page.setViewportSize({ width, height: 900 });
    type SavedTemplate = {
      id: string;
      name: string;
      tags: string[];
      primaryConflictTag?: string;
      updatedAt: string;
    };
    const templates: SavedTemplate[] = [];
    let persisted: WritingSnapshot["settings"] | undefined;
    await page.route("**/api/**", async (route) => {
      const request = route.request();
      const path = new URL(request.url()).pathname;
      if (path === "/api/writing-tag-templates") {
        if (request.method() === "POST") {
          const entry = {
            ...request.postDataJSON(),
            id: `template-${templates.length + 1}`,
            updatedAt: new Date().toISOString(),
          };
          templates.push(entry);
          return route.fulfill({ json: entry });
        }
        return route.fulfill({ json: templates });
      }
      if (
        path.startsWith("/api/writing-tag-templates/") &&
        request.method() === "PATCH"
      ) {
        const found = templates.findIndex((item) =>
          path.endsWith(`/${item.id}`)
        );
        const payload = request.postDataJSON();
        expect(payload.expectedUpdatedAt).toBe(templates[found].updatedAt);
        templates[found] = { ...templates[found], ...payload.template };
        return route.fulfill({ json: templates[found] });
      }
      if (path === "/api/screenplays" && request.method() === "POST") {
        persisted = request.postDataJSON().settings;
        return route.fulfill({ json: { ...snapshot(), settings: persisted } });
      }
      return route.fulfill({
        json: path.endsWith("/configs") ? { configs: [] } : [],
      });
    });
    await mockStoryCard(page);
    await page.goto("/screenplay.html?mode=new");
    await page
      .getByLabel("你的故事")
      .fill("写一个晚年母亲重新掌握生活的故事。");
    await openMore(page, "题材标签和限制");
    await page.getByText("标签库与模板", { exact: true }).click();
    await page.getByRole("button", { name: "标签模板", exact: true }).click();
    await page
      .getByLabel("选择标签模板")
      .selectOption({ label: "中老年家庭伦理·养老反击" });
    await page.getByText("查看模板标签与策略", { exact: true }).click();
    await expect(
      page.getByText(/通过合法方式拿回财产与生活主动权/)
    ).toBeVisible();
    await page.getByRole("button", { name: "套用模板" }).click();
    await expect(page.getByLabel("主冲突", { exact: true })).toHaveValue(
      "conflict:family:养老照护责任"
    );
    await expect(page.getByLabel("创作方向")).toHaveValue("live_drama");
    await expect(page.getByText(/情绪 23 项/)).toBeVisible();
    await page.getByText("查看已选标签路径", { exact: true }).click();
    await expect(
      page.getByText("现实生活 / 家庭伦理 / 家庭照护日常", { exact: true })
    ).toBeVisible();
    await page.getByRole("button", { name: "展开标签库" }).click();
    await page.getByLabel("搜索标签").fill("证据反转");
    await expect(
      page.getByRole("button", { name: /证据反转.*悬念与反转/ })
    ).toBeVisible();
    const download = page.waitForEvent("download");
    await page.getByRole("button", { name: "导出模板", exact: true }).click();
    expect((await download).suggestedFilename()).toBe(
      "中老年家庭伦理·养老反击.json"
    );
    await page.getByRole("button", { name: "复制模板", exact: true }).click();
    await page
      .getByRole("button", { name: "保存模板副本", exact: true })
      .click();
    await expect(
      page.getByText("标签模板副本已保存", { exact: true })
    ).toBeVisible();
    await page.getByRole("button", { name: "编辑模板", exact: true }).click();
    await page.getByLabel("模板名称").fill("养老反击改名");
    await page
      .getByRole("button", { name: "保存模板修改", exact: true })
      .click();
    await expect(
      page.getByText("标签模板已更新", { exact: true })
    ).toBeVisible();
    await page.getByLabel("选择模板 JSON 文件").setInputFiles({
      name: "template.json",
      mimeType: "application/json",
      buffer: Buffer.from(
        JSON.stringify({
          version: 1,
          name: "导入的养老反击",
          tags: templates[0].tags,
          primaryConflictTag: templates[0].primaryConflictTag,
        })
      ),
    });
    await expect(
      page.getByText("标签模板已导入", { exact: true })
    ).toBeVisible();
    await page.reload();
    await openMore(page, "题材标签和限制");
    await page.getByText("标签库与模板", { exact: true }).click();
    await expect(page.getByLabel("主冲突", { exact: true })).toHaveValue(
      "conflict:family:养老照护责任"
    );
    await startFromStory(page);
    await expect
      .poll(() => persisted?.primaryConflictTag)
      .toBe("conflict:family:养老照护责任");
    expect(persisted?.tagStoryPositioning).toContain("合法方式");
    expect(persisted?.tags).toHaveLength(30);
  });
}

for (const width of [375, 1280]) {
  test(`确认骨架并按分集查看事实来源（${width}px）`, async ({ page }) => {
    await page.setViewportSize({ width, height: 900 });
    const state = snapshot();
    const skeleton = state.artifacts[0];
    state.units = ["收钥匙", "回老店"].map((title, index) => ({
      id: `unit-${index + 1}`,
      key: `ep-${index + 1}`,
      order: index + 1,
      unitType: "episode",
      title,
      parentKey: null,
      summary: title,
    }));
    state.factLedger = [
      {
        id: "fact-character",
        kind: "character",
        unitKey: "global",
        path: "characters.owner",
        value: "林秀兰是老店掌柜",
        status: "confirmed",
        source: {
          kind: "user_setting",
          artifactKind: "idea",
          revisionId: "req-current",
          contentHash: "req-hash",
        },
      },
      {
        id: "fact-key",
        kind: "prop",
        unitKey: "ep-1",
        path: "events.key",
        value: "钥匙交给前台暂存",
        status: "confirmed",
        source: {
          kind: "confirmed_stage",
          artifactKind: "plan",
          revisionId: "plan-current",
          contentHash: "plan-hash",
        },
      },
      {
        id: "fact-cash",
        kind: "finance",
        unitKey: "ep-2",
        path: "events.deposit",
        value: "周敏提供押金",
        status: "proposed",
        source: {
          kind: "ai_inference",
          artifactKind: "script",
          revisionId: "script-2-current",
          contentHash: "script-2-hash",
        },
      },
    ];

    let confirmation: unknown;
    let releaseConfirmation!: () => void;
    const confirmationResponse = new Promise<void>((resolve) => {
      releaseConfirmation = resolve;
    });
    await page.route("**/api/**", async (route) => {
      const request = route.request();
      const path = new URL(request.url()).pathname;
      if (
        path.endsWith("/writing-1/artifacts") &&
        request.method() === "PATCH"
      ) {
        confirmation = request.postDataJSON();
        await confirmationResponse;
        Object.assign(skeleton, { confirmed: true, locked: true });
        state.version += 1;
        await route.fulfill({ json: state });
        return;
      }
      await route.fulfill({ json: path.endsWith("/writing-1") ? state : [] });
    });

    await page.goto("/screenplay.html?stage=skeleton&unit=ep-2");
    await page.getByRole("button", { name: "确认并锁定故事骨架" }).click();
    try {
      await expect(
        page.getByRole("button", { name: "确认故事骨架中…" })
      ).toBeDisabled();
      await expect
        .poll(() => confirmation)
        .toEqual({
          artifactId: skeleton.id,
          expectedVersion: 1,
          confirmed: true,
          locked: true,
        });
    } finally {
      releaseConfirmation();
    }
    await expect(
      page.getByRole("button", { name: "撤回人工确认" })
    ).toBeVisible();
    await expect(
      page.getByRole("button", { name: "解锁此对象" })
    ).toBeVisible();
    await page.reload();
    await expect(
      page.getByRole("button", { name: "撤回人工确认" })
    ).toBeVisible();

    await page.getByRole("button", { name: "3. 分集安排" }).click();
    const ledger = page.getByRole("region", { name: "人物和设定" });
    await ledger.getByRole("button", { name: "查看人物和设定" }).click();
    await expect(ledger.getByText("已核对的稿子").first()).toBeVisible();

    await page.getByRole("button", { name: "4. 分集写作" }).click();
    const ledgerToggle = ledger.getByRole("button", {
      name: "查看人物和设定",
    });
    await ledgerToggle.click();
    await expect(page.getByLabel("当前写作的集")).toHaveValue("ep-2");
    await expect(ledger.getByText("钥匙交给前台暂存")).toHaveCount(0);
    await expect(ledger.getByText("人物 · 已确认 · 全剧")).toBeVisible();
    await expect(ledger.getByText("你写的").first()).toBeVisible();
    await expect(ledger.getByText("资金 · 待确认 · 回老店")).toBeVisible();
    await expect(ledger.getByText("导演推断").first()).toBeVisible();
    await ledger.getByLabel("类别").selectOption("finance");
    await expect(ledger.getByText("林秀兰是老店掌柜")).toHaveCount(0);
    await expect(ledger.getByText("周敏提供押金")).toBeVisible();
    await page.getByLabel("当前写作的集").selectOption("ep-1");
    await ledgerToggle.click();
    await expect(ledger.getByText("周敏提供押金")).toHaveCount(0);
    await expect(ledger.getByText("钥匙交给前台暂存")).toBeVisible();
    await ledger.getByLabel("类别").selectOption("finance");
    await expect(ledger.getByText("当前范围没有这类内容。")).toBeVisible();
  });
}

for (const width of [375, 1280]) {
  test(`新版十维状态和跨集证据可展开（${width}px）`, async ({ page }) => {
    await page.setViewportSize({ width, height: 900 });
    const state = snapshot();
    const artifact = state.artifacts[0];
    const quote = "林秀兰通过选择拿回老店";
    const evidence = { revisionId: artifact.revisionId, episode: 1, quote };
    artifact.review = {
      ...artifact.review!,
      status: "needs_review",
      dimensions: [
        {
          key: "causality",
          label: "剧情因果",
          status: "FIX_REQUIRED",
          score: 6,
          weight: 2,
          reason: "缺少归还的经过",
          evidence: [quote],
        },
        {
          key: "facts",
          label: "设定与事实风险",
          status: "VERIFY_REQUIRED",
          score: null,
          reason: "核对制作材料",
          evidence: [],
        },
        {
          key: "finance",
          label: "现金流与经营逻辑",
          status: "NOT_APPLICABLE",
          score: null,
          reason: "当前故事没有影响剧情的资金线。",
          evidence: [],
        },
      ],
      issues: [
        {
          id: "QC-test",
          dimensionKey: "causality",
          status: "FIX_REQUIRED",
          priority: "P1",
          severity: "warning",
          repair: "automatic",
          location: "第1–2集",
          episodes: [1, 2],
          acceptance: "交还后再开门",
          crossEpisode: true,
          message: "归还动作缺失",
          evidence: quote,
          citations: [evidence],
          proposedChange: "写出交接",
          comparison: { before: quote, after: "林秀兰签下交接单" },
        },
      ],
      quality: {
        protocol: 2,
        version: 1,
        revisionId: artifact.revisionId,
        coveredEpisodes: [1, 2],
        chains: [
          {
            subject: "门钥匙",
            kind: "prop",
            steps: [{ phase: "首次建立", summary: "取回老店", evidence }],
          },
        ],
        counts: { P0: 0, P1: 1, P2: 0, P3: 0 },
        keyIssueIds: ["QC-test"],
        repairOrder: ["QC-test"],
        nextStage: "repair_required",
      },
    };
    await page.route("**/api/**", async (route) => {
      const path = new URL(route.request().url()).pathname;
      await route.fulfill({
        json: path.includes("/api/screenplays/writing-1")
          ? state
          : path.endsWith("/configs")
            ? { configs: [] }
            : [],
      });
    });
    await page.goto("/screenplay.html?stage=skeleton");
    const report = page.getByRole("region", { name: "十维自检" });
    await expect(report.getByText("修复后再进入下一阶段")).toBeVisible();
    await expect(report.getByText("P1 1 项")).toBeVisible();
    await expect(report.getByText("已评加权评分 12 / 20")).toBeVisible();
    await expect(report.getByText("1 项需核实")).toBeVisible();
    await expect(report.getByText("1 项不适用")).toBeVisible();
    await report.locator("summary").filter({ hasText: "剧情因果" }).click();
    await expect(report.getByText("验收标准 · 交还后再开门")).toBeVisible();
    await report.getByRole("button", { name: "定位到原句" }).click();
    await report.getByText("跨集因果链（1 条）").click();
    await expect(report.getByText("门钥匙")).toBeVisible();
  });
}

for (const width of [375, 1280]) {
  test(`仅修复选中问题绑定当前审核并恢复任务状态（${width}px）`, async ({
    page,
  }) => {
    await page.setViewportSize({ width, height: 900 });
    const state = snapshot();
    const original = state.artifacts[0];
    const before = ["林秀兰通过选择拿回老店", "三个年轻人各自独立"];
    original.content.synopsis = original.text;
    const review = original.review!;
    review.id = "review-current";
    review.status = "needs_review";
    review.quality = {
      protocol: 2,
      revisionId: original.revisionId,
      version: 1,
      coveredEpisodes: [],
      chains: [],
      counts: { P0: 0, P1: 2, P2: 0, P3: 0 },
      keyIssueIds: [],
      repairOrder: [],
      nextStage: "repair_required",
    };
    review.dimensions = [
      {
        key: "character",
        label: "人物塑造",
        status: "FIX_REQUIRED",
        score: 6,
        reason: "需要核对行动和人物目标。",
        evidence: before,
      },
    ];
    review.issues = ["补足交接动作", "澄清人物目标"].map((message, index) => ({
      id: `QC-${index + 1}`,
      severity: "warning",
      status: "FIX_REQUIRED",
      repair: "automatic",
      dimensionKey: "character",
      location: "开场",
      message,
      proposedChange: message,
      evidence: before[index],
      citations: [{ revisionId: original.revisionId, quote: before[index] }],
      comparison: { before: before[index], after: message },
    }));
    let submitted: Record<string, unknown> | undefined;
    const repairSelection = { reviewId: review.id, issueIds: ["QC-2"] };
    let release!: () => void;
    const submitResponse = new Promise<void>((resolve) => {
      release = resolve;
    });
    await page.route("**/api/**", async (route) => {
      const path = new URL(route.request().url()).pathname;
      if (path.endsWith("/jobs")) {
        submitted = route.request().postDataJSON();
        await submitResponse;
        state.activeJob = {
          id: "selected-repair",
          status: "PROCESSING",
          action: "revise",
          artifactKind: "skeleton",
          unitKey: "global",
          plannedRepair: true,
          repairSelection,
          createdAt: state.updatedAt,
          updatedAt: state.updatedAt,
          error: null,
        };
        state.status = "running";
        state.version++;
      }
      await route.fulfill({
        json: path.startsWith("/api/screenplays/writing-1")
          ? state
          : path.endsWith("/configs")
            ? { configs: [] }
            : [],
      });
    });

    await page.goto("/screenplay.html?stage=skeleton");
    const report = page.getByRole("region", { name: "十维自检" });
    const selectedRepair = page.getByRole("button", {
      name: "仅修复选中问题",
    });
    await expect(selectedRepair).toBeDisabled();
    await report.locator("summary").filter({ hasText: "人物塑造" }).click();
    await report.getByRole("checkbox", { name: /澄清人物目标/ }).check();
    await expect(
      report.getByRole("checkbox", { name: /补足交接动作/ })
    ).not.toBeChecked();
    await selectedRepair.click();
    const processing = page.getByRole("button", { name: "正在修复选中问题…" });
    try {
      await expect(processing).toHaveAttribute("aria-busy", "true");
      await expect
        .poll(() => submitted)
        .toMatchObject({
          action: "revise",
          artifactKind: "skeleton",
          unitKey: "global",
          expectedVersion: 1,
          repairBaseReviewId: "review-current",
          repairSelection,
        });
      expect(submitted).not.toHaveProperty("revisionIssueNumbers");
    } finally {
      release();
    }
    await expect(
      page.getByText("按审核修复 · 故事骨架 · 正在处理结果")
    ).toBeVisible();
    await page.reload();
    await expect(processing).toBeDisabled();
    await expect(
      page.getByRole("button", { name: "查看修复方案" })
    ).toBeDisabled();
    state.activeJob = null;
    state.status = "needs_review";
    review.id = "review-replaced";
    state.version++;
    await expect(selectedRepair).toBeDisabled();
  });

  test(`十维修复方案、候选差异及评分退步（${width}px）`, async ({ page }) => {
    await page.setViewportSize({ width, height: 900 });
    const state = snapshot();
    const original = state.artifacts[0];
    const before = "林秀兰通过选择拿回老店";
    const after = "林秀兰交回借条并签下收据";
    const review = original.review!;
    review.id = "review-v1";
    review.status = "needs_review";
    review.quality = {
      protocol: 2,
      revisionId: original.revisionId,
      version: 1,
      coveredEpisodes: [1, 2],
      chains: [],
      counts: { P0: 0, P1: 1, P2: 0, P3: 0 },
      keyIssueIds: [],
      repairOrder: [],
      nextStage: "repair_required",
    };
    review.dimensions = [
      {
        key: "completeness",
        label: "故事完整性",
        status: "PASS",
        score: 9,
        reason: "结局兑现",
        evidence: [before],
      },
      {
        key: "character",
        label: "人物塑造",
        status: "FIX_REQUIRED",
        score: 8,
        reason: "缺少行动",
        evidence: [before],
      },
    ];
    review.issues = [
      {
        severity: "warning",
        status: "FIX_REQUIRED",
        repair: "automatic",
        dimensionKey: "character",
        location: "第1集",
        episodes: [1, 2],
        message: "补足交接动作",
        proposedChange: "增加签收",
        evidence: before,
        citations: [{ revisionId: original.revisionId, quote: before }],
        comparison: { before, after },
      },
    ];
    let submitted = 0;
    await page.route("**/api/**", async (route) => {
      const path = new URL(route.request().url()).pathname;
      if (path.endsWith("/jobs")) {
        const { repairBaseReviewId } = route.request().postDataJSON();
        expect(repairBaseReviewId).toBe("review-v1");
        submitted++;
        original.candidate = {
          revisionId: "candidate-1",
          text: original.text.replace(before, after),
          contentHash: "candidate-hash",
          content: original.content,
          skeletonRevision: {
            plannedRepair: true,
            stale: false,
            pending: [],
            changes: [
              {
                section: "synopsis",
                issue: 1,
                before,
                after,
                reason: "补足人物行动",
              },
            ],
            review: {
              ...review,
              id: "review-v2",
              status: "pass",
              contentHash: "candidate-hash",
              quality: {
                ...review.quality!,
                revisionId: "candidate-1",
                nextStage: "ready",
              },
              dimensions: review.dimensions.map((dimension) => ({
                ...dimension,
                status: "PASS",
                score: dimension.key === "completeness" ? 7 : 9,
              })),
            },
          },
        };
        state.version++;
      }
      await route.fulfill({
        json: path.includes("/api/screenplays/writing-1")
          ? state
          : path.endsWith("/configs")
            ? { configs: [] }
            : [],
      });
    });
    await page.goto("/screenplay.html?stage=skeleton");
    await page.getByRole("button", { name: "查看修复方案" }).click();
    const plan = page.getByRole("region", { name: "骨架修复方案" });
    await expect(plan.getByText("复核关联集 1、2")).toBeVisible();
    expect(submitted).toBe(0);
    await plan.getByRole("button", { name: "生成修复候选" }).click();
    const candidate = page.getByRole("region", { name: "骨架修复候选" });
    await expect(candidate.getByText("故事完整性 · 下降")).toBeVisible();
    await candidate.getByText("修改前后对比", { exact: true }).click();
    await expect(
      candidate.locator("details[open]").getByText(after, { exact: true })
    ).toBeVisible();
    await expect(
      candidate.getByRole("button", { name: "采用已复审候选" })
    ).toBeDisabled();
    await expect(page.getByLabel("故事骨架编辑区")).toHaveValue(original.text);
    await page.reload();
    await expect(candidate.getByText("故事完整性 · 下降")).toBeVisible();
    expect(submitted).toBe(1);
    // 上轮继承了必须修复的问题，仍不能采用。清除问题后，分数下降和漏评都不应拦路。
    const resolved = original.candidate!.skeletonRevision!.review!;
    resolved.issues = [];
    resolved.quality!.counts.P1 = 0;
    resolved.dimensions[1].score = null;
    state.version++;
    await page.reload();
    await expect(candidate.getByText("故事完整性 · 下降")).toBeVisible();
    await expect(
      candidate.getByText("这次没评", { exact: true })
    ).toBeVisible();
    await expect(
      candidate.getByRole("button", { name: "采用已复审候选" })
    ).toBeEnabled();
    await expect(page.getByLabel("故事骨架编辑区")).toHaveValue(original.text);
    expect(submitted).toBe(1);
  });
}

for (const width of [375, 1280]) {
  test(`从本地文件导入独立剧本，失败后可以重试（${width}px）`, async ({
    page,
  }) => {
    await page.setViewportSize({ width, height: 850 });
    const submitted: unknown[] = [];
    let completeRequest!: () => void;
    const waitForRelease = new Promise<void>((resolve) => {
      completeRequest = resolve;
    });
    await page.route("**/api/screenplays", (route) =>
      route.fulfill({ json: [] })
    );
    await page.route("**/api/screenplays/import", async (route) => {
      submitted.push(route.request().postDataJSON());
      if (submitted.length === 1) {
        await waitForRelease;
        return route.fulfill({ status: 500, json: { error: "保存失败" } });
      }
      return route.fulfill({ json: { id: "imported-script" } });
    });
    await page.goto("/screenplay.html?mode=list");
    const file = page.getByLabel("导入剧本文件");
    const body = "1-1 内 日 老店\n△她把门拉开。";
    await file.setInputFiles({
      name: "老店.txt",
      mimeType: "text/plain",
      buffer: Buffer.from(body),
    });
    await expect(page.getByText("正在导入剧本…")).toBeVisible();
    await expect(file).toBeDisabled();
    completeRequest();
    await expect(page.getByRole("alert")).toContainText("保存失败");
    await page.getByRole("button", { name: "重试导入剧本" }).click();
    await expect(page.locator("body")).toHaveAttribute(
      "data-navigation",
      "/screenplays/imported-script?stage=script"
    );
    expect(submitted).toHaveLength(2);
    expect(submitted[0]).toEqual(submitted[1]);
    expect(submitted[0]).toMatchObject({
      script: { title: "老店", units: [{ order: 1, text: body }] },
    });
    expect(submitted[0]).not.toHaveProperty("projectId");
  });
}

for (const width of [375, 1440]) {
  test(`手写全剧规划保留失败输入、锁定并恢复（${width}px）`, async ({
    page,
  }) => {
    await page.setViewportSize({ width, height: 875 });
    const state = snapshot();
    state.requirementsBaseline = requirementsBaseline(state);
    const text = "第1集 林秀兰把钥匙交给女儿。\n第2集 女儿重新开门。";
    let attempts = 0;
    await page.route("**/api/**", async (route) => {
      const path = new URL(route.request().url()).pathname;
      if (path.endsWith("/artifact-draft")) {
        attempts++;
        expect(route.request().postDataJSON()).toEqual({
          kind: "plan",
          unitKey: "global",
          expectedVersion: 1,
          text,
        });
        if (attempts === 1)
          return route.fulfill({
            status: 409,
            json: { error: "本轮保存冲突" },
          });
        state.artifacts.push({
          ...state.artifacts[0],
          kind: "plan",
          id: "plan",
          revisionId: "p1",
          text,
          content: { manualFirstDraft: true },
          projectionStatus: "stale",
          locked: true,
          review: null,
        });
        state.version++;
      }
      return route.fulfill({
        json: path.includes("/screenplays/")
          ? state
          : path.endsWith("/configs")
            ? { configs: [] }
            : [],
      });
    });
    await page.goto("/screenplay.html?stage=plan");
    await page.getByRole("button", { name: /3. 分集安排/ }).click();
    const field = page.getByLabel("全剧规划首稿");
    await field.fill(text);
    const save = page.getByRole("button", { name: "保存全剧规划首稿" });
    await save.click();
    await expect(page.getByText("本轮保存冲突")).toBeVisible();
    await expect(field).toHaveValue(text);
    await save.click();
    await expect(page.getByLabel("全剧规划编辑区")).toHaveValue(text);
    await page.reload();
    await expect(page.getByLabel("全剧规划编辑区")).toHaveValue(text);
    await expect(page.getByText(/本对象已人工锁定/)).toBeVisible();
    await expect(
      page.getByRole("button", { name: "重新解析原稿" })
    ).toBeVisible();
    expect(attempts).toBe(2);
  });
}

for (const width of [375, 1440]) {
  test(`生产清单核对素材并下载，受阻时保留正文（${width}px）`, async ({
    page,
  }) => {
    const state = snapshot();
    state.units = [
      {
        key: "e1",
        id: "1",
        title: "门口",
        order: 1,
        unitType: "episode",
        parentKey: null,
        summary: "",
      },
    ];
    const script = {
      ...state.artifacts[0],
      kind: "script" as const,
      unitKey: "e1",
      text: "第1集 门口\n1-1 内 日\n人物：林秀兰\n场景：店门\n道具：钥匙\n△林秀兰推开门。\n林秀兰（小声）：是我。",
    };
    state.artifacts = [script];
    await page.setViewportSize({ width, height: 850 });
    let requests = 0;
    let release!: () => void;
    const pending = new Promise<void>((resolve) => {
      release = resolve;
    });
    await page.route("**/api/**", async (route) => {
      const url = new URL(route.request().url());
      if (url.pathname.endsWith("/production")) {
        expect(url.searchParams.get("revisionId")).toBe(script.revisionId);
        if (++requests === 1) {
          await pending;
          return route.fulfill({
            status: 409,
            json: { error: "素材版本有更新" },
          });
        }
        return route.fulfill({
          json: {
            manifest: { source: script },
            references: [
              {
                sceneId: "1-1",
                entries: [
                  {
                    kind: "character",
                    name: "林秀兰",
                    assetId: "lib1",
                    variant: "四栏图",
                    mediaId: "media1",
                  },
                  { kind: "prop", name: "钥匙", issue: "缺素材" },
                ],
              },
            ],
          },
        });
      }
      return route.fulfill({
        json: url.pathname.includes("/screenplays/")
          ? state
          : url.pathname.endsWith("/configs")
            ? { configs: [] }
            : [],
      });
    });
    await page.goto("/screenplay.html?advanced=1");
    const panel = page.getByRole("region", { name: "本集生产清单" });
    await panel.getByRole("button", { name: "核对本集素材" }).click();
    await expect(
      panel.getByRole("button", { name: "正在核对本集素材…" })
    ).toBeDisabled();
    release();
    await expect(panel.getByRole("alert")).toContainText("素材版本有更新");
    await panel.getByRole("button", { name: "重试核对本集素材" }).click();
    await expect(panel.getByRole("status")).toContainText("1 项待处理");
    await panel.getByText(/1-1.*店门/).click();
    await expect(panel.getByRole("link", { name: /四栏图/ })).toHaveAttribute(
      "href",
      "/assets/characters?assetId=lib1"
    );
    await expect(panel.getByRole("link", { name: /缺素材/ })).toHaveAttribute(
      "href",
      /props\?q=/
    );
    await expect(panel.getByText(/是我。/)).toBeVisible();
    const [file] = await Promise.all([
      page.waitForEvent("download"),
      panel.getByRole("button", { name: "下载生产清单 JSON" }).click(),
    ]);
    expect(file.suggestedFilename()).toContain("生产清单");
    expect(
      await panel.evaluate((node) => node.scrollWidth <= node.clientWidth + 1)
    ).toBe(true);
    await page.getByLabel("剧本编辑区").fill("暂未保存");
    await expect(
      panel.getByRole("button", { name: "下载生产清单 JSON" })
    ).toBeDisabled();
    await expect(
      page.getByRole("button", { name: "打开本集分镜" })
    ).toBeDisabled();
  });
}

for (const width of [375, 1280]) {
  test(`完整剧本连续阅读全部正文、目录跳集与返回分集写作（${width}px）`, async ({
    page,
  }) => {
    await page.setViewportSize({ width, height: 850 });
    const state = snapshot();
    state.settings.specification = {
      medium: "short_drama",
      episodeCount: 10,
      targetEpisodeSeconds: 90,
    };
    state.units = Array.from({ length: 10 }, (_, i) => ({
      id: "u" + i,
      key: "episode-" + (i + 1),
      order: i + 1,
      title: "标题" + (i + 1),
      unitType: "episode",
      parentKey: null,
      summary: "",
    }));
    state.artifacts = state.units
      .map((unit) => ({
        ...state.artifacts[0],
        kind: "script" as const,
        id: unit.id,
        unitKey: unit.key,
        text: "已保存正文第" + unit.order + "集\n最后一句",
        review: null,
      }))
      .reverse();
    const writes: string[] = [];
    await page.route("**/api/**", (route) => {
      if (route.request().method() !== "GET")
        writes.push(route.request().url());
      return route.fulfill({
        json: route.request().url().endsWith("/writing-1") ? state : [],
      });
    });
    await page.goto(
      "/screenplay.html?advanced=1&stage=script&view=full#script-8"
    );
    const reader = page.getByRole("region", { name: "全剧正文" });
    await expect(reader.getByRole("article")).toHaveCount(10);
    await expect(
      reader.getByRole("heading", { name: /第 8 集/ })
    ).toBeInViewport();
    await reader.getByRole("link", { name: "返回目录" }).nth(7).click();
    const directory = page.getByRole("navigation", { name: "分集目录" });
    const rows = directory.getByRole("link");
    await expect(rows).toHaveCount(10);
    await expect(rows.nth(9)).toContainText("标题10");
    expect(
      new Set(
        await rows.evaluateAll((els) =>
          els.map((e) => e.getBoundingClientRect().top)
        )
      ).size
    ).toBe(10);
    await expect(reader.getByRole("article").first()).toContainText(
      "已保存正文第1集"
    );
    await expect(reader.getByRole("article").last()).toContainText(
      "已保存正文第10集"
    );
    await expect(reader.getByText("整部剧检查通过")).toHaveCount(0);
    await page
      .getByRole("navigation", { name: "分集目录" })
      .getByRole("link", { name: "第 10 集", exact: true })
      .click();
    await expect(
      reader.getByRole("heading", { name: /第 10 集/ })
    ).toBeInViewport();
    await expect(
      reader.getByRole("article").last().getByRole("link", { name: "改这集" })
    ).toHaveAttribute(
      "href",
      "/screenplays/writing-1?stage=script&unit=episode-10"
    );
    await expect(
      reader.getByRole("link", { name: "下载 Word 文档" })
    ).toHaveAttribute("href", "/api/screenplays/writing-1/export?format=docx");
    await expect(page.getByRole("textbox")).toHaveCount(0);
    expect(
      await page.evaluate(
        () => document.documentElement.scrollWidth <= innerWidth
      )
    ).toBe(true);
    await page.reload();
    await expect(reader.getByRole("article")).toHaveCount(10);
    await expect(
      reader.getByRole("heading", { name: /第 10 集/ })
    ).toBeInViewport();
    state.artifacts.pop();
    await page.reload();
    await expect(reader.getByText("本集正文尚未保存。")).toBeVisible();
    await expect(
      reader.getByRole("link", { name: "下载 Word 文档" })
    ).toHaveCount(0);
    expect(writes).toEqual([]);
  });
}

for (const width of [1440, 375]) {
  test(
    "剧本导演选择第三场、等待、逐处接受、查看退回差异和关闭 " + width,
    async ({ page }, info) => {
      await page.setViewportSize({ width, height: 940 });
      const state = snapshot();
      state.title = "钟表店的最后一晚";
      state.units = [
        {
          id: "e1",
          key: "episode-1",
          unitType: "episode",
          order: 1,
          title: "停摆的旧表",
          summary: "",
          parentKey: null,
        },
      ];
      const text =
        "场1-1 日内·钟表店\n△妹妹拉下卷帘门。\n妹妹：今天就到这儿吧。\n\n场1-2 夜外·街口\n△姐姐抱着纸盒，站在路灯下。\n\n场1-3 夜内·钟楼\n△姐姐把手里那只旧表递了过去。\n妹妹：你怎么来了？\n△姐姐回过头看了看门口。\n\n场1-4 夜外·长街\n△末班车驶离站台。";
      const script = (state.artifacts[0] = {
        ...state.artifacts[0],
        kind: "script",
        unitKey: "episode-1",
        text,
        locked: true,
        review: null,
      });
      let action = "new";
      const posts: Record<string, unknown>[] = [];
      const patches: Record<string, unknown>[] = [];
      await page.route("**/api/**", async (route) => {
        const req = route.request(),
          path = new URL(req.url()).pathname;
        if (path === "/api/creation-agent/conversation") {
          if (req.method() === "POST") {
            posts.push(req.postDataJSON());
            action = "waiting";
            return route.fulfill({ json: { id: "one" } });
          }
          if (req.method() === "PATCH") {
            const patch = req.postDataJSON();
            patches.push(patch);
            if (patch.action === "choose") {
              action = "applied";
              script.text = script.text.replace(
                "△姐姐把手里那只旧表递了过去。",
                "△姐姐递表。"
              );
              script.revisionId = "rev-2";
              state.version++;
            } else if (!patch.preview)
              return route.fulfill({
                json: {
                  preview: "next",
                  changes: [{ kind: "removed", text: "妹妹：别走。" }],
                },
              });
            else {
              action = "restored";
              script.text = text;
              state.version++;
            }
            return route.fulfill({ json: { saved: true } });
          }
          if (action === "off")
            return route.fulfill({ json: { disabled: true } });
          const receipt =
            action === "waiting"
              ? { editingScene: true, text: "正在处理改稿…" }
              : {
                  text:
                    action === "candidate"
                      ? "原稿已锁定。可以保留台词，只收紧前后两个动作。"
                      : action === "applied"
                        ? "已保存为新版本，只修改了选区。"
                        : "已退回修改前的正文，历史版本都在。",
                  sceneEdit: {
                    status: action,
                    jobId: "job",
                    selection: { workspaceId: state.id, scene: 3, episode: 1 },
                    changes: [
                      {
                        before: ["△姐姐把手里那只旧表递了过去。"],
                        after: ["△姐姐递表。"],
                      },
                      {
                        before: ["△姐姐回过头看了看门口。"],
                        after: ["△回头望门。"],
                      },
                    ],
                    impacts: ["第 4 场要核对旧表在谁手里。"],
                    accepted: action === "applied" ? [0] : undefined,
                  },
                };
          return route.fulfill({
            json: {
              thread: "t",
              conversation: {
                turns:
                  action === "new"
                    ? []
                    : [
                        {
                          message: "改短一点，保留妹妹的台词。",
                          id: "one",
                          status: "ready",
                          receipt,
                        },
                      ],
              },
            },
          });
        }
        return route.fulfill({
          json:
            path === "/api/screenplays/writing-1"
              ? state
              : path.endsWith("/configs")
                ? { configs: [] }
                : [],
        });
      });
      await page.goto("/screenplay.html?advanced=1&stage=script");
      const field = page.getByLabel("剧本编辑区");
      await expect(field).toHaveValue(text);
      await field.evaluate((e) => e.scrollIntoView({ block: "center" }));
      const mobile = width === 375;
      const panel = page.getByRole("complementary", { name: "剧本导演" });
      if (mobile)
        await page
          .getByRole("button", { name: "剧本导演", exact: true })
          .click();
      await panel.getByRole("button", { name: "第 3 场", exact: true }).click();
      await panel.getByLabel("导演消息").fill("改短一点，保留妹妹的台词。");
      await panel.getByRole("button", { name: "发给导演" }).click();
      await expect(
        panel.getByRole("button", { name: "正在处理改稿…" })
      ).toBeDisabled();
      expect(posts).toHaveLength(1);
      expect(posts[0].editor).toMatchObject({
        workspaceId: "writing-1",
        selection: {
          scene: 3,
          episode: 1,
          start: text.indexOf("△姐姐把手里"),
          end: text.indexOf("\n\n场1-4"),
          digest: expect.stringMatching(/^[0-9a-f]{64}$/),
        },
      });
      await page.reload();
      if (mobile)
        await page
          .getByRole("button", { name: "剧本导演", exact: true })
          .click();
      await expect(
        panel.getByRole("button", { name: "正在处理改稿…" })
      ).toBeDisabled();
      action = "candidate";
      await panel.getByRole("checkbox", { name: "接受第 2 处" }).uncheck();
      await field.evaluate((e) => e.scrollIntoView({ block: "center" }));
      await page.screenshot({
        path: process.env.SCREENSHOT_DIR
          ? process.env.SCREENSHOT_DIR +
            "/screenplay-director-" +
            (mobile ? "mobile" : "desktop") +
            ".png"
          : info.outputPath("scene.png"),
      });
      await panel
        .getByRole("button", { name: "采用选中 1 处，拒绝其余" })
        .click();
      await expect(field).toHaveValue(
        text.replace("△姐姐把手里那只旧表递了过去。", "△姐姐递表。")
      );
      expect(patches[0]).toMatchObject({ action: "choose", accept: [0] });
      await panel.getByRole("button", { name: "退回这次修改" }).click();
      await expect(
        panel.getByText("妹妹：别走。", { exact: false })
      ).toBeVisible();
      await panel.getByRole("button", { name: "确认退回整集" }).click();
      await expect(field).toHaveValue(text);
      expect(patches.at(-1)).toMatchObject({ preview: "next" });
      if (mobile) await panel.getByRole("button", { name: "收起导演" }).click();
      await field.fill(text.replace("旧表", "怀表"));
      if (mobile)
        await page
          .getByRole("button", { name: "剧本导演", exact: true })
          .click();
      await panel.getByRole("button", { name: "第 3 场", exact: true }).click();
      await expect(panel.getByText(/本场有修改，请先保存/)).toBeVisible();
      await panel.getByLabel("导演消息").fill("改短一点");
      await expect(
        panel.getByRole("button", { name: "发给导演" })
      ).toBeDisabled();
      await panel.getByRole("button", { name: "第 4 场", exact: true }).click();
      await expect(
        panel.getByRole("button", { name: "发给导演" })
      ).toBeEnabled();
      action = "off";
      await page.reload();
      if (mobile)
        await page.getByRole("button", { name: "导演已关闭" }).click();
      await expect(panel.getByText(/创作 Agent 已关闭/)).toBeVisible();
      await expect(field).toBeEditable();
      expect(posts.length).toBe(1);
    }
  );
}

/** 一集短剧，正文已经写好。 */
function singleEpisode() {
  const state = snapshot();
  state.settings.specification = {
    medium: "short_drama",
    episodeCount: 1,
    targetEpisodeSeconds: 120,
  };
  state.requirementsBaseline = requirementsBaseline(state);
  state.units = [
    {
      id: "u1",
      key: "episode-1",
      order: 1,
      title: "拿回钥匙",
      unitType: "episode",
      parentKey: null,
      summary: "她拿回老店钥匙",
    },
  ];
  const script: WritingArtifactSnapshot = {
    ...state.artifacts[0],
    id: "script-1",
    kind: "script",
    unitKey: "episode-1",
    revisionId: "script-rev-1",
    text: "场1-1 日内·老店\n△林秀兰接过钥匙。\n林秀兰：我等这天可太久了。",
    review: null,
  };
  state.artifacts.push(script);
  return { state, script };
}

for (const width of [375, 1280]) {
  test(`三步写作：看正文、自动保存、定稿、下载、做分镜（${width}px）`, async ({
    page,
  }) => {
    await page.setViewportSize({ width, height: 844 });
    const { state, script } = singleEpisode();
    const submitted: Record<string, unknown>[] = [];
    const saves: Record<string, unknown>[] = [];
    await page.route("**/api/**", async (route) => {
      const request = route.request();
      const path = new URL(request.url()).pathname;
      if (path === "/api/timed-storyboard") {
        submitted.push(request.postDataJSON());
        return route.fulfill({
          status: 409,
          json: { error: "正文已更新，请重新读取作品。" },
        });
      }
      if (path.endsWith("/artifacts")) {
        const body = request.postDataJSON();
        saves.push(body);
        if (body.text) script.text = body.text;
        if (body.confirmed !== undefined) script.confirmed = body.confirmed;
        state.version++;
      }
      await route.fulfill({
        json: path.startsWith("/api/screenplays/writing-1")
          ? state
          : path === "/api/creation-agent/conversation"
            ? { disabled: true }
            : path.endsWith("/configs")
              ? { configs: [] }
              : [],
      });
    });
    await page.goto("/screenplay.html");
    const nav = page.getByRole("navigation", { name: "写作阶段" });
    await expect(nav.getByRole("button")).toHaveText([
      "1. 故事",
      "2. 剧本",
      "3. 定稿",
      "更多",
    ]);
    const text = page.getByLabel("剧本编辑区");
    await expect(text).toHaveValue(script.text);
    const progress = page.getByRole("region", { name: "写作进度" });
    await expect(progress).toContainText("剧本写好了");
    const main = progress.getByRole("button", { name: "去定稿" });
    await expect(main).toBeInViewport();

    await text.fill(script.text + "别弄丢了。");
    await text.blur();
    await expect.poll(() => saves.length).toBe(1);
    expect(saves[0]).toMatchObject({ locked: true });
    await expect(text).toHaveValue(/别弄丢了。$/);

    await main.click();
    await expect(page.getByRole("button", { name: "检查剧本" })).toBeVisible();
    const board = page.getByRole("button", { name: "用剧本做分镜" });
    await expect(board).toBeDisabled();
    await expect(page.getByText(/现在还不能做分镜/)).toBeVisible();
    await page.locator("summary", { hasText: "下载" }).click();
    const file = page.getByRole("link", { name: "下载文件" });
    await expect(file).toHaveAttribute(
      "href",
      "/api/screenplays/writing-1/export?format=docx&unitKey=episode-1"
    );
    await page.getByLabel("下载什么").selectOption("skeleton");
    await expect(file).toHaveAttribute(
      "href",
      "/api/screenplays/writing-1/export?format=txt&kind=skeleton"
    );

    script.confirmed = true;
    state.version++;
    await page.reload();
    await nav.getByRole("button", { name: "3. 定稿" }).click();
    await expect(page.getByText("剧本已定稿")).toBeVisible();
    await board.click();
    await expect(page.getByRole("alert")).toContainText("正文已更新");
    expect(submitted).toEqual([
      {
        action: "prepare-screenplay",
        expectedVersion: state.version,
        workspaceId: state.id,
        unitKey: "episode-1",
        revisionId: "script-rev-1",
      },
    ]);

    await nav.getByRole("button", { name: "更多" }).click();
    await expect(
      page.getByRole("button", { name: "历史", exact: true })
    ).toBeVisible();
    await page.getByRole("button", { name: "2. 故事结构和人物" }).click();
    await expect(page.getByLabel("故事骨架编辑区")).toHaveValue(
      state.artifacts[0].text
    );
    await page.getByRole("button", { name: "返回三步写作" }).click();
    await expect(nav.getByRole("button")).toHaveCount(4);
    expect(
      await page.evaluate(
        () => document.documentElement.scrollWidth <= innerWidth
      )
    ).toBe(true);
  });

  test(`三步写作：额度用完能再加，写作中只有一个暂停（${width}px）`, async ({
    page,
  }) => {
    await page.setViewportSize({ width, height: 844 });
    const { state } = singleEpisode();
    state.artifacts.pop();
    state.status = "idle";
    state.budgetUsed = state.budgetLimit;
    const posts: Record<string, unknown>[] = [];
    await page.route("**/api/**", async (route) => {
      const path = new URL(route.request().url()).pathname;
      if (path === "/api/screenplays/writing-1/start") {
        posts.push(route.request().postDataJSON());
        state.status = "running";
        state.runMode = "auto";
        state.activeJob = {
          id: "job1",
          action: "plan",
          artifactKind: "plan",
          unitKey: "global",
          createdAt: state.updatedAt,
          updatedAt: state.updatedAt,
          error: null,
          status: "SUBMITTING",
        };
      }
      return route.fulfill({
        json: path.startsWith("/api/screenplays/writing-1")
          ? state
          : path === "/api/creation-agent/conversation"
            ? { disabled: true }
            : path.endsWith("/configs")
              ? { configs: [] }
              : [],
      });
    });
    // 作品要先有故事，才能开始写。
    state.artifacts.unshift({
      ...state.artifacts[0],
      id: "idea-1",
      kind: "idea",
      revisionId: "baseline-1",
      text: state.settings.requirements,
    });
    await page.goto("/screenplay.html?stage=script");
    const progress = page.getByRole("region", { name: "写作进度" });
    await expect(progress).toContainText("快到上限");
    await progress.getByRole("button", { name: "再加 50 次，接着写" }).click();
    await expect(
      page.getByRole("button", { name: "暂停", exact: true })
    ).toHaveCount(1);
    await expect(progress).toContainText("可以关掉页面");
    await page.reload();
    await expect(
      progress.getByRole("button", { name: "暂停", exact: true })
    ).toBeEnabled();
    expect(posts).toMatchObject([
      { expectedVersion: state.version, budgetLimit: 70 },
    ]);
  });
}

test("导演栏能收起再打开，刷新后记得", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 844 });
  const { state } = singleEpisode();
  await page.route("**/api/**", (route) => {
    const path = new URL(route.request().url()).pathname;
    return route.fulfill({
      json: path.endsWith("/writing-1")
        ? state
        : path === "/api/creation-agent/conversation"
          ? { disabled: true }
          : path.endsWith("/configs")
            ? { configs: [] }
            : [],
    });
  });
  await page.goto("/screenplay.html");
  const panel = page.getByRole("complementary", { name: "剧本导演" });
  await panel.getByRole("button", { name: "收起导演" }).click();
  await expect(panel).toBeHidden();
  await page.reload();
  await expect(page.getByLabel("剧本编辑区")).toBeVisible();
  await expect(panel).toBeHidden();
  await page.getByRole("button", { name: "导演已关闭" }).click();
  await expect(panel).toBeVisible();
});

test("删除作品先确认，失败时说明原因", async ({ page }) => {
  let removed = false;
  let attempts = 0;
  await page.route("**/api/**", (route) => {
    const request = route.request();
    if (request.method() === "DELETE") {
      attempts++;
      if (attempts === 1)
        return route.fulfill({
          status: 409,
          json: { error: "正在写作，请先暂停再删。" },
        });
      removed = true;
      return route.fulfill({ json: { deleted: true } });
    }
    return route.fulfill({
      json:
        new URL(request.url()).pathname === "/api/screenplays" && !removed
          ? [
              {
                id: "writing-1",
                title: "拿回老店",
                status: "idle",
                medium: "short_drama",
                settings: snapshot().settings,
                unitCount: 1,
                scriptCount: 0,
                updatedAt: new Date().toISOString(),
              },
            ]
          : [],
    });
  });
  await page.goto("/screenplay.html?mode=list");
  await page.getByRole("button", { name: "删除" }).click();
  const dialog = page.getByRole("alertdialog");
  await expect(dialog).toContainText("拿回老店");
  await dialog.getByRole("button", { name: /删除/ }).click();
  await expect(dialog).toContainText("请先暂停再删");
  await dialog.getByRole("button", { name: /删除/ }).click();
  await expect(dialog).toBeHidden();
  await expect(page.getByText("拿回老店")).toHaveCount(0);
});

test("选另一个结局：先存进故事卡，再按新故事写", async ({ page }) => {
  const { state } = singleEpisode();
  state.artifacts.pop();
  state.status = "paused";
  const endings = ["母女和好，店重新开门。", "女儿远走，母亲独自守店。"];
  state.artifacts[0].content = {
    ...state.artifacts[0].content,
    ending: endings[0],
    endingOptions: endings,
  };
  state.artifacts.unshift({
    ...state.artifacts[0],
    id: "idea-1",
    kind: "idea",
    revisionId: "baseline-1",
    content: {},
    text: state.settings.requirements,
  });
  const calls: [string, Record<string, unknown>][] = [];
  await page.route("**/api/**", async (route) => {
    const request = route.request();
    const path = new URL(request.url()).pathname;
    if (request.method() === "PATCH") {
      const body = request.postDataJSON();
      calls.push(["save", body]);
      state.settings = body.settings;
      state.version++;
    }
    if (path.endsWith("/start")) calls.push(["start", request.postDataJSON()]);
    return route.fulfill({
      json: path.startsWith("/api/screenplays/writing-1")
        ? state
        : path === "/api/creation-agent/conversation"
          ? { disabled: true }
          : path.endsWith("/configs")
            ? { configs: [] }
            : [],
    });
  });
  await page.goto("/screenplay.html?stage=requirements");
  const card = page.getByRole("region", { name: "选结局" });
  await expect(card.getByText("导演推荐", { exact: true })).toBeVisible();
  await card.getByRole("radio", { name: endings[1] }).check();
  await card.getByRole("button").first().click();
  await expect
    .poll(() => calls.map(([name]) => name))
    .toEqual(["save", "start"]);
  expect(calls[0][1]).toMatchObject({
    settings: { storyBrief: { endingDirection: endings[1] } },
  });
  expect(calls[1][1]).toMatchObject({ expectedVersion: state.version });
  await expect(card).toHaveCount(0);
});

test("导入的剧本显示写好了，改完字点一次定稿就保存并打开", async ({ page }) => {
  const state = snapshot();
  state.settings.specification = {
    ...state.settings.specification,
    medium: "short_drama",
    episodeCount: 1,
  } as typeof state.settings.specification;
  state.units = [
    {
      id: "u1",
      key: "episode-1",
      order: 1,
      title: "借条",
      unitType: "episode",
      parentKey: null,
      summary: "",
    },
  ];
  state.artifacts[0] = { ...state.artifacts[0], kind: "idea" };
  state.artifacts.push({
    ...state.artifacts[0],
    id: "script-1",
    kind: "script",
    unitKey: "episode-1",
    text: "1-1 内 日 客厅\n林秀兰：钥匙给我。",
    stale: true,
    projectionStatus: "stale",
    review: null,
  });
  const saves: Record<string, unknown>[] = [];
  await page.route("**/api/**", async (route) => {
    const path = new URL(route.request().url()).pathname;
    if (path === "/api/screenplays/writing-1/artifacts") {
      const body = route.request().postDataJSON();
      saves.push(body);
      const script = state.artifacts.at(-1)!;
      script.text = body.text;
      script.version++;
      state.version++;
      await new Promise((done) => setTimeout(done, 400));
    }
    return route.fulfill({
      json: path.startsWith("/api/screenplays/writing-1")
        ? state
        : path.endsWith("/configs")
          ? { configs: [] }
          : [],
    });
  });
  await page.goto("/screenplay.html");
  const progress = page.getByRole("region", { name: "写作进度" });
  await expect(progress).toContainText("剧本写好了");
  await page.getByRole("button", { name: "1. 故事" }).click();
  await expect(page.getByRole("button", { name: "按新故事写" })).toHaveCount(0);
  await progress.getByRole("button", { name: "看剧本" }).click();
  const text = page.getByLabel("剧本编辑区");
  await text.fill("1-1 内 日 客厅\n林秀兰：钥匙还给我。");
  await page.getByRole("button", { name: "3. 定稿" }).click();
  await expect(page.getByRole("heading", { name: /还没检查/ })).toBeVisible();
  expect(saves).toHaveLength(1);
  expect(saves[0]).toMatchObject({
    text: "1-1 内 日 客厅\n林秀兰：钥匙还给我。",
  });
});
