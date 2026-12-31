import { previewEventMove } from "../../src/lib/screenplay/plan-checks";
import { dramaticBeat } from "../../tests/fixtures/screenplay-craft";
import { expect, test, type Page } from "@playwright/test";
import { defaultWritingSettings } from "../../src/lib/screenplay/contracts";
import type {
  WritingArtifactSnapshot,
  WritingSnapshot,
} from "../../src/lib/screenplay/types";

function fixture(): WritingSnapshot {
  const units = [1, 2].map((order) => ({
    id: `u${order}`,
    key: `e${order}`,
    order,
    title: order === 1 ? "拿回钥匙" : "定下规矩",
    unitType: "episode" as const,
    parentKey: null,
    summary: "以行动重新掌握主动",
  }));
  const events = units.map((unit, index) => ({
    id: `${unit.key}.event`,
    unitKey: unit.key,
    actorId: index ? "c2" : "c1",
    action: index ? "核对账目" : "拿回钥匙",
    object: index ? "账本" : "钥匙",
    outcome: "掌握主动",
    characterIds: [index ? "c2" : "c1"],
    props: [index ? "账本" : "钥匙"],
    evidence: "",
  }));
  const plan = {
    title: "老号",
    parts: [{ id: "p1", title: "重开", start: 1, end: 2, goal: "重开老号" }],
    units: units.map(({ id: _, ...unit }) => ({
      ...unit,
      ...(unit.order === 1 && {
        dramaticBeat: { ...dramaticBeat, eventId: "e1.event" },
      }),
    })),
    storylines: [
      {
        id: "main",
        kind: "main",
        title: "母亲重开老号",
        start: "拿回钥匙",
        turns: ["核对账目"],
        ending: "定规矩",
        unitKeys: ["e1", "e2"],
        eventIds: events.map((event) => event.id),
      },
    ],
    relationships: [],
    threads: [],
    events,
    ending: "独立经营",
  };
  const base: WritingArtifactSnapshot = {
    id: "plan-1",
    kind: "plan",
    unitKey: "global",
    revisionId: "plan-r1",
    version: 1,
    text: "原始人工规划原文仍保留在历史中。",
    content: plan,
    contentHash: "h",
    dependenciesHash: "d",
    locked: false,
    stale: false,
    confirmed: false,
    projectionStatus: "current",
    review: null,
  };
  return {
    id: "writing-1",
    title: "人物事件编辑",
    version: 1,
    settings: {
      ...defaultWritingSettings(),
      specification: {
        medium: "short_drama",
        episodeCount: 2,
        targetEpisodeSeconds: 90,
      },
      requirements: "母亲和伙伴重开老号",
      configId: "llm-1",
      modelId: "model-1",
    },
    status: "paused",
    runMode: "step",
    budgetLimit: 100,
    budgetUsed: 0,
    activeJob: null,
    error: null,
    units,
    artifacts: [
      {
        ...base,
        id: "skeleton-1",
        kind: "skeleton",
        revisionId: "skeleton-r1",
        content: {
          characters: [
            { id: "c1", name: "林秀兰" },
            { id: "c2", name: "陆星野" },
          ],
        },
        text: "林秀兰和陆星野重开老号",
      },
      base,
    ],
    references: [],
    jobs: [],
    updatedAt: "2026-12-04",
  };
}

async function setup(page: Page, conflict = false) {
  let state = fixture();
  const patches: Record<string, unknown>[] = [];
  let jobs = 0;
  await page.route("**/api/**", async (route) => {
    const request = route.request(),
      path = new URL(request.url()).pathname;
    if (path === "/api/screenplays/writing-1")
      return route.fulfill({ json: state });
    if (path === "/api/writing-authors") return route.fulfill({ json: [] });
    if (path === "/api/ai-models/configs")
      return route.fulfill({ json: { configs: [] } });
    if (path.endsWith("/artifacts")) {
      const body = request.postDataJSON();
      patches.push(body);
      if (conflict)
        return route.fulfill({
          status: 409,
          json: { error: "服务器已有较新版本，请保留本地修改" },
        });
      const move = body.planningMove;
      const moved =
        move &&
        previewEventMove(
          state.artifacts.find((a) => a.id === body.artifactId)?.content,
          move.eventId,
          move.toUnitKey
        ).plan;
      if (move && !moved) throw new Error("无法核验跨集移动");
      state = {
        ...state,
        version: state.version + 1,
        artifacts: state.artifacts.map((a) =>
          a.id === body.artifactId
            ? {
                ...a,
                text: moved ? JSON.stringify(moved) : body.text,
                content: moved ?? body.content,
                revisionId: "plan-r2",
                version: 2,
                locked: true,
                confirmed: false,
                projectionStatus: "stale",
                review: null,
              }
            : a
        ),
      };
      return route.fulfill({ json: state });
    }
    if (path.endsWith("/jobs")) {
      jobs++;
      return route.fulfill({ json: state });
    }
    return route.fulfill({
      status: 500,
      json: { error: `Unexpected ${path}` },
    });
  });
  await page.goto("/screenplay.html", { waitUntil: "domcontentloaded" });
  await page.getByRole("button", { name: "3. 全剧规划", exact: true }).click();
  await page.getByRole("button", { name: "人物事件", exact: true }).click();
  return {
    patches,
    get jobs() {
      return jobs;
    },
    removeFirstEvent() {
      state = {
        ...state,
        version: state.version + 1,
        artifacts: state.artifacts.map((a) =>
          a.kind === "plan"
            ? {
                ...a,
                revisionId: "remote-plan",
                version: 2,
                content: {
                  ...a.content,
                  events: (
                    a.content.events as Array<Record<string, unknown>>
                  ).filter((event) => event.id !== "e1.event"),
                },
              }
            : a
        ),
      };
    },
    updateFirstEvent() {
      state = {
        ...state,
        version: state.version + 1,
        artifacts: state.artifacts.map((a) =>
          a.kind === "plan"
            ? {
                ...a,
                revisionId: "remote-plan",
                version: 2,
                content: {
                  ...a.content,
                  events: (
                    a.content.events as Array<Record<string, unknown>>
                  ).map((event) =>
                    event.id === "e1.event"
                      ? {
                          ...event,
                          actorId: "c2",
                          action: "远端已更新为盘点库存",
                          characterIds: ["c2"],
                          props: ["账本"],
                          outcome: "远端已确认差额",
                        }
                      : event
                  ),
                },
              }
            : a
        ),
      };
    },
  };
}

test("事件侧栏保存同一规划完整原文与结构，稳定ID不变并明确全局锁", async ({
  page,
}) => {
  const calls = await setup(page);
  await page.getByRole("button", { name: "编辑事件 e1.event" }).click();
  await page.getByLabel("动作主体", { exact: true }).selectOption("c2");
  await page.getByLabel("事件动作", { exact: true }).fill("把钥匙交回林秀兰");
  await page.getByLabel("事件结果", { exact: true }).fill("林秀兰明确经营边界");
  await page.getByText("修改这集的关键场面", { exact: true }).click();
  await page.getByLabel("关键动作", { exact: true }).fill("母亲捏住钥匙圈");
  await page.getByRole("button", { name: "保存事件并锁定规划" }).click();
  await expect.poll(() => calls.patches.length).toBe(1);
  const patch = calls.patches[0];
  expect(patch).toMatchObject({
    artifactId: "plan-1",
    expectedVersion: 1,
    locked: true,
  });
  const content = patch.content as ReturnType<
    typeof fixture
  >["artifacts"][number]["content"];
  expect(JSON.parse(String(patch.text))).toEqual(content);
  expect(
    (content.units as { dramaticBeat?: unknown }[])[0].dramaticBeat
  ).toEqual({ ...dramaticBeat, eventId: "e1.event", detail: "母亲捏住钥匙圈" });
  const events = content.events as Array<Record<string, unknown>>;
  expect(events[0]).toMatchObject({
    id: "e1.event",
    unitKey: "e1",
    actorId: "c2",
    action: "把钥匙交回林秀兰",
    outcome: "林秀兰明确经营边界",
  });
  expect(
    (content.storylines as Array<{ eventIds: string[] }>)[0].eventIds
  ).toEqual(["e1.event", "e2.event"]);
  await expect(page.getByText(/全局规划已锁定.*重新解析/)).toBeVisible();
  expect(calls.jobs).toBe(0);
});

test("事件未保存时切节点与生成受保护，明确放弃后才切换", async ({ page }) => {
  const calls = await setup(page);
  await page.getByRole("button", { name: "编辑事件 e1.event" }).click();
  await page
    .getByLabel("事件动作", { exact: true })
    .fill("这是未保存的人工事件");
  await page.getByRole("button", { name: "编辑事件 e2.event" }).click();
  await expect(page.getByLabel("事件动作", { exact: true })).toHaveValue(
    "这是未保存的人工事件"
  );
  await expect(
    page.getByRole("button", { name: "继续自动写作", exact: true })
  ).toBeDisabled();
  await page.getByRole("button", { name: "放弃事件修改" }).click();
  await page.getByRole("button", { name: "编辑事件 e2.event" }).click();
  await expect(page.getByLabel("事件动作", { exact: true })).toHaveValue(
    "核对账目"
  );
  expect(calls.patches).toHaveLength(0);
});

test("事件保存遇CAS冲突保留输入与版本，不用服务器快照覆盖手稿", async ({
  page,
}) => {
  const calls = await setup(page, true);
  await page.getByRole("button", { name: "编辑事件 e1.event" }).click();
  await page.getByLabel("事件动作", { exact: true }).fill("冲突时也保留这一句");
  await page.getByRole("button", { name: "保存事件并锁定规划" }).click();
  await expect(
    page.getByText("服务器已有较新版本，请保留本地修改", { exact: true })
  ).toBeVisible();
  await expect(page.getByLabel("事件动作", { exact: true })).toHaveValue(
    "冲突时也保留这一句"
  );
  await expect(
    page.getByRole("button", { name: "放弃事件修改" })
  ).toBeEnabled();
  expect(calls.patches).toHaveLength(1);
  expect(calls.jobs).toBe(0);
});

test("人物筛选定位真实共享事件，不写入不存在的地点时间字段", async ({
  page,
}) => {
  const calls = await setup(page);
  await page.getByLabel("事件人物筛选").selectOption("c2");
  await expect(
    page.getByRole("button", { name: "编辑事件 e1.event" })
  ).toHaveCount(0);
  await page.getByRole("button", { name: "编辑事件 e2.event" }).click();
  await expect(page.getByLabel("事件对象", { exact: true })).toHaveValue(
    "账本"
  );
  await expect(page.getByLabel("事件地点", { exact: true })).toHaveCount(0);
  await expect(page.getByLabel("事件时间", { exact: true })).toHaveCount(0);
  expect(calls.patches).toHaveLength(0);
});

test("后台轮询移除事件后本地未保存输入仍可读取，不因结构变化卸载丢稿", async ({
  page,
}) => {
  await page.clock.install();
  const calls = await setup(page);
  await page.getByRole("button", { name: "编辑事件 e1.event" }).click();
  await page
    .getByLabel("事件动作", { exact: true })
    .fill("即使远端事件消失，这句人工稿也要保留");
  calls.removeFirstEvent();
  await page.clock.fastForward(16000);
  await expect(page.getByText(/版本 2 · 最近保存/)).toBeVisible();
  await expect(page.getByLabel("事件动作", { exact: true })).toHaveValue(
    "即使远端事件消失，这句人工稿也要保留"
  );
  await expect(
    page.getByRole("button", { name: "放弃事件修改" })
  ).toBeEnabled();
  expect(calls.patches).toHaveLength(0);
});

test("未编辑侧栏随远端事件同步，再编辑不会用旧字段覆盖新事实", async ({
  page,
}) => {
  await page.clock.install();
  const calls = await setup(page);
  await page.getByRole("button", { name: "编辑事件 e1.event" }).click();
  calls.updateFirstEvent();
  await page.clock.fastForward(16000);
  await expect(page.getByText(/版本 2 · 最近保存/)).toBeVisible();
  await expect(page.getByLabel("事件动作", { exact: true })).toHaveValue(
    "远端已更新为盘点库存"
  );
  await page.getByLabel("事件对象", { exact: true }).fill("未结算采购单");
  await page.getByRole("button", { name: "保存事件并锁定规划" }).click();
  await expect.poll(() => calls.patches.length).toBe(1);
  expect(calls.patches[0].expectedVersion).toBe(2);
  const content = calls.patches[0].content as {
    events: Array<Record<string, unknown>>;
  };
  expect(content.events[0]).toMatchObject({
    actorId: "c2",
    action: "远端已更新为盘点库存",
    object: "未结算采购单",
    props: ["账本"],
    outcome: "远端已确认差额",
  });
});

for (const width of [375, 1280])
  test("关键场面随分集显示，保留关系与牵挂 " + width, async ({ page }) => {
    await page.setViewportSize({ width, height: 850 });
    await setup(page);
    await page.getByRole("button", { name: "按单元", exact: true }).click();
    const card = page
      .getByRole("button", { name: /拿回钥匙/ })
      .filter({ hasText: dramaticBeat.detail });
    await expect(card).toHaveCount(1);
    for (const part of [
      dramaticBeat.emotion,
      dramaticBeat.relationship,
      dramaticBeat.hook,
      dramaticBeat.choice,
      dramaticBeat.propState,
    ])
      await expect(card).toContainText(part);
    await expect(
      page.getByText(dramaticBeat.detail, { exact: false })
    ).toHaveCount(1);
    expect(
      await card.evaluate((el) => el.scrollWidth <= el.clientWidth + 1)
    ).toBe(true);
  });
for (const width of [375, 1280])
  test("单集正文可核对关键场面与审核原句 " + width, async ({ page }) => {
    await page.setViewportSize({ width, height: 850 });
    const state = fixture();
    state.settings.specification = {
      medium: "short_drama",
      episodeCount: 1,
      targetEpisodeSeconds: 90,
    };
    state.units = state.units.slice(0, 1);
    const plan = state.artifacts[1];
    const quote = "△母亲把手压在钥匙上。";
    state.artifacts.push({
      ...plan,
      kind: "script",
      id: "script",
      unitKey: "e1",
      revisionId: "s1",
      text: "第一集\n1-1 内 日 后厨\n" + quote + "\n林秀兰：等等。",
      content: {},
      review: {
        id: "r1",
        action: "review",
        status: "pass",
        summary: "动作明确",
        contentHash: "h",
        dependenciesHash: "d",
        model: "review",
        createdAt: "2026-12-30",
        readManifest: [],
        issues: [],
        dimensions: [
          {
            key: "emotion",
            label: "情绪与爽点",
            score: 9,
            status: "PASS",
            reason: "选择清晰",
            evidence: [quote],
          },
        ],
        quality: {
          protocol: 2,
          revisionId: "s1",
          version: 1,
          coveredEpisodes: [1],
          chains: [],
          counts: { P0: 0, P1: 0, P2: 0, P3: 0 },
          keyIssueIds: [],
          repairOrder: [],
          nextStage: "ready",
          beatReview: {
            eventId: "e1.event",
            quote,
            reason: "母亲用手拦下了签字",
            repair: "",
            verdict: "equivalent",
          },
        },
      },
    });
    await page.route("**/api/**", (route) =>
      route.fulfill({
        json: route.request().url().endsWith("/writing-1") ? state : [],
      })
    );
    await page.goto("/screenplay.html?stage=script");
    await expect(page.getByRole("link", { name: "全剧总览" })).toHaveCount(0);
    await page.getByText("本集关键场面", { exact: true }).click();
    await expect(
      page.getByText(dramaticBeat.detail, { exact: false })
    ).toBeVisible();
    await page.getByRole("button", { name: "写作过程", exact: true }).click();
    await page.locator("summary").filter({ hasText: "情绪与爽点" }).click();
    await expect(page.getByText("母亲用手拦下了签字")).toBeVisible();
    await page.getByRole("button", { name: "定位关键场面原句" }).click();
    expect(
      await page.evaluate(() => {
        const el = document.activeElement as HTMLTextAreaElement;
        return el.value.slice(el.selectionStart, el.selectionEnd);
      })
    ).toBe(quote);
    state.artifacts.at(-1)!.review!.quality!.revisionId = "old";
    await page.reload();
    await expect(page.getByText("母亲用手拦下了签字")).toHaveCount(0);
  });

for (const width of [375, 1280])
  test("跨集预览不保存，确认后只提交事件编号 " + width, async ({ page }) => {
    await page.setViewportSize({ width, height: 840 });
    const calls = await setup(page);
    await page.getByRole("button", { name: "编辑事件 e1.event" }).click();
    await page.getByText("移动事件到其他集", { exact: true }).click();
    await page.getByLabel("目标集", { exact: true }).selectOption("e2");
    await expect(page.getByText("需要核对第 1、2 集。")).toBeVisible();
    await expect(page.getByText(/将与“核对账目”互换/)).toBeVisible();
    expect(calls.patches).toHaveLength(0);
    await page.getByRole("button", { name: "确认互换事件并锁定规划" }).click();
    await expect.poll(() => calls.patches.length).toBe(1);
    expect(calls.patches[0]).toEqual({
      artifactId: "plan-1",
      expectedVersion: 1,
      planningMove: {
        eventId: "e1.event",
        toUnitKey: "e2",
        exchangeId: "e2.event",
      },
    });
    await expect(page.getByText(/全局规划已锁定.*重新解析/)).toBeVisible();
    await page.reload();
    await page
      .getByRole("button", { name: "3. 全剧规划", exact: true })
      .click();
    await expect(page.getByText(/全局规划已锁定.*重新解析/)).toBeVisible();
  });
