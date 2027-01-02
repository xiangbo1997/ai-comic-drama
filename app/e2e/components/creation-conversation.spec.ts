import { expect, test, type Page } from "@playwright/test";
import type { CreationConversation } from "../../src/lib/creation-conversation";
import {
  createDirectorRequest,
  createDirectorSession,
  finishDirectorSession,
} from "../../src/lib/director";

async function openManagement(page: Page) {
  if (page.viewportSize()!.width < 768)
    await page.getByRole("button", { name: "收起对话" }).click();
  await page.getByRole("button", { name: "更多设置" }).click();
}

async function returnToChat(page: Page) {
  if (page.viewportSize()!.width < 768)
    await page.getByRole("button", { name: /与 Agent 对话/ }).click();
}

test("站内跳转到指定项目时直接显示该项目回复", async ({ page }) => {
  await page.route("**/api/creation-agent/conversation**", (route) => {
    const thread = new URL(route.request().url()).searchParams.get("thread");
    return route.fulfill({
      json: {
        run: null,
        projects: [],
        nodes: [],
        turns: [
          {
            id: "turn-" + thread,
            message: "查看大纲",
            status: "ready",
            receipt: { text: "大纲来自 " + thread },
          },
        ],
      } satisfies CreationConversation,
    });
  });
  await page.goto("/creation-conversation.html?project=first");
  const log = page.getByRole("log");
  await expect(log).toContainText("大纲来自 first");
  await page.evaluate(() => {
    history.pushState(null, "", "?project=second");
    window.dispatchEvent(new PopStateEvent("popstate"));
  });
  await expect(log).toContainText("大纲来自 second");
  await expect(log).not.toContainText("大纲来自 first");
});

test("网络中断时保留输入并在恢复后立即读取制作状态", async ({ page }) => {
  let reads = 0;
  await page.route("**/api/creation-agent/conversation**", (route) => {
    if (route.request().method() === "GET") reads++;
    return route.fulfill({
      json: {
        run: null,
        projects: [],
        nodes: [],
        turns: [],
      } satisfies CreationConversation,
    });
  });
  await page.goto("/creation-conversation.html");
  const draft = page.getByLabel("输入制作指令");
  await draft.fill("先保留这句，网络恢复后继续");
  const initialReads = reads;
  await page.context().setOffline(true);
  await expect(page.getByRole("alert")).toContainText("网络已断开");
  await expect(draft).toHaveValue("先保留这句，网络恢复后继续");
  await page.context().setOffline(false);
  await expect.poll(() => reads).toBeGreaterThan(initialReads);
  await expect(page.getByText("网络已断开", { exact: false })).toBeHidden();
  await expect(draft).toHaveValue("先保留这句，网络恢复后继续");
});

for (const width of [375, 1440]) {
  test(`${width}px 单集交稿直达正文，合并重复汇报且操作只起草消息`, async ({
    page,
  }) => {
    await page.setViewportSize({ width, height: 844 });
    const label = "初稿写好了，正在检查";
    const data: CreationConversation = {
      run: {
        id: "one",
        brief: {
          title: "拿回钥匙",
          episodeCount: 1,
          seconds: 120,
          requirements: "她拿回了老店钥匙。",
          style: "现实",
          aspectRatio: "9:16",
          audience: "家庭",
        },
        workflow: "screenplay",
        status: "writing",
        configId: "cfg",
        modelId: "model",
        writingWorkspaceId: "writing-1",
        error: null,
      },
      projects: [],
      nodes: [],
      turns: [
        {
          id: "a",
          status: "ready",
          message: "写到哪了",
          receipt: { text: "正在写第一稿" },
        },
        {
          id: "b",
          status: "ready",
          message: "接下来呢",
          receipt: { text: "正在写第一稿" },
        },
        {
          id: "c",
          role: "director",
          status: "ready",
          message: "",
          receipt: { text: label },
        },
      ],
      currentScript: {
        highlight: {
          scene: 1,
          quote: "林秀兰接过钥匙。",
          reason: "林秀兰答应接下老店。",
        },
        seconds: 120,
        silent: false,
        text: "场1-1 日内·老店\n△林秀兰接过钥匙。\n林秀兰：我等这天可太久了。",
        version: 3,
        state: { state: "reviewing", label, saved: 1, total: 1 },
      },
    };
    const writes: string[] = [];
    await page.route("**/api/creation-agent/conversation**", (route) => {
      if (route.request().method() !== "GET")
        writes.push(route.request().method());
      return route.fulfill({ json: data });
    });
    await page.goto("/creation-conversation.html");
    const log = page.getByRole("log");
    const card = log.getByRole("region", { name: "单集剧本" });
    await expect(card).toContainText("第 3 版 · 约 120 秒");
    await expect(card.getByText("最值得看的是第 1 场")).toBeVisible();
    await expect(card.getByText("林秀兰答应接下老店。")).toBeVisible();
    await expect(
      card.getByText("“林秀兰接过钥匙。”", { exact: true })
    ).toBeVisible();
    await expect(card.getByRole("status")).toHaveText(label);
    await expect(log.getByText(label, { exact: true })).toHaveCount(1);
    await expect(log.getByText("正在写第一稿", { exact: true })).toHaveCount(1);
    await expect(log).toContainText("写到哪了");
    await expect(log).toContainText("接下来呢");
    await expect(log).not.toContainText("已保存 0/1");
    await expect(log.getByRole("link")).toHaveCount(0);
    await expect(
      page.locator('a[href^="/screenplays/writing-1?stage=script"]')
    ).toHaveText(["阅读完整剧本"]);
    const field = page.getByLabel("输入制作指令");
    for (const name of ["改一处", "拆成分镜", "换个方向"]) {
      const draft = card.getByRole("button", { name, exact: true });
      await draft.click();
      await expect(field).not.toHaveValue("");
      await expect(draft).toBeDisabled();
      await field.fill("");
    }
    await card.getByText("展开《拿回钥匙》全文").click();
    await expect(card.getByText(/我等这天可太久了/).first()).toBeVisible();
    await page.reload();
    await expect(card.getByRole("status")).toHaveText(label);
    expect(writes).toEqual([]);
  });

  test(`${width}px 新项目隔离旧剧，风格报错后同项目编辑重试`, async ({
    page,
  }) => {
    await page.setViewportSize({ width, height: 812 });
    const message = "按照你的建议来吧";
    let thread = "";
    let posts = 0;
    const data: CreationConversation = {
      run: null,
      projects: [],
      nodes: [],
      turns: [],
    };
    await page.route("**/api/creation-agent/conversation**", (route) => {
      const request = route.request();
      if (request.method() === "POST") {
        const body = request.postDataJSON();
        expect(body.thread).toBe(thread);
        expect(body.sessionId).toBeUndefined();
        expect(body.message).toBe(message);
        expect(JSON.stringify(body)).not.toContain("旧剧");
        posts++;
        data.turns.push({
          id: body.requestId,
          message,
          status: "processing",
          activity: "正在核对写作要求、原稿和当前版本…",
        });
        return route.fulfill({ status: 202, json: { id: body.requestId } });
      }
      const params = new URL(request.url()).searchParams;
      if (params.get("thread") === "old")
        return route.fulfill({
          json: {
            ...data,
            turns: [
              {
                id: "original",
                message: "旧剧设定",
                status: "ready",
                receipt: { text: "旧剧答复" },
              },
            ],
          },
        });
      expect(params.has("session")).toBe(false);
      thread ||= params.get("thread")!;
      expect(thread).toMatch(/^new-[a-f0-9-]{36}$/);
      expect(params.get("thread")).toBe(thread);
      return route.fulfill({ json: data });
    });
    await page.goto(
      "/creation-conversation.html?project=old&session=12345678-1234-1234-1234-123456789012"
    );
    const panel = page.getByRole("region", { name: "Agent 对话" });
    const log = panel.getByRole("log");
    const draft = panel.getByRole("textbox");
    await expect(log).toContainText("旧剧答复");
    await draft.fill("旧剧草稿");
    if (width < 768)
      await panel.getByRole("button", { name: "收起对话" }).click();
    await page.getByRole("button", { name: "新作品" }).click();
    await expect(log).toContainText("告诉我你想做什么故事");
    await expect(draft).toHaveValue("");
    data.turns.push({
      id: "failed",
      message,
      status: "failed",
      receipt: {
        text: "上次整理的风格说明过长，未能建稿。原消息和讨论已保留，可点“编辑并重试”重新发送。",
      },
    });
    await page.reload();
    await expect(log).toContainText("风格说明过长");
    await expect(log).not.toContainText("旧剧");
    await log.getByRole("button", { name: "编辑并重试" }).click();
    await expect(draft).toHaveValue(message);
    await panel.getByRole("button", { name: "发送", exact: true }).click();
    await expect(log).toContainText("正在核对写作要求");
    await page.reload();
    await expect(
      panel.getByRole("button", { name: "正在处理…" })
    ).toBeDisabled();
    data.turns[1] = {
      ...data.turns[1],
      status: "ready",
      receipt: { text: "已将《重逢》交给剧本撰写模块。" },
    };
    await page.reload();
    await expect(log).toContainText("已将《重逢》交给剧本撰写模块");
    expect(posts).toBe(1);
  });

  test(`${width}px 指定重画在已有图片时仍可确认报价和查看进度`, async ({
    page,
  }) => {
    await page.setViewportSize({ width, height: 850 });
    const data: CreationConversation = {
      run: null,
      projects: [],
      turns: [
        {
          id: "quoted",
          message: "她也要四栏",
          status: "ready",
          receipt: {
            text: "刘秀兰四栏图，保留原图。",
            pending: {
              command: "assets",
              budget: 1,
              regenerate: true,
              assetNames: ["刘秀兰"],
              layout: "sheet",
              allSharedAssets: true,
            },
          },
        },
      ],
      nodes: [
        {
          type: "asset",
          id: "asset:1",
          title: "刘秀兰",
          image: "/api/asset-media/old/content",
          detail: "候选图待选择",
        },
      ],
    };
    let posts = 0;
    await page.route("**/api/creation-agent/conversation**", async (route) => {
      if (route.request().method() === "POST") {
        const body = route.request().postDataJSON();
        expect(body).toMatchObject({
          control: "confirm_quote",
          quoteTurnId: "quoted",
        });
        posts++;
        data.turns.push({
          id: body.requestId,
          status: "ready",
          message: body.message,
          receipt: { text: "已提交刘秀兰重画。" },
        });
        data.nodes[0].imageStatus = "RUNNING";
        return route.fulfill({ json: { id: body.requestId } });
      }
      return route.fulfill({ json: data });
    });
    await page.goto("/creation-conversation.html");
    await page
      .getByRole("log")
      .getByRole("button", { name: "确认重画刘秀兰 · 最多 1 积分" })
      .click();
    await expect(page.getByRole("log")).toContainText("已提交刘秀兰重画");
    await page.reload();
    if (width < 768)
      await page.getByRole("button", { name: "收起对话" }).click();
    const panel = page.getByRole("region", { name: "参考图", exact: true });
    await expect(panel).toContainText("1 样里 1 样有图");
    await expect(
      panel.getByRole("button", { name: "正在生成 1 项…" })
    ).toBeDisabled();
    data.nodes[0].imageStatus = "UNKNOWN";
    await expect(panel).toContainText("结果待核对");
    data.nodes[0].imageStatus = undefined;
    data.nodes[0].image = "/api/asset-media/new/content";
    await expect(panel.locator("img")).toHaveAttribute(
      "src",
      "/api/asset-media/new/content"
    );
    await expect(
      panel.getByRole("button", { name: /给缺的图报价|确认重画/ })
    ).toHaveCount(0);
    expect(posts).toBe(1);
  });
  test(`${width}px 旧画布已出图时默认只显示保留项，展开不丢图且刷新可恢复`, async ({
    page,
  }) => {
    await page.setViewportSize({ width, height: 850 });
    const data: CreationConversation = {
      run: null,
      projects: [],
      turns: [],
      canvasSkippedAssetIds: ["cup", "voice"],
      nodes: ["cup", "lead", "hall", "voice", "ticket"].map((id, i) => ({
        type: "asset" as const,
        id: "asset:" + id,
        title: ["纸杯", "阿梅", "站台", "广播员", "车票"][i],
        image: "/api/asset-media/" + id + "/content",
        detail: i === 0 ? "已选主图" : "候选图待选择",
      })),
    };
    let posts = 0;
    await page.route("**/api/creation-agent/conversation**", (route) => {
      if (route.request().method() !== "GET") posts++;
      return route.fulfill({ json: data });
    });
    const open = async () => {
      await page.goto("/creation-conversation.html");
      if (width < 768)
        await page.getByRole("button", { name: "收起对话" }).click();
    };
    await open();
    const panel = page.getByRole("region", { name: "参考图", exact: true });
    const heading = panel.getByRole("heading");
    await expect(heading).toHaveText("参考图（3）");
    await expect(panel).toContainText("3 样里 3 样有图");
    await expect(panel.locator("article")).toHaveCount(3);
    await expect(panel).not.toContainText("纸杯");
    await expect(panel).not.toContainText("广播员");
    await panel.getByRole("button", { name: "查看略过的 2 项素材" }).click();
    await expect(heading).toHaveText("参考图（5）");
    await expect(panel).toContainText("5 样里 5 样有图");
    await expect(panel.locator("article")).toHaveCount(5);
    await expect(panel.getByRole("img", { name: "纸杯" })).toHaveAttribute(
      "src",
      "/api/asset-media/cup/content"
    );
    await expect(panel).toContainText("已选主图");
    await panel.getByRole("button", { name: "收起略过的素材" }).click();
    await expect(panel.locator("article")).toHaveCount(3);
    await panel.getByRole("button", { name: "查看略过的 2 项素材" }).click();
    await open();
    await expect(heading).toHaveText("参考图（3）");
    data.canvasSkippedAssetIds = null;
    await expect(panel).toContainText("筛选结果暂时无法读取");
    await expect(panel.locator("article")).toHaveCount(5);
    data.canvasSkippedAssetIds = ["cup", "voice"];
    await expect(heading).toHaveText("参考图（3）");
    expect(posts).toBe(0);
  });
  test(`${width}px 共享资产补图先核价，刷新保留进度和结果待核对提示`, async ({
    page,
  }) => {
    await page.setViewportSize({ width, height: 850 });
    const data: CreationConversation = {
      run: null,
      projects: [],
      turns: [],
      nodes: [
        {
          type: "asset",
          id: "asset:1",
          title: "刘秀兰",
          image: "/api/asset-media/example/content",
          detail: "候选图待选择",
        },
        { type: "asset", id: "asset:2", title: "陈伟" },
        {
          type: "asset",
          id: "asset:3",
          title: "纸杯",
          detail: "素材设定已保存",
        },
      ],
    };
    const posts: string[] = [];
    await page.route("**/api/creation-agent/conversation**", async (route) => {
      if (route.request().method() === "POST") {
        const body = route.request().postDataJSON();
        expect(body.control).toBe(
          posts.length === 0 ? "asset_images" : "confirm_quote"
        );
        if (posts.length) expect(body.quoteTurnId).toBe(data.turns.at(-1)?.id);
        posts.push(body.message);
        data.turns.push({
          id: body.requestId,
          status: "ready",
          message: body.message,
          receipt:
            posts.length === 1
              ? {
                  text: "人物采用四栏图。保留陈伟，略过普通道具。为 1 项补图，最多 1 积分。",
                  decisions: [
                    {
                      id: "cup",
                      assetId: "3",
                      kind: "prop",
                      name: "纸杯",
                      selected: false,
                      reason: "普通道具随镜生成",
                      occurrences: 1,
                      score: 0,
                      shots: ["1"],
                    },
                  ],
                  pending: {
                    command: "assets",
                    budget: 1,
                    assetDecisionIds: ["2"],
                    layout: "sheet",
                  },
                }
              : { text: "已提交 1 项素材出图。" },
        });
        if (posts.length === 2) data.nodes[1].imageStatus = "QUEUED";
        return route.fulfill({ json: { id: body.requestId } });
      }
      return route.fulfill({ json: data });
    });
    const open = async () => {
      await page.goto("/creation-conversation.html");
      if (width < 768)
        await page.getByRole("button", { name: "收起对话" }).click();
    };
    await open();
    const panel = page.getByRole("region", { name: "参考图", exact: true });
    await expect(panel).toContainText("3 样里 1 样有图");
    await panel.getByRole("button", { name: "给缺的图报价" }).click();
    await expect(
      panel.getByRole("button", { name: "确认补图 · 最多 1 积分" })
    ).toBeEnabled();
    await expect(panel).toContainText("人物采用四栏图");
    await open();
    await expect(panel).toContainText("略过普通道具");
    expect(posts).toEqual([
      "只为提取方案保留的共享资产核算补图费用，人物使用四栏图",
    ]);
    await panel.getByRole("button", { name: "确认补图 · 最多 1 积分" }).click();
    await expect(
      panel.getByRole("button", { name: "正在生成 1 项…" })
    ).toBeDisabled();
    await open();
    await expect(
      panel.getByRole("button", { name: "正在生成 1 项…" })
    ).toBeDisabled();
    data.nodes[1].imageStatus = "UNKNOWN";
    await expect(panel).toContainText("1 项结果待核对");
    await expect(
      panel.getByRole("button", { name: "给缺的图报价" })
    ).toHaveCount(0);
    data.nodes[1].imageStatus = undefined;
    data.nodes[1].image = "/api/asset-media/second/content";
    await expect(panel).toContainText("2 样里 2 样有图");
    await expect(panel).toContainText("要画的都有图了");
    await expect(
      panel.getByRole("button", { name: "给缺的图报价" })
    ).toHaveCount(0);
    await panel.getByRole("button", { name: "查看略过的 1 项素材" }).click();
    await expect(panel).toContainText("纸杯");
    expect(posts).toEqual([
      "只为提取方案保留的共享资产核算补图费用，人物使用四栏图",
      "确认共享资产补图 1 积分",
    ]);
  });

  test(`${width}px 分镜前审核正文，失败重试与刷新保留段长，通过后单独提交`, async ({
    page,
  }) => {
    await page.setViewportSize({ width, height: 850 });
    const turnId = "11111111-1111-4111-9111-111111111111";
    const gate = {
      state: "required" as const,
      workspaceId: "draft",
      version: 2,
    };
    const receipt: NonNullable<
      CreationConversation["turns"][number]["receipt"]
    > = {
      text: "第 1 集需要先审核当前正文。",
      clipQuestion: { sourceId: "rev", episode: 1, suggested: 30 },
      scriptReview: gate,
    };
    const data: CreationConversation = {
      run: null,
      projects: [],
      nodes: [],
      turns: [
        {
          id: turnId,
          message: "本集每段不超过30秒",
          status: "failed",
          receipt,
        },
      ],
    };
    let reviews = 0,
      sent = 0;
    await page.route("**/api/screenplays/draft/jobs", (route) => {
      const body = route.request().postDataJSON();
      expect(body).toMatchObject({
        action: "review",
        artifactKind: "script",
        unitKey: "episode-1",
        expectedVersion: 2,
        auto: false,
      });
      if (++reviews === 1)
        return route.fulfill({
          status: 409,
          json: { error: "提交失败，请重试" },
        });
      receipt.scriptReview = { ...gate, state: "reviewing", version: 3 };
      return route.fulfill({ json: { version: 3 } });
    });
    await page.route("**/api/creation-agent/conversation**", (route) => {
      if (route.request().method() === "POST") {
        const body = route.request().postDataJSON();
        expect(body.clipSelection).toEqual({ turnId, clipSec: 30 });
        sent++;
        data.turns.push({
          id: body.requestId,
          message: body.message,
          status: "ready",
          receipt: { text: "分镜已保存" },
        });
        return route.fulfill({ json: { id: body.requestId } });
      }
      return route.fulfill({ json: data });
    });
    await page.goto("/creation-conversation.html");
    const log = page.getByRole("log");
    const review = log.getByRole("button", { name: "审核第 1 集正文" });
    await expect(log.getByText("编辑并重试")).toHaveCount(0);
    await expect(
      log.getByRole("link", { name: "查看第 1 集正文" })
    ).toHaveAttribute("href", "/screenplays/draft?stage=script&unit=episode-1");
    await review.click();
    await expect(log).toContainText("提交失败，请重试");
    await review.click();
    await expect(
      log.getByRole("button", { name: "正在审核第 1 集正文…" })
    ).toBeDisabled();
    await page.reload();
    await expect(
      log.getByRole("button", { name: "正在审核第 1 集正文…" })
    ).toBeDisabled();
    expect(sent).toBe(0);
    receipt.scriptReview = undefined;
    receipt.text = "第 1 集正文已核对，可以生成分镜。";
    await expect(log.getByLabel("第 1 集每段视频最长")).toHaveValue("30");
    expect(sent).toBe(0);
    await log.getByRole("button", { name: "按此上限生成第 1 集分镜" }).click();
    await expect(log).toContainText("分镜已保存");
    expect(reviews).toBe(2);
    expect(sent).toBe(1);
  });

  for (const choice of ["retry", "stop"] as const)
    test(`${width}px 正文审核结果未知时在创作对话核对，选择 ${choice} 不重复提交`, async ({
      page,
    }) => {
      await page.setViewportSize({ width, height: 850 });
      const receipt: NonNullable<
        CreationConversation["turns"][number]["receipt"]
      > = {
        text: "第 1 集没有收到完整的审核报告。分镜段长上限保留为 30 秒。",
        clipQuestion: { sourceId: "rev", episode: 1, suggested: 30 },
        scriptReview: {
          state: "unknown",
          version: 4,
          workspaceId: "draft",
          unknownJob: { id: "job-1", createdAt: "2026-12-25T13:50:51.586Z" },
        },
      };
      const data: CreationConversation = {
        projects: [],
        nodes: [],
        run: null,
        turns: [{ id: "old", status: "ready", message: "请拆镜头", receipt }],
      };
      let attempts = 0,
        submissions = 0;
      let finish!: () => void;
      const delayed = new Promise<void>((resolve) => {
        finish = resolve;
      });
      await page.route("**/api/creation-agent/conversation**", (route) => {
        if (route.request().method() !== "GET") submissions++;
        return route.fulfill({ json: data });
      });
      await page.route("**/api/screenplays/draft/jobs", (route) => {
        submissions++;
        expect(route.request().postDataJSON()).toMatchObject({
          expectedVersion: 5,
          action: "review",
          unitKey: "episode-1",
          auto: false,
        });
        return route.fulfill({ json: { version: 6 } });
      });
      await page.route(
        "**/api/screenplays/draft/resolve-unknown",
        async (route) => {
          expect(route.request().postDataJSON()).toEqual({
            jobId: "job-1",
            expectedVersion: 4,
            decision: choice,
          });
          if (++attempts === 1)
            return route.fulfill({
              status: 409,
              json: { error: "记录未更新，请重试" },
            });
          await delayed;
          receipt.scriptReview = {
            state: "required",
            version: 5,
            workspaceId: "draft",
          };
          receipt.text =
            choice === "stop" ? "已停止上次审核。" : "已允许重试。";
          return route.fulfill({ json: { version: 5 } });
        }
      );
      await page.goto("/creation-conversation.html");
      const log = page.getByRole("log");
      const review = log.getByRole("button", { name: "审核第 1 集正文" });
      const retry = log.getByRole("button", { name: "我已核对用量，允许重试" });
      const stop = log.getByRole("button", { name: "保留记录并停止" });
      await expect(retry).toBeVisible();
      await page.reload();
      await expect(log).toContainText("可能重复计费");
      await expect(log).toContainText("30 秒");
      await expect(review).toHaveCount(0);
      await expect(stop).toBeEnabled();
      const clicked = choice === "retry" ? retry : stop;
      await clicked.click();
      await expect(log).toContainText("记录未更新，请重试");
      await clicked.click();
      await expect(
        log.getByRole("button", {
          name: choice === "retry" ? "正在记录重试选择…" : "正在停止审核…",
        })
      ).toBeDisabled();
      await expect(choice === "retry" ? stop : retry).toBeDisabled();
      finish();
      await expect(review).toBeEnabled();
      await page.reload();
      await expect(review).toBeEnabled();
      expect(attempts).toBe(2);
      expect(submissions).toBe(0);
      if (choice === "retry") {
        await review.click();
        await expect.poll(() => submissions).toBe(1);
      }
    });

  test(`${width}px 骨架审核待核对时在原会话显示正确阶段，刷新不自动重试`, async ({
    page,
  }) => {
    await page.setViewportSize({ width, height: 850 });
    const data: CreationConversation = {
      run: null,
      projects: [],
      nodes: [],
      turns: [
        {
          id: "turn",
          status: "ready",
          message: "继续写完",
          receipt: {
            text: "骨架与人物审核结果待核对。",
            scriptReview: {
              state: "unknown",
              version: 14,
              workspaceId: "draft",
              upstream: "skeleton",
              unknownJob: {
                id: "skeleton-job",
                createdAt: "2026-12-25T15:13:08.070Z",
              },
            },
          },
        },
      ],
    };
    let writes = 0;
    await page.route("**/api/**", (route) => {
      if (route.request().method() !== "GET") {
        writes++;
        return route.abort();
      }
      if (route.request().url().includes("/api/creation-agent/conversation"))
        return route.fulfill({ json: data });
      return route.continue();
    });
    await page.goto("/creation-conversation.html");
    const log = page.getByRole("log");
    for (let i = 0; i < 2; i++) {
      if (i) await page.reload();
      await expect(
        log.getByRole("link", { name: "查看骨架与人物" })
      ).toHaveAttribute("href", "/screenplays/draft?stage=skeleton", {
        timeout: 4000,
      });
      await expect(
        log.getByRole("button", { name: "我已核对用量，允许重试" })
      ).toBeEnabled();
      await expect(
        log.getByRole("button", { name: "审核第 1 集正文" })
      ).toHaveCount(0);
      await expect(log).toContainText("重试可能重复计费");
    }
    expect(writes).toBe(0);
  });

  test(`${width}px 单集分镜显示等待、受阻与已保存入口，刷新不重复提交`, async ({
    page,
  }) => {
    await page.setViewportSize({ width, height: 850 });
    const href = "/storyboards?board=script-r2&episodeId=1";
    const data: CreationConversation = {
      run: null,
      projects: [],
      nodes: [],
      turns: [
        {
          id: "one",
          message: "开场那集先帮我拆成镜头",
          status: "processing",
          activity: "正在设计第 1 集第 2/3 场的机位和切点，已核对 9 镜…",
          storyboardEpisode: 1,
          longRunning: true,
          elapsedMinutes: 2,
          attemptSeconds: 29,
        },
      ],
    };
    let posts = 0;
    await page.route("**/api/creation-agent/conversation**", (route) => {
      if (route.request().method() !== "GET") posts++;
      return route.fulfill({ json: data });
    });
    await page.goto("/creation-conversation.html");
    const log = page.getByRole("log");
    await expect(log).toContainText("第 2/3 场");
    await expect(log).toContainText("本轮累计用时 2 分钟");
    await expect(log).toContainText("本次请求已用 29 秒");
    const button = page.getByRole("button", { name: "正在制作分镜…" });
    await expect(button).toBeDisabled();
    await page.reload();
    await expect(log).toContainText("已核对 9 镜");
    await expect(button).toHaveAttribute("aria-busy", "true");
    data.turns[0].activity = "正在重新设计第 1 集第 3/3 场，已核对 18 镜…";
    await expect(log).toContainText("已核对 18 镜");
    const turn = data.turns[0];
    data.turns = [
      {
        ...turn,
        status: "failed",
        activity: undefined,
        receipt: {
          text: "第 1 集第 3/3 场缺少原文，未保存镜头。请点“编辑并重试”。",
        },
      },
    ];
    await page.reload();
    await expect(log).toContainText("第 3/3 场缺少原文");
    await expect(log).not.toContainText("本轮累计用时");
    await expect(log).not.toContainText("本次请求已用");
    await log.getByRole("button", { name: "编辑并重试" }).click();
    await expect(
      page.getByRole("textbox", { name: "输入制作指令" })
    ).toHaveValue(turn.message);
    data.nodes = [
      {
        id: "storyboard:1",
        type: "storyboard",
        episode: 1,
        title: "第 1 集分镜",
        detail: "2 场 · 12 镜 · 68 秒",
        href,
      },
    ];
    data.turns = [
      {
        ...turn,
        status: "ready",
        activity: undefined,
        receipt: {
          text: "第 1 集分镜已保存。",
          nodeId: "storyboard:1",
          intent: { command: "storyboard", episode: 1 },
          href,
        },
      },
    ];
    await page.reload();
    await expect(
      log.getByRole("link", { name: "打开第 1 集分镜" })
    ).toHaveAttribute("href", href);
    await log.getByRole("button", { name: "在画布查看" }).click();
    const card = page.getByRole("region", { name: "分镜" });
    await expect(card).toContainText("12 镜");
    await expect(
      card.getByRole("link", { name: "打开第 1 集分镜" })
    ).toHaveAttribute("href", href);
    expect(posts).toBe(0);
  });
  test(`${width}px 终审剧本逐行显示十集并指向同一终审稿`, async ({ page }) => {
    await page.setViewportSize({ width, height: 850 });
    const href = "/screenplays/final?stage=script&view=full";
    const episodeTitles = Array.from(
      { length: 10 },
      (_, i) => "集名" + (i + 1)
    );
    episodeTitles[7] = "我还没死，你们就惦记我的房子了";
    const data: CreationConversation = {
      run: null,
      projects: [],
      turns: [],
      fullScript: {
        workspaceId: "final",
        title: "完整版",
        total: 10,
        finalVersion: 47,
        episodeTitles,
      },
      nodes: [
        { id: "full-script", type: "script", title: "完整剧本", href },
        { id: "asset:one", type: "asset", title: "刘秀兰" },
        {
          id: "script",
          type: "script",
          title: "原版剧本",
          href: "/screenplays/old?stage=script",
        },
      ],
    };
    await page.route("**/api/creation-agent/conversation**", (route) =>
      route.fulfill({ json: data })
    );
    await page.goto("/creation-conversation.html");
    if (width < 768)
      await page.getByRole("button", { name: "收起对话" }).click();
    const script = page.getByRole("region", { name: "剧本", exact: true });
    const links = script
      .getByRole("navigation", { name: "分集剧本" })
      .getByRole("link");
    await expect(links).toHaveCount(10);
    for (let i = 0; i < 10; i++) {
      await expect(links.nth(i)).toContainText(episodeTitles[i]);
      await expect(links.nth(i)).toHaveAttribute(
        "href",
        href + "#script-" + (i + 1)
      );
    }
    const tops = await links.evaluateAll((els) =>
      els.map((e) => e.getBoundingClientRect().top)
    );
    expect(new Set(tops).size).toBe(10);
    expect(
      await links
        .nth(7)
        .locator("span")
        .last()
        .evaluate((el) => el.clientHeight)
    ).toBeLessThan(30);
    await expect(
      page.getByRole("region", { name: "参考图" }).getByRole("heading")
    ).toContainText("参考图（1）");
    await expect(
      script.getByRole("link", { name: "打开原版剧本" })
    ).toHaveAttribute("href", "/screenplays/old?stage=script");
  });

  test(`${width}px 当前剧本任务失败时不把旧成片任务显示为仍在停止`, async ({
    page,
  }) => {
    await page.setViewportSize({ width, height: 860 });
    const data: CreationConversation = {
      run: {
        id: "screenplay-current",
        status: "failed",
        brief: {
          title: "退休金停了，全家都急了",
          requirements: "母亲停止供养后重新建立生活。",
          audience: "中老年女性",
          style: "现实家庭伦理",
          aspectRatio: "9:16",
          episodeCount: 10,
          seconds: 75,
        },
        configId: "config",
        modelId: "model",
        error: "本轮模型或保存请求未完成。",
        completedEpisodes: 0,
        serialProgress: "连续写作待恢复",
        workflow: "screenplay",
        retry: { phase: "writing", token: "retry-token" },
      },
      projects: [],
      nodes: [],
      turns: [
        {
          id: "old-production",
          message: "停止全剧制作",
          status: "ready",
          receipt: {
            text: "正在停止全剧制作，已提交的任务将先核对结果。",
            series: {
              id: "old-series",
              status: "stopping",
              total: 10,
              completed: 0,
              credits: 0,
              episodes: [],
            },
          },
        },
      ],
      series: {
        text: "正在停止全剧制作，已提交的任务将先核对结果。",
        series: {
          id: "old-series",
          status: "stopping",
          total: 10,
          completed: 0,
          credits: 0,
          episodes: [],
        },
      },
    };
    await page.route("**/api/creation-agent/conversation**", (route) =>
      route.fulfill({ json: data })
    );
    await page.goto("/creation-conversation.html?project=screenplay-current");

    const panel = page.getByRole("region", { name: "Agent 对话" });
    await expect(panel.getByRole("status")).toContainText("已保存 0/10 集正文");
    await expect(
      page.getByRole("heading", { name: "正在停止全剧制作" })
    ).toHaveCount(0);
    await expect(
      panel.getByRole("button", { name: "确认全剧制作" })
    ).toHaveCount(0);
  });

  test(`${width}px 继续回答仍被截断时，编辑重试取回整段原问题`, async ({
    page,
  }) => {
    await page.setViewportSize({ width, height: 720 });
    const original =
      "讨论开场\n" + "△ 母亲拉着行李箱。\n".repeat(120) + "请分析这场戏";
    await page.route("**/api/creation-agent/conversation**", (route) =>
      route.fulfill({
        json: {
          run: null,
          projects: [],
          nodes: [],
          turns: [
            {
              id: "again",
              status: "failed",
              message: "继续",
              retryMessage: original,
              receipt: {
                text: "主 Agent 回复过长，未能完整返回。原问题已保留。",
              },
            },
          ],
        } satisfies CreationConversation,
      })
    );
    await page.goto("/creation-conversation.html?project=projectA");
    const panel = page.getByRole("region", { name: "Agent 对话" });
    await expect(panel.getByRole("log")).toContainText("回复过长");
    await panel.getByRole("button", { name: "编辑并重试" }).click();
    await expect(panel.getByRole("textbox")).toHaveValue(original);
  });

  test(`${width}px 同项目新建会话、恢复等待、切回原会话并保留草稿`, async ({
    page,
  }) => {
    await page.setViewportSize({ width, height: 720 });
    let session = "";
    let sent = false;
    await page.route("**/api/creation-agent/conversation**", (route) => {
      const request = route.request();
      const url = new URL(request.url());
      expect(
        url.searchParams.get("thread") ?? request.postDataJSON()?.thread
      ).toBe("projectA");
      if (request.method() === "POST") {
        session = request.postDataJSON().sessionId;
        expect(session).toMatch(/^[0-9a-f-]{36}$/);
        sent = true;
        return route.fulfill({ status: 202, json: { id: "accepted" } });
      }
      const current = url.searchParams.get("session");
      return route.fulfill({
        json: {
          run: null,
          projects: [],
          nodes: [],
          sessions: sent ? [{ id: session, label: "请接着说" }] : [],
          turns: !current
            ? [
                {
                  id: "old",
                  status: "failed",
                  message: "接着写大纲",
                  receipt: {
                    text: "主模型回复超时，消息已保留。可点“编辑并重试”重新发送。",
                  },
                },
              ]
            : !sent
              ? []
              : [
                  {
                    id: "slow",
                    activity: "正在结合前面的讨论和作品资料分析…",
                    status: "processing",
                    message: "请接着说",
                    longRunning: true,
                  },
                ],
        } satisfies CreationConversation,
      });
    });
    await page.goto("/creation-conversation.html?project=projectA");
    const panel = page.getByRole("region", { name: "Agent 对话" });
    const draft = panel.getByRole("textbox");
    await panel.getByRole("button", { name: "编辑并重试" }).click();
    await expect(draft).toHaveValue("接着写大纲");
    await panel.getByRole("button", { name: "新建会话" }).click();
    await expect(panel.getByRole("log")).not.toContainText("接着写大纲");
    await expect(draft).toHaveValue("");
    await draft.fill("请接着说");
    await panel.getByRole("button", { name: "发送", exact: true }).click();
    await expect(panel.getByRole("log")).toContainText("无需重复发送");
    await expect(
      panel.getByRole("button", { name: "正在处理…" })
    ).toBeDisabled();
    await page.reload();
    await expect(panel.getByRole("log")).toContainText("无需重复发送");
    await expect(panel.getByRole("log")).toContainText("作品资料分析");
    const select = panel.getByRole("combobox", { name: "切换会话" });
    await select.selectOption("");
    await expect(panel.getByRole("log")).toContainText("主模型回复超时");
    await expect(draft).toHaveValue("接着写大纲");
    await select.selectOption(session);
    await expect(panel.getByRole("log")).toContainText("无需重复发送");
    expect(await panel.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(
      true
    );
  });

  test(`${width}px 创作 Agent 同时提供完整剧本和全剧制作入口`, async ({
    page,
  }) => {
    await page.setViewportSize({ width, height: 860 });
    const data: CreationConversation = {
      run: {
        id: "screenplay-dispatch",
        status: "ready",
        brief: {
          title: "婆婆不卖房",
          requirements: "林桂芳守住自己的房子",
          audience: "中老年女性",
          style: "真人写实",
          aspectRatio: "9:16",
          episodeCount: 10,
          seconds: 60,
        },
        configId: "config",
        modelId: "model",
        error: null,
        writingWorkspaceId: "writing-1",
        workflow: "screenplay",
      },
      projects: [],
      turns: [],
      nodes: [],
    };
    await page.route("**/api/creation-agent/conversation**", (route) =>
      route.fulfill({ json: data })
    );
    await page.goto("/creation-conversation.html");
    await expect(page.getByRole("link", { name: "打开剧本" })).toHaveAttribute(
      "href",
      "/screenplays/writing-1?stage=requirements"
    );
    await openManagement(page);
    await expect(page.locator('a[href$="/series"]')).toHaveCount(0);
    await expect(
      page.getByRole("region", { name: "剧本", exact: true }).getByRole("link")
    ).toHaveCount(1);
  });
}

for (const width of [375, 1440]) {
  test(`${width}px 从片段视频直达本集、切换镜头并在加载失败后重试`, async ({
    page,
  }) => {
    await page.setViewportSize({ width, height: 860 });
    const data: CreationConversation = {
      run: null,
      projects: [],
      turns: [],
      nodes: [
        ...Array.from({ length: 9 }, (_, i) => ({
          id: "asset:" + i,
          type: "asset" as const,
          title: "场景 " + (i + 1),
        })),
        {
          id: "video:1",
          type: "video",
          episode: 1,
          title: "第 1 集视频",
          detail: "18 / 18 个片段可播放",
          href: "/editor/p/video-edit",
          clips: Array.from({ length: 18 }, (_, i) => ({
            order: i + 1,
            url: `/uploads/clip-${i + 1}.mp4`,
          })),
        },
      ],
    };
    await page.route("**/api/creation-agent/conversation**", (route) =>
      route.fulfill({ json: data })
    );
    await page.route("**/uploads/clip-*.mp4", (route) =>
      route.fulfill({ status: 404 })
    );
    await page.goto("/creation-conversation.html?project=p#video:1");
    const stage = page.getByRole("region", { name: "视频", exact: true });
    await expect(stage.getByText("18 / 18 个片段可播放")).toBeInViewport();
    await expect(page.getByRole("region", { name: "Agent 对话" })).toBeHidden();
    const pick = stage.getByRole("combobox", { name: "选择第 1 集片段" });
    await expect(stage.locator("video")).toBeInViewport({ ratio: 0.95 });
    await expect(pick.locator("option")).toHaveCount(18);
    await expect(stage.locator("video")).toHaveAttribute(
      "src",
      "/uploads/clip-1.mp4"
    );
    await pick.selectOption({ label: "第 18 镜" });
    await expect(stage.locator("video")).toHaveAttribute(
      "src",
      "/uploads/clip-18.mp4"
    );
    await expect(
      stage.getByRole("link", { name: "打开第 18 镜" })
    ).toHaveAttribute("href", "/uploads/clip-18.mp4");
    await expect(stage.getByRole("alert")).toContainText("加载失败");
    const retry = page.waitForRequest("**/uploads/clip-18.mp4");
    await stage.getByRole("button", { name: "重试加载" }).click();
    await retry;
    await expect(stage.getByRole("link", { name: "打开剪辑" })).toHaveAttribute(
      "href",
      "/editor/p/video-edit"
    );
  });

  test(`${width}px 只展示需要用户确认的结果，不展示导演和工具记录`, async ({
    page,
  }) => {
    await page.setViewportSize({ width, height: 860 });
    const director = finishDirectorSession(
      createDirectorSession(
        createDirectorRequest({
          requestId: "00000000-0000-4000-8000-000000000001",
          scope: { type: "project", id: "project-1" },
          content: "制作全剧视频",
        })
      ),
      { toolCalls: ["plan_production"] }
    );
    const data: CreationConversation = {
      run: null,
      projects: [],
      nodes: [],
      turns: [
        {
          id: "director-plan",
          message: "制作全剧视频",
          status: "ready",
          director,
          receipt: { text: "制作计划已生成，等待确认。" },
        },
      ],
    };
    await page.route("**/api/creation-agent/conversation**", (route) =>
      route.fulfill({ json: data })
    );
    await page.goto("/creation-conversation.html");
    const panel = page.getByRole("region", { name: "Agent 对话" });
    await expect(
      panel.getByText("制作计划已生成，等待确认。")
    ).toBeInViewport();
    await expect(panel).not.toContainText(
      /总导演|媒体制作|plan_production|处理详情/
    );
  });

  test(`${width}px 制作状态建议沿用对话，保留尚未发送的输入`, async ({
    page,
  }) => {
    await page.setViewportSize({ width, height: 860 });
    const submitted: string[] = [];
    const data: CreationConversation = {
      run: null,
      projects: [],
      nodes: [],
      turns: [
        {
          id: "status",
          message: "查看第十二集片段状态",
          status: "ready",
          receipt: {
            text: "第 12 集已就绪 8 个片段。",
            suggestions: [
              {
                label: "刷新第 12 集制作状态",
                message: "查看第 12 集制作状态",
              },
              {
                label: "打开第 12 集剪辑",
                href: "/editor/episode-12/video-edit",
              },
            ],
          },
        },
      ],
    };
    await page.route("**/api/creation-agent/conversation**", async (route) => {
      if (route.request().method() === "POST") {
        const { message, requestId } = route.request().postDataJSON();
        submitted.push(message);
        data.turns.push({
          id: requestId,
          message,
          status: "ready",
          receipt: { text: "还有 1 个片段正在处理。" },
        });
        return route.fulfill({ status: 202, json: { id: requestId } });
      }
      return route.fulfill({ json: data });
    });
    await page.goto("/creation-conversation.html");
    const panel = page.getByRole("region", { name: "Agent 对话" });
    const input = panel.getByRole("textbox", { name: "输入制作指令" });
    await input.fill("保留这段创作想法");
    await expect(
      panel.getByRole("link", { name: "打开第 12 集剪辑" })
    ).toHaveAttribute("href", "/editor/episode-12/video-edit");
    await panel.getByRole("button", { name: "刷新第 12 集制作状态" }).click();
    await expect(panel.getByText("还有 1 个片段正在处理。")).toBeVisible();
    await expect(input).toHaveValue("保留这段创作想法");
    expect(submitted).toEqual(["查看第 12 集制作状态"]);
  });

  test(`${width}px 钩子复审回执丢失后恢复进度，刷新后读取复审结果`, async ({
    page,
  }) => {
    await page.setViewportSize({ width, height: 860 });
    const run: NonNullable<CreationConversation["run"]> = {
      id: "hook-retry",
      status: "failed",
      brief: {
        title: "屋主拒售",
        requirements: "一位屋主拒绝卖房并追问还款来由",
        audience: "现实向",
        style: "都市写实",
        episodeCount: 2,
        aspectRatio: "9:16",
        seconds: 30,
      },
      configId: "config",
      modelId: "model",
      error: "钩子审核未通过，稿件保留待修：补齐拒售后的触发",
      completedEpisodes: 1,
      retry: { phase: "writing", token: "retry" },
      hookRecovery: "revise",
    };
    let posts = 0;
    let unavailable = false;
    const data: CreationConversation = {
      run,
      turns: [],
      projects: [],
      nodes: [],
    };
    await page.route("**/api/creation-agent/conversation**", async (route) => {
      if (route.request().method() === "POST") {
        posts++;
        const { message, requestId, retryToken } = route
          .request()
          .postDataJSON();
        expect(message).toBe("重试制作");
        expect(retryToken).toBe("retry");
        unavailable = true;
        data.run = { ...run, status: "writing", error: null, retry: undefined };
        data.turns = [
          {
            id: requestId,
            message,
            status: "ready",
            receipt: { text: "已安排按审核意见修订并复审第 2 集。" },
          },
        ];
        return route.abort("failed");
      }
      if (unavailable) return route.abort("failed");
      return route.fulfill({ json: data });
    });
    await page.goto("/creation-conversation.html");
    const panel = page.getByRole("region", { name: "Agent 对话" });
    await panel
      .getByRole("textbox", { name: "输入制作指令" })
      .fill("先保留这段输入");
    await expect(panel.getByText(/本次创作未完成/)).toBeInViewport();
    await expect(panel).not.toContainText("钩子审核未通过");
    await panel.getByRole("button", { name: "查看恢复方式" }).click();
    await expect(
      page.getByText("钩子审核未通过", { exact: false })
    ).toBeVisible();
    await page
      .getByRole("button", { name: "按审核意见修订并复审第 2 集" })
      .click();
    await expect(
      page.getByText("连接中断，暂时无法读取制作状态。")
    ).toBeVisible();
    unavailable = false;
    await page
      .getByRole("button", { name: "重新读取制作状态", exact: true })
      .click();
    await expect(
      page.getByText("连接中断，暂时无法读取制作状态。")
    ).toBeHidden();
    await expect(
      page.getByText("发送回执暂时未收到。", { exact: false })
    ).toBeHidden();
    await returnToChat(page);
    await expect(
      panel.getByRole("textbox", { name: "输入制作指令" })
    ).toHaveValue("先保留这段输入");
    const progress = page.getByRole("region", { name: "后台制作状态" });
    await expect(
      progress.getByText("后台运行中", { exact: true })
    ).toBeVisible();
    await expect(
      progress.getByText("正在按审核意见修订并复审第 2 集")
    ).toBeVisible();
    const retryAt = Date.now() + 60_000;
    data.run = {
      ...run,
      status: "queued",
      error: null,
      retry: undefined,
      hookRecovery: "review",
      hookRetry: {
        round: 2,
        feedback: "promise_payoff 的原镜号、字段或原文摘录无法核对。",
        retryAt,
      },
    };
    await page.reload();
    await expect(panel.getByText(/已排队/)).toBeInViewport();
    await openManagement(page);
    await expect(progress.getByText("后台排队中")).toBeVisible();
    await expect(progress).toContainText("等待重新审核第 2 集原稿");
    await expect(progress).toContainText("自动开始");
    await expect(progress.locator("time")).toHaveAttribute(
      "datetime",
      new Date(retryAt).toISOString()
    );
    await expect(progress).toBeInViewport();
    await progress.getByText("上轮审核意见").click();
    await expect(
      progress.getByText("本集承诺兑现 的原镜号、字段或原文摘录无法核对。")
    ).toBeVisible();
    unavailable = true;
    await expect(progress.getByText("状态暂未更新")).toBeVisible({
      timeout: 10000,
    });
    await expect(progress.locator("time")).toHaveCount(0);
    unavailable = false;
    await expect(progress.getByText("后台排队中")).toBeVisible({
      timeout: 10000,
    });
    data.run = { ...data.run, status: "writing" };
    await expect(progress.getByText("后台运行中")).toBeVisible({
      timeout: 10000,
    });
    await expect(progress).toContainText("正在重新审核第 2 集原稿");
    await expect(progress).toContainText("正在重新核对审核证据与原稿。");
    await expect(
      page.getByRole("button", { name: "按审核意见修订并复审第 2 集" })
    ).toBeHidden();
    data.run = {
      ...run,
      status: "ready",
      error: null,
      retry: undefined,
      hookRecovery: undefined,
      hookReviewedEpisode: 2,
    };
    await expect(progress.getByText("第 2 集已通过钩子复审。")).toBeVisible();
    expect(posts).toBe(1);
  });

  test(`${width}px 恢复对话、后台状态和产物定位`, async ({ page }) => {
    await page.setViewportSize({ width, height: 860 });
    let failed = false;
    let submitted = false;
    let originalRequestId: string;
    let done = false;
    let releaseSubmit!: () => void;
    const submitDelay = new Promise<void>((resolve) => {
      releaseSubmit = resolve;
    });
    const data: CreationConversation = {
      run: null,
      turns: [],
      projects: [],
      nodes: [
        { id: "script", title: "完整剧本", type: "script" },
        {
          id: "asset:a",
          type: "asset",
          title: "桂芳",
          image: "/api/asset-media/card/content",
          detail: "主图已入库",
          href: "/assets/characters?assetId=a",
        },
        {
          id: "asset:b",
          type: "asset",
          title: "钥匙",
          detail: "仅有文字设定，尚未选定主图",
          href: "/asset-creation?assetId=b&kind=prop",
        },
        {
          id: "storyboard:9",
          title: "第 9 集故事板",
          type: "storyboard",
          dependsOn: ["script"],
        },
      ],
    };
    await page.route("**/api/creation-agent/conversation**", async (route) => {
      if (route.request().method() === "POST") {
        const body = route.request().postDataJSON() as {
          requestId: string;
          message: string;
        };
        if (!failed) {
          failed = true;
          originalRequestId = body.requestId;
          return route.abort("failed");
        }
        expect(body.requestId).toBe(originalRequestId);
        await submitDelay;
        submitted = true;
        data.turns = [
          { id: body.requestId, message: body.message, status: "processing" },
        ];
        return route.fulfill({ status: 202, json: { id: body.requestId } });
      }
      if (submitted && done)
        data.turns[0] = {
          ...data.turns[0],
          status: "ready",
          receipt: { text: "第 9 集分镜已保存。", nodeId: "storyboard:9" },
        };
      return route.fulfill({ json: data });
    });
    await page.goto("/creation-conversation.html");
    const panel = page.getByRole("region", { name: "Agent 对话" });
    const input = page.getByRole("textbox", { name: "输入制作指令" });
    if (width > 1000) {
      const canvas = (await page.getByLabel("创作画布").boundingBox())!;
      expect(canvas.x + canvas.width).toBeLessThanOrEqual(
        (await panel.boundingBox())!.x
      );
      await panel.getByRole("button", { name: "取消停靠" }).click();
      const handle = page.getByLabel("拖动对话窗口");
      const start = (await handle.boundingBox())!;
      const before = (await panel.boundingBox())!;
      await page.mouse.move(start.x + 20, start.y + 15);
      await page.mouse.down();
      await page.mouse.move(start.x - 175, start.y + 65, { steps: 6 });
      await page.mouse.up();
      expect((await panel.boundingBox())!.x).toBeLessThan(before.x - 120);
      await panel.getByRole("button", { name: "停靠到右侧" }).click();
      await expect(
        panel.getByRole("button", { name: "取消停靠" })
      ).toBeVisible();
    }
    await input.fill("第9集分镜");
    await panel.getByRole("button", { name: "发送", exact: true }).click();
    await expect(panel.getByRole("alert")).toContainText("发送回执暂时未收到");
    await expect(input).toHaveValue("第9集分镜");
    await panel.getByRole("button", { name: "发送", exact: true }).click();
    await expect(
      panel.getByRole("button", { name: "正在发送…" })
    ).toBeDisabled();
    await input.fill("10集");
    releaseSubmit();
    await expect(
      panel.getByRole("button", { name: "正在处理…" })
    ).toBeDisabled();
    await expect(input).toHaveValue("10集");
    await panel.getByRole("button", { name: "收起对话" }).click();
    await expect(panel).toBeHidden();
    await page.reload();
    await expect(panel.getByText("第9集分镜")).toBeVisible();
    done = true;
    await expect(panel.getByText("第 9 集分镜已保存。")).toBeVisible();
    await panel.getByRole("button", { name: "在画布查看" }).click();
    await expect(
      page.getByRole("button", { name: "第 9 集故事板" })
    ).toHaveAttribute("aria-pressed", "true");
    if (width < 768) await expect(panel).toBeHidden();
    await expect(
      page.getByRole("link", { name: "查看素材图片" })
    ).toHaveAttribute("href", "/assets/characters?assetId=a");
    await expect(page.getByRole("img", { name: "桂芳" })).toHaveAttribute(
      "src",
      "/api/asset-media/card/content"
    );
    await expect(
      page.getByRole("link", { name: "打开素材制作" })
    ).toHaveAttribute("href", "/asset-creation?assetId=b&kind=prop");
  });
}

for (const width of [375, 1440]) {
  test(
    width + "px 导演面板可读回未知状态，保留用户草稿并核对原任务",
    async ({ page }) => {
      await page.setViewportSize({ width, height: 860 });
      const { roles } = await import("../../src/lib/director-stages");
      const messages: string[] = [];
      const data: CreationConversation = {
        run: {
          id: "work",
          status: "ready",
          brief: {
            title: "旧表",
            requirements: "修表师把最后一封信交给女儿",
            audience: "都市",
            style: "写实",
            aspectRatio: "9:16",
            episodeCount: 1,
            seconds: 60,
          },
          configId: "config",
          modelId: "model",
          error: null,
        },
        turns: [],
        projects: [],
        nodes: [],
      };
      await page.route(
        "**/api/creation-agent/conversation**",
        async (route) => {
          if (route.request().method() === "POST") {
            const { requestId, message } = route.request().postDataJSON();
            messages.push(message);
            data.turns.push({
              id: requestId,
              message,
              status: "ready",
              receipt: { text: "已读取原任务，尚有一个镜头待核对。" },
            });
            return route.fulfill({ status: 202, json: { id: requestId } });
          }
          return route.fulfill({ json: data });
        }
      );
      await page.route("**/api/assistant/knowledge?**", async (route) => {
        expect(new URL(route.request().url()).searchParams.has("thread")).toBe(
          true
        );
        await route.fulfill({
          json: {
            episodes: [1],
            episode: 1,
            projectId: "one",
            next: "G11",
            conflicts: [],
            knowledge: [],
            reason: "请先核对原任务回执，禁止重复提交",
            stages: Object.entries(roles).map(([id, role]) => ({
              ...role,
              id,
              state: id === "G11" ? "unknown" : "ready",
              affected: [],
            })),
          },
        });
      });
      await page.goto("/creation-conversation.html");
      const panel = page.getByRole("region", { name: "总导演工作台" });
      const draft = page.getByRole("textbox", { name: "输入制作指令" });
      await draft.fill("我还在想这个结尾");
      await openManagement(page);
      await page.getByRole("button", { name: /依据核对/ }).click();
      await expect(panel.getByText(/禁止重复提交/)).toBeVisible();
      const log = page
        .getByRole("region", { name: "Agent 对话" })
        .getByRole("log");
      if (width >= 768)
        expect((await log.boundingBox())?.height).toBeGreaterThan(100);
      await expect(panel.getByRole("button", { name: /确认生成/ })).toHaveCount(
        0
      );
      await panel.getByRole("button", { name: "查看第1集制作状态" }).click();
      await returnToChat(page);
      await expect(page.getByText(/已读取原任务/)).toBeVisible();
      await expect(draft).toHaveValue("我还在想这个结尾");
      expect(messages).toEqual(["查看第1集制作状态"]);
    }
  );
}

for (const width of [375, 900, 1440]) {
  test(`${width}px 长回复从开头读，旧制作报错和技术面板不占用对话，切换模型不发送草稿`, async ({
    page,
  }) => {
    await page.setViewportSize({ width, height: width === 375 ? 667 : 768 });
    const prompt = "先只给我分集大纲和剧情逻辑核对清单。".repeat(90);
    const data: CreationConversation = {
      run: {
        id: "long-review",
        status: "ready",
        brief: {
          title: "创作样例",
          requirements: "核对剧情",
          audience: "都市",
          style: "写实",
          aspectRatio: "9:16",
          episodeCount: 3,
          seconds: 60,
        },
        configId: "config",
        modelId: "model",
        error: null,
        hookReviewedEpisode: 1,
        result: {
          screenplayId: "script",
          storyboardId: "storyboard",
          episodes: [],
        },
      },
      series: {
        text: "全剧制作暂停。第2镜（3 秒）Muse 单次支持 4–30 秒，请调整目标时长。".repeat(
          9
        ),
        series: {
          id: "old-plan",
          total: 1,
          completed: 0,
          credits: 9,
          status: "blocked",
          assetPlanSummary: "素材提取 Agent 已核对 4 项候选",
          episodes: [],
        },
      },
      turns: [
        {
          id: "old",
          status: "ready",
          message: "上次讨论",
          receipt: {
            text: "仅列方案，未改稿、提交制作或扣费。\nG8 分镜导演与场记 · 受阻。scene-4/S1 对白需要 2400ms。",
          },
        },
        {
          id: "new",
          status: "ready",
          message: prompt,
          receipt: {
            text:
              "本轮仅讨论，未改动作品或提交制作。\n## G2｜三集大纲\n\n- **第一集**\n- 第二集\n- 第三集\n\n" +
              "请核对原稿中的信息。".repeat(150) +
              "\n\n最后一项",
          },
        },
      ],
      projects: [],
      nodes: [
        {
          id: "video:1",
          title: "片段",
          type: "video",
          episode: 1,
          clips: [{ order: 1, url: "/test.mp4" }],
        },
      ],
    };
    let posts = 0;
    await page.route("**/api/creation-agent/conversation**", (route) => {
      if (route.request().method() === "POST") posts++;
      return route.fulfill({ json: data });
    });
    await page.route("**/api/assistant/knowledge?**", (route) =>
      route.fulfill({
        json: {
          episodes: [1],
          episode: 1,
          stages: [],
          next: "G2",
          conflicts: [],
          knowledge: [],
          reason: "待核对的导演依据",
        },
      })
    );
    await page.route("**/api/ai-models/configs", (route) =>
      route.fulfill({
        json: {
          configs: [
            {
              id: "chat",
              testStatus: "SUCCESS",
              provider: { name: "样例模型", category: "LLM", models: [] },
            },
          ],
        },
      })
    );
    await page.goto("/creation-conversation.html");
    const panel = page.getByRole("region", { name: "Agent 对话" });
    const log = panel.getByRole("log");
    const draft = panel.getByRole("textbox", { name: "输入制作指令" });
    await expect(log.getByRole("heading", { name: "三集大纲" })).toBeInViewport(
      { ratio: 1 }
    );
    await expect(log.getByRole("listitem")).toHaveCount(3);
    await expect(log.getByText("最后一项")).not.toBeInViewport();
    expect((await log.boundingBox())!.height).toBeGreaterThan(
      width === 375 ? 500 : 350
    );
    expect(
      await panel
        .getByRole("heading", { name: "Agent 对话" })
        .evaluate((el) => el.scrollWidth <= el.clientWidth + 1)
    ).toBe(true);
    await draft.fill("暂不发送的草稿");
    await log.evaluate((el) => (el.scrollTop = 0));
    const message = log.getByText(prompt);
    const preview = (await message.boundingBox())!.height;
    await log.getByRole("button", { name: "展开原文" }).click();
    expect((await message.boundingBox())!.height).toBeGreaterThan(preview * 3);
    await log.getByRole("button", { name: "收起原文" }).click();
    await expect(panel).not.toContainText(
      /导演|G2｜|G8|scene-|Muse|全剧成片|提取依据|素材提取|制作管理|制作详情|制作工具|处理详情|钩子复审|默认对话模型/
    );
    await expect(panel.getByRole("region")).toHaveCount(0);
    await expect(draft).toBeInViewport({ ratio: 1 });
    await openManagement(page);
    const management = page.getByRole("region", { name: "更多设置" });
    const summary = management.getByText("全剧成片进度", { exact: true });
    const progress = management.getByRole("region", { name: "全剧成片进度" });
    await expect(progress).toBeHidden();
    await summary.click();
    await expect(progress).toContainText("Muse 单次支持");
    await expect(progress).toContainText("素材提取 Agent");
    await summary.click();
    await expect(progress).toBeHidden();
    await management.getByRole("button", { name: "默认对话模型" }).click();
    const model = management.getByRole("button", { name: /样例模型/ });
    await model.click();
    await returnToChat(page);
    await expect(draft).toHaveValue("暂不发送的草稿");
    expect(posts).toBe(0);
    expect(
      await panel.evaluate((el) => el.scrollWidth <= el.clientWidth + 1)
    ).toBe(true);
    await log.evaluate((el) => (el.scrollTop = 125));
    data.run!.status = "writing";
    await expect(panel.getByText("正在创作第 1 集…")).toBeVisible({
      timeout: 8000,
    });
    expect(await log.evaluate((el) => el.scrollTop)).toBe(125);
    await expect(progress).toBeHidden();
    await page.reload();
    await expect(
      log.getByRole("heading", { name: "三集大纲" })
    ).toBeInViewport();
    await expect(page.getByText("每集一个 MP4", { exact: true })).toHaveCount(
      0
    );
    await expect(
      page.getByRole("button", { name: "更多设置" })
    ).toHaveAttribute("aria-expanded", "false");
  });
}

for (const width of [375, 1440]) {
  test(`${width}px 连续剧本刷新能看到审读、失败恢复和20集正文入口`, async ({
    page,
  }) => {
    await page.setViewportSize({ width, height: 800 });
    const data: CreationConversation = {
      run: {
        id: "serial",
        brief: {
          title: "她的门",
          episodeCount: 20,
          seconds: 75,
          secondsRange: { min: 60, max: 90 },
          requirements: "在餐桌边和家人把话说开",
          style: "现实",
          aspectRatio: "9:16",
          audience: "家庭",
        },
        workflow: "screenplay",
        serialProgress: "正在逐集复审修订稿",
        completedEpisodes: 20,
        writingWorkspaceId: "writing-1",
        status: "writing",
        configId: "cfg",
        modelId: "model",
        error: null,
      },
      projects: [],
      nodes: [],
      turns: [],
    };
    const sent: string[] = [];
    await page.route("**/api/creation-agent/conversation**", async (route) => {
      if (route.request().method() === "POST") {
        const { message, requestId } = route.request().postDataJSON();
        sent.push(message);
        data.run = {
          ...data.run!,
          requirementsState: "reviewing",
          serialReview: undefined,
          serialProgress: "正在审核故事需求。",
        };
        data.turns = [
          {
            id: requestId,
            message,
            status: "ready",
            receipt: { text: "正在审核故事需求。" },
          },
        ];
        return route.fulfill({ json: { id: requestId } });
      }
      return route.fulfill({ json: data });
    });
    await page.goto("/creation-conversation.html");
    const log = page.getByRole("log");
    await expect(log).toContainText("正在逐集复审修订稿");
    await expect(log).toContainText("每集建议 60–90 秒，可按剧情调整");
    await expect(log).not.toContainText("第 21 集");
    data.run = {
      ...data.run!,
      status: "failed",
      error: "审读缺集，已保存正文。",
      retry: { phase: "writing", token: "key" },
    };
    await page.reload();
    await expect(
      log.getByRole("button", { name: "继续剧本创作" })
    ).toBeInViewport();
    await expect(log).toContainText("审读缺集");
    await expect(log).toContainText("每集建议 60–90 秒");
    data.run = {
      ...data.run,
      status: "ready",
      serialProgress: "20 集重组稿已完成逐集审读，待作者确认。",
      requirementsState: "confirm",
      serialReview: {
        total: 90,
        ratings: [
          {
            label: "故事完整性",
            score: 9,
            episode: 20,
            quote: "母亲：我来开门。",
            related: { episode: 1, line: 2, quote: "△母亲关上门。" },
            reason: "关门和重开门形成回收。",
          },
        ],
        items: [{ episode: 1, verdict: "房门引发争执", quote: "她推开房门。" }],
        sources: [{ title: "观众调查", url: "https://example.org/study" }],
      },
      error: null,
      retry: undefined,
    };
    await page.reload();
    await expect(log).toContainText("已保存 20/20 集正文");
    const confirm = log.getByRole("button", { name: "确认并继续" });
    await expect(confirm).toBeInViewport();
    await expect(log).toContainText("也可以直接回复“确认”");
    await log.getByText("查看候选稿审读 · 90/100").click();
    await log.getByText("故事完整性 · 9/10").click();
    await expect(log).toContainText("母亲：我来开门。");
    await expect(log.getByText(/△母亲关上门/)).toBeVisible();
    await log.getByText("逐集意见与原文").click();
    await expect(log.getByText(/房门引发争执/)).toBeVisible();
    await log.getByText("受众研究来源").click();
    await expect(log.getByRole("link", { name: "观众调查" })).toHaveAttribute(
      "href",
      "https://example.org/study"
    );
    await expect(
      page.getByRole("link", { name: "阅读完整剧本" })
    ).toHaveAttribute("href", "/screenplays/writing-1?stage=script");
    expect(await log.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(
      true
    );
    await confirm.click();
    const waiting = log.getByRole("button", { name: "正在审核故事需求…" });
    await expect(waiting).toBeDisabled();
    await page.reload();
    await expect(waiting).toHaveAttribute("aria-busy", "true");
    await expect(log).not.toContainText("待作者确认");
    expect(sent).toEqual(["确认并继续"]);
    data.run = {
      ...data.run!,
      requirementsState: "blocked",
      serialProgress: "故事需求还需修改。集数冲突。",
    };
    data.turns = [];
    await page.reload();
    await expect(log).toContainText("集数冲突");
    await expect(
      log.getByRole("link", { name: "查看需求审核意见" })
    ).toHaveAttribute("href", "/screenplays/writing-1?stage=requirements");
    await expect(confirm).toHaveCount(0);
    data.run = {
      ...data.run,
      requirementsState: "confirmed",
      serialProgress: "故事需求基准已经确认。",
    };
    await page.reload();
    await expect(
      log.getByRole("button", { name: "生成故事骨架" })
    ).toBeEnabled();
    expect(sent).toHaveLength(1);
  });
}

for (const width of [375, 1440]) {
  test(`${width}px 主 Agent 提问后由作者选择提交，支持自填、重试和刷新`, async ({
    page,
  }) => {
    await page.setViewportSize({ width, height: 810 });
    const prompt = {
      id: "55a4166b-9e1b-427b-a463-0586089633fe",
      status: "ready" as const,
      message: "不确定的选项要问我",
      receipt: {
        text: "先定方向。" + "无需重写原稿。".repeat(180),
        questions: [
          {
            question: "主线选哪条？",
            options: [
              "守住房子",
              {
                label: "追回退休金",
                description: "从家庭开支引出冲突",
                recommended: true,
              },
            ],
          },
          { question: "用什么结局？", options: ["各自生活", "全家和解"] },
        ],
      },
    };
    const data: CreationConversation = {
      projects: [],
      nodes: [],
      run: null,
      turns: [prompt],
    };
    const posts: {
      message: string;
      requestId: string;
      choiceReply: { turnId: string; answers: (number | string)[] };
    }[] = [];
    await page.route("**/api/creation-agent/conversation**", (route) => {
      const request = route.request();
      if (request.method() === "POST") {
        const body = request.postDataJSON();
        posts.push(body);
        if (posts.length === 1)
          return route.fulfill({
            status: 409,
            json: { error: "连接不稳定，请重新提交选择" },
          });
        data.turns.push({
          id: body.requestId,
          status: "processing",
          message: body.message,
          choiceReply: body.choiceReply,
        });
        return route.fulfill({ status: 202, json: { id: "ok" } });
      }
      return route.fulfill({ json: data });
    });
    await page.goto("/creation-conversation.html?project=projectA");
    const panel = page.getByRole("region", { name: "Agent 对话" });
    const submit = panel.getByRole("button", { name: "提交选择", exact: true });
    await expect(submit).toBeDisabled();
    await expect(
      panel.getByText("主线选哪条？", { exact: true })
    ).toBeInViewport();
    await expect(panel.getByText("推荐", { exact: true })).toBeVisible();
    await expect(panel.getByText("从家庭开支引出冲突")).toBeVisible();
    await expect(panel.getByRole("radio", { checked: true })).toHaveCount(0);
    await panel.getByRole("radio", { name: "追回退休金" }).check();
    await expect(submit).toBeDisabled();
    await panel
      .getByRole("group", { name: "用什么结局？" })
      .getByRole("radio", { name: "自己填写" })
      .check();
    const custom = panel.getByRole("textbox", { name: "用什么结局？" });
    await custom.fill("母亲开店，儿女分家");
    await expect(submit).toBeEnabled();
    expect(posts).toHaveLength(0);
    await page.reload();
    await expect(custom).toHaveValue("母亲开店，儿女分家");
    await submit.click();
    await expect(
      panel.getByText("连接不稳定，请重新提交选择").first()
    ).toBeVisible();
    await expect(custom).toHaveValue("母亲开店，儿女分家");
    await submit.click();
    const busy = panel.getByRole("button", { name: "正在处理选择…" });
    await expect(busy).toBeDisabled();
    await page.reload();
    await expect(busy).toBeDisabled();
    expect(posts).toHaveLength(2);
    expect(posts[1]).toEqual(posts[0]);
    expect(posts[1].choiceReply).toEqual({
      turnId: prompt.id,
      answers: [1, "母亲开店，儿女分家"],
    });
    expect(posts[1].message).toContain("主线选哪条？ 追回退休金");
    expect(await panel.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(
      true
    );
    data.turns[1] = {
      ...data.turns[1],
      status: "ready",
      receipt: { text: "已按选择整理主线。" },
    };
    await page.reload();
    await expect(panel.getByText("已按选择整理主线。")).toBeVisible();
    await expect(panel.getByRole("radio")).toHaveCount(0);
    await expect(panel.getByText(/母亲开店，儿女分家/)).toBeVisible();
  });
}

for (const width of [375, 1440]) {
  test(`${width}px 弹性时长提醒在刷新后可展开，不提示强制返修`, async ({
    page,
  }) => {
    await page.setViewportSize({ width, height: 800 });
    const data: CreationConversation = {
      run: {
        id: "timing",
        brief: {
          title: "她的门",
          episodeCount: 10,
          seconds: 75,
          secondsRange: { min: 60, max: 90 },
          requirements: "她回家取回钥匙。",
          style: "现实",
          aspectRatio: "9:16",
          audience: "家庭",
        },
        status: "writing",
        completedEpisodes: 1,
        configId: "config",
        modelId: "model",
        error: null,
        timingNotes: [
          "第 1 集镜头合计 75 秒，口播估计约 111 秒。制作前请试读并核对镜头长度，可按需要延长或拆镜。",
        ],
      },
      projects: [],
      nodes: [],
      turns: [],
    };
    await page.route("**/api/creation-agent/conversation**", (route) =>
      route.fulfill({ json: data })
    );
    await page.goto("/creation-conversation.html");
    const log = page.getByRole("log");
    await expect(log).toContainText("每集建议 60–90 秒");
    await page.reload();
    await log.getByText("查看 1 集制作前的时长提醒").click();
    await expect(
      log.getByText(/镜头合计 75 秒.*口播估计约 111 秒/)
    ).toBeVisible();
    await expect(log).not.toContainText("必须返修");
    expect(await log.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(
      true
    );
  });
}

for (const width of [375, 1440]) {
  test(`${width}px 片段核价从旧画板中断接续，刷新不重发，确认前不写入`, async ({
    page,
  }) => {
    await page.setViewportSize({ width, height: 850 });
    const data: CreationConversation = {
      run: null,
      projects: [],
      nodes: [],
      turns: [
        {
          id: "prior",
          message: "继续做这集",
          status: "ready",
          receipt: { text: "片段尚未关联参考图。", prepareVideo: true },
        },
      ],
    };
    const calls: string[] = [];
    await page.route("**/api/creation-agent/conversation**", async (route) => {
      if (route.request().method() === "POST") {
        const body = route.request().postDataJSON();
        expect(body.quoteTurnId).toBe("prior");
        calls.push(body.control);
        data.turns.push({
          id: body.requestId,
          status: "processing",
          message: body.message,
        });
        return route.fulfill({ json: { id: body.requestId } });
      }
      return route.fulfill({ json: data });
    });
    await page.goto("/creation-conversation.html");
    const log = page.getByRole("log");
    await log
      .getByRole("button", { name: "核对第 1 集参考图并核价" })
      .click({ timeout: 5000 });
    const waiting = log.getByRole("button", { name: "正在核对参考图和费用…" });
    await expect(waiting).toBeDisabled();
    await page.reload();
    await expect(waiting).toBeDisabled();
    Object.assign(data.turns.at(-1)!, {
      status: "ready",
      receipt: {
        text: "候选图已变化，请重新核对。未扣费。",
        prepareVideo: true,
      },
    });
    await expect(log).toContainText("未扣费");
    await expect(
      log.getByRole("button", { name: "核对第 1 集参考图并核价" })
    ).toBeEnabled();
    expect(calls).toEqual(["prepare_video"]);
  });

  test(`${width}px 本集参考图约束独立于视频报价，刷新保持关联和扣费状态`, async ({
    page,
  }) => {
    await page.setViewportSize({ width, height: 850 });
    const data: CreationConversation = {
      run: null,
      projects: [],
      nodes: [],
      turns: [
        {
          id: "source",
          message: "把这集拍出来",
          status: "ready",
          receipt: {
            text: "请核对参考图，本轮没有扣费。",
            pending: {
              command: "export",
              episode: 1,
              episodeAssetHash: "assets",
            },
            episodeImages: [
              {
                name: "周敏",
                image: "/api/asset-media/demo/content",
                purpose: "主参考",
              },
            ],
          },
        },
      ],
    };
    const calls: string[] = [];
    await page.route("**/api/asset-media/demo/content", (route) =>
      route.fulfill({
        contentType: "image/svg+xml",
        body: '<svg xmlns="http://www.w3.org/2000/svg" width="12" height="12"><rect width="12" height="12"/></svg>',
      })
    );
    await page.route("**/api/creation-agent/conversation**", async (route) => {
      if (route.request().method() === "POST") {
        const body = route.request().postDataJSON();
        expect(body.quoteTurnId).toBe(data.turns.at(-1)!.id);
        calls.push(body.control);
        data.turns.push({
          id: body.requestId,
          status: "processing",
          message: body.message,
        });
        return route.fulfill({ json: { id: body.requestId } });
      }
      return route.fulfill({ json: data });
    });
    await page.goto("/creation-conversation.html");
    const log = page.getByRole("log");
    await expect(log.getByRole("img", { name: "周敏" })).toBeVisible();
    await expect(log.getByText(/确认生成本集视频/)).toHaveCount(0);
    await log.getByRole("button", { name: /确认主图及用途/ }).click();
    await expect(
      log.getByRole("button", { name: "正在关联本集参考图…" })
    ).toBeDisabled();
    await page.reload();
    await expect(
      log.getByRole("button", { name: "正在关联本集参考图…" })
    ).toBeDisabled();
    Object.assign(data.turns.at(-1)!, {
      status: "ready",
      receipt: {
        text: "已关联周敏",
        pending: {
          command: "export",
          episode: 1,
          budget: 30,
          episodeVideoHash: "quote",
        },
      },
    });
    await page.reload();
    await log
      .getByRole("button", { name: "确认生成本集视频 · 最多 30 积分" })
      .click();
    await expect(
      log.getByRole("button", { name: "正在提交本集视频…" })
    ).toBeDisabled();
    Object.assign(data.turns.at(-1)!, {
      status: "ready",
      receipt: { text: "参考图已变更，请重新核对，未扣费。" },
    });
    await page.reload();
    await expect(log).toContainText("参考图已变更");
    await expect(
      log.getByRole("button", { name: /确认生成本集视频/ })
    ).toHaveCount(0);
    expect(calls).toEqual(["confirm_episode_assets", "confirm_quote"]);
  });
}

for (const width of [375, 1440]) {
  test(
    width + "px 分镜上限按作品保存并单集确认，失败保留选择",
    async ({ page }) => {
      await page.setViewportSize({ width, height: 870 });
      const turnId = "c33a9ac4-8338-48ca-9ec4-8e52d18b2298";
      const data: CreationConversation = {
        run: {
          id: "clip-run",
          status: "ready",
          workflow: "screenplay",
          brief: {
            title: "相逢",
            requirements: "再见故友",
            audience: "家庭",
            style: "真人",
            aspectRatio: "9:16",
            episodeCount: 3,
            seconds: 75,
          },
          configId: "config",
          modelId: "model",
          error: null,
        },
        nodes: [],
        projects: [],
        turns: [],
      };
      let posts = 0,
        saves = 0;
      await page.route(
        "**/api/creation-agent/conversation**",
        async (route) => {
          const request = route.request();
          if (request.method() === "PATCH") {
            saves++;
            expect(request.postDataJSON()).toEqual({
              runId: "clip-run",
              clipSec: 25,
              previous: 15,
            });
            if (saves === 1)
              return route.fulfill({
                status: 409,
                json: { error: "保存失败，请重试" },
              });
            data.run!.clipSec = 25;
            return route.fulfill({ json: { clipSec: 25 } });
          }
          if (request.method() === "POST") {
            posts++;
            const body = request.postDataJSON();
            expect(body.clipSelection).toEqual({ turnId, clipSec: 30 });
            expect(body.quoteTurnId).toBeUndefined();
            data.turns.push({
              id: body.requestId,
              status: "processing",
              message: body.message,
              activity: "正在设计第 2 集的机位和切点…",
              storyboardEpisode: 2,
            });
            return route.fulfill({ status: 202, json: { id: "accepted" } });
          }
          return route.fulfill({ json: data });
        }
      );
      await page.goto("/creation-conversation.html?project=clip-run");
      // 就在作品名下面，选了就保存，没存上回到原来的。
      const limit = page.getByLabel("每段视频最长");
      await limit.selectOption("25");
      await expect(page.getByText("保存失败，请重试")).toBeVisible();
      await expect(limit).toHaveValue("15");
      await limit.selectOption("25");
      await expect(page.getByText("已保存，下次拆分镜时用。")).toBeVisible();
      await expect(limit).toHaveValue("25");
      data.turns = [
        {
          id: turnId,
          message: "第二集拆个分镜吧",
          status: "ready",
          receipt: {
            text: "每个生成段最长安排多少秒？",
            clipQuestion: { episode: 2, suggested: 25, sourceId: "rev" },
          },
        },
      ];
      await page.reload();
      const one = page.getByLabel("第 2 集每段视频最长");
      await expect(one).toHaveValue("25");
      await one.selectOption("30");
      await page
        .getByRole("button", { name: "按此上限生成第 2 集分镜" })
        .click();
      await expect.poll(() => posts).toBe(1);
      await page.reload();
      await expect(page.getByRole("log")).toContainText("机位和切点");
      await expect(
        page.getByRole("button", { name: "正在制作分镜…" })
      ).toBeDisabled();
      expect(posts).toBe(1);
      expect(data.run?.clipSec).toBe(25);
      expect(
        await page.evaluate(
          () => document.documentElement.scrollWidth <= innerWidth
        )
      ).toBe(true);
    }
  );
}

for (const width of [375, 1440]) {
  test(`${width}px 讨论稿直接存到画布，拒绝后可重试，刷新恢复保存状态`, async ({
    page,
  }) => {
    await page.setViewportSize({ width, height: 812 });
    const key = "1".repeat(64);
    let posts = 0;
    const data: CreationConversation = {
      nodes: [],
      projects: [],
      run: null,
      turns: [
        {
          id: "source",
          message: "写好单集",
          status: "ready",
          receipt: { text: "剧本正文和人物表。" },
        },
      ],
      canvasDraft: { key, turnId: "source", title: "雪夜", assets: 3 },
    };
    await page.route("**/api/creation-agent/conversation**", async (route) => {
      const req = route.request();
      if (req.method() === "POST") {
        posts++;
        const body = req.postDataJSON();
        expect(body).toMatchObject({
          control: "save_canvas",
          draftKey: key,
          thread: "new-snow",
        });
        if (posts === 1)
          return route.fulfill({
            status: 409,
            json: { error: "请核对讨论稿件后重试。" },
          });
        data.turns.push({
          id: body.requestId,
          message: body.message,
          status: "processing",
          activity: "正在核对讨论稿并保存到画布…",
        });
        return route.fulfill({ status: 202, json: { id: body.requestId } });
      }
      return route.fulfill({ json: data });
    });
    await page.goto("/creation-conversation.html?project=new-snow");
    const button = page.getByRole("button", {
      name: "保存剧本和文字档案到画布",
    });
    await expect(page.getByText(/雪夜.*3 项文字档案/)).toBeVisible();
    const box = page.getByRole("textbox", { name: "输入制作指令" });
    await box.fill("下一步先别出图");
    await button.click();
    await expect(page.getByRole("alert")).toContainText("请核对讨论稿件后重试");
    await expect(box).toHaveValue("下一步先别出图");
    await button.click();
    const pending = page.getByRole("button", {
      name: "正在保存剧本和文字档案…",
    });
    await expect(pending).toBeDisabled();
    await page.reload();
    await expect(pending).toHaveAttribute("aria-busy", "true");
    expect(posts).toBe(2);
    delete data.canvasDraft;
    Object.assign(data.turns.at(-1)!, {
      status: "ready",
      receipt: { text: "已保存 1 集正文和 3 项文字档案。", nodeId: "script" },
    });
    data.nodes = [
      {
        type: "script",
        title: "完整剧本",
        id: "script",
        detail: "1 集正文",
        href: "/screenplays/one?stage=script",
      },
    ];
    await expect(
      page.getByText("已保存 1 集正文和 3 项文字档案。")
    ).toBeVisible({ timeout: 12000 });
    await expect(pending).toHaveCount(0);
    await page.getByRole("button", { name: "在画布查看" }).click();
    await expect(page.getByRole("region", { name: "创作画布" })).toContainText(
      "完整剧本"
    );
  });
}

for (const width of [375, 1440])
  test(
    width + "px 原会话审核提示不被后续讨论遮住，提问、等待和修订都留在 Agent",
    async ({ page }) => {
      await page.setViewportSize({ width, height: 800 });
      const request = {
        action: "ask" as const,
        runId: "project",
        workspaceId: "draft",
        version: 17,
        revisionId: "rev",
        reviewId: "review",
      };
      const data: CreationConversation = {
        nodes: [],
        projects: [],
        run: null,
        turns: [
          {
            status: "ready",
            message: "我想了解节奏",
            id: "turn",
            receipt: { text: "交流意见".repeat(500) },
          },
        ],
        writingNotice: {
          title: "骨架与人物等你选择",
          text: "缺少行动依据",
          issues: [
            {
              label: "请你决定",
              message: "缺少行动依据",
              suggestion: "请确定动机",
            },
            { label: "制作时核对", message: "确认道具" },
          ],
          request,
        },
      };
      let posts = 0;
      let finish!: () => void;
      const wait = new Promise<void>((r) => {
        finish = r;
      });
      await page.route(
        "**/api/creation-agent/conversation**",
        async (route) => {
          if (route.request().method() === "POST") {
            posts++;
            expect(route.request().postDataJSON().writingRequest).toEqual(
              request
            );
            await wait;
            return route.fulfill({
              status: 409,
              json: { error: "审核已更新，请重新核对" },
            });
          }
          return route.fulfill({ json: data });
        }
      );
      await page.goto("/creation-conversation.html");
      const card = page.getByRole("region", { name: "剧本进度与选择" });
      const ask = card.getByRole("button", { name: "让创作 Agent 提问" });
      await expect(card).toBeInViewport();
      await expect(ask).toBeInViewport();
      await expect(card).toContainText("缺少行动依据");
      await card.getByText("查看审核详情").click();
      await expect(card.getByText("请确定动机")).toBeVisible();
      await expect(card).toContainText("制作时核对");
      await page.getByRole("button", { name: "收起对话" }).click();
      await page
        .getByRole("button", { name: /与 Agent 对话.*等你选择/ })
        .click();
      const draft = page.getByLabel("输入制作指令");
      await draft.fill("保留我的草稿");
      await ask.click();
      await expect(
        card.getByRole("button", { name: "正在请创作 Agent 提问…" })
      ).toBeDisabled();
      finish();
      await expect(page.getByRole("alert")).toContainText("审核已更新");
      await expect(draft).toHaveValue("保留我的草稿");
      data.writingNotice = {
        title: "正在复审骨架与人物候选",
        text: "候选已保存，原稿保留。",
        running: true,
      };
      await page.reload();
      await expect(
        card.getByRole("button", { name: /正在复审/ })
      ).toBeDisabled();
      await expect(draft).toBeInViewport();
      expect(posts).toBe(1);
    }
  );

for (const width of [375, 1440])
  test(
    width +
      "px 全剧规划回执未知时由创作 Agent 核对，刷新不重发，允许重试后接着写",
    async ({ page }) => {
      await page.setViewportSize({ width, height: 812 });
      const base = {
        runId: "project",
        workspaceId: "draft",
        version: 24,
        jobId: "plan-job",
      };
      const data: CreationConversation = {
        nodes: [],
        projects: [],
        run: null,
        turns: [
          {
            status: "ready",
            message: "接着写",
            id: "turn",
            receipt: { text: "保留原稿" },
          },
        ],
        writingNotice: {
          title: "生成全剧规划 · 结果待核对",
          text: "没有收到完整规划。",
          request: { ...base, action: "allow_retry" },
          stop: { ...base, action: "stop_unknown" },
          call: {
            model: "writing-model",
            submittedAt: "2026-12-26T02:11:44Z",
            budgetUnits: 1,
          },
        },
      };
      const posts: string[] = [];
      let finish!: () => void;
      const wait = new Promise<void>((r) => {
        finish = r;
      });
      await page.route("**/api/**", async (route) => {
        const req = route.request();
        if (req.method() === "POST") {
          posts.push(new URL(req.url()).pathname);
          const input = req.postDataJSON();
          expect(input.writingRequest).toEqual(data.writingNotice!.request);
          if (posts.length === 1)
            return route.fulfill({
              status: 409,
              json: { error: "核对未完成，请重试" },
            });
          await wait;
          data.turns.push({
            id: input.requestId,
            status: "ready",
            message: input.message,
            receipt: { text: "已提交剧本写作任务。" },
          });
          data.writingNotice = {
            title: "生成全剧规划",
            text: "正在重新生成全剧规划",
          };
          return route.fulfill({ status: 202, json: { id: input.requestId } });
        }
        if (req.url().includes("/api/creation-agent/conversation"))
          return route.fulfill({ json: data });
        return route.continue();
      });
      await page.goto("/creation-conversation.html");
      const panel = page.getByRole("region", { name: "剧本进度与选择" });
      const allow = panel.getByRole("button", { name: "允许重试" });
      const stop = panel.getByRole("button", { name: "保留记录并停止" });
      await expect(panel).toContainText("writing-model", { timeout: 3000 });
      await page.reload();
      await expect(panel).toContainText("可能重复计费");
      await expect(allow).toBeEnabled();
      await expect(stop).toBeEnabled();
      expect(posts).toEqual([]);
      await allow.click();
      await expect(page.getByText("核对未完成，请重试")).toBeVisible();
      await allow.click();
      await expect(
        panel.getByRole("button", { name: "正在重试…" })
      ).toBeDisabled();
      await expect(stop).toBeDisabled();
      finish();
      await expect(panel).toContainText("正在重新生成全剧规划");
      await expect(allow).toHaveCount(0);
      await page.reload();
      await expect(panel).toContainText("正在重新生成全剧规划");
      expect(posts).toEqual(Array(2).fill("/api/creation-agent/conversation"));
    }
  );

for (const reuse of [false, true])
  for (const width of [375, 1440])
    test(
      width +
        (reuse ? "px 复用已返回稿" : "px") +
        " 正文修订被拒后在创作 Agent 重修并复审，刷新不重发",
      async ({ page }) => {
        await page.setViewportSize({ width, height: 812 });
        const request = {
          action: reuse ? ("reuse_script" as const) : ("retry_script" as const),
          runId: "run",
          workspaceId: "ws",
          version: 49,
          jobId: "failed",
          candidateId: "bad",
          reviewId: "review",
          revisionId: "original",
        };
        const data: CreationConversation = {
          nodes: [],
          projects: [],
          run: null,
          turns: [
            {
              id: "prior",
              status: "ready",
              message: "继续剧本",
              receipt: { text: "原稿已保留" },
            },
          ],
          writingNotice: {
            title: reuse ? "已有修订稿通过校验" : "正文修订未通过校验",
            text: reuse
              ? "第 8 稿已通过校验，保存不重写，复审使用 1 次文字调用。"
              : "原稿已保留。按当前审核重修，校验通过后保存新版并复审，随后按已有预算继续。重修和复审各用 1 次文字调用。",
            issues: [
              { label: "未通过", message: "本次上限1980字词" },
              { label: "未通过", message: "口播上限198秒" },
            ],
            request,
          },
        };
        let posts = 0,
          finish!: () => void;
        const wait = new Promise<void>((resolve) => {
          finish = resolve;
        });
        await page.route("**/api/**", async (route) => {
          const req = route.request();
          if (req.method() === "POST") {
            posts++;
            const input = req.postDataJSON();
            expect(input.writingRequest).toEqual(request);
            await wait;
            data.turns.push({
              id: input.requestId,
              status: "ready",
              message: input.message,
              receipt: { text: "正在修订正文" },
            });
            data.writingNotice = {
              running: true,
              title: reuse ? "正在核验已返回的正文" : "正在修订正文",
              text: "原稿已保留",
            };
            return route.fulfill({
              status: 202,
              json: { id: input.requestId },
            });
          }
          if (req.url().includes("/api/creation-agent/conversation"))
            return route.fulfill({ json: data });
          return route.continue();
        });
        await page.goto("/creation-conversation.html");
        const panel = page.getByRole("region", { name: "剧本进度与选择" });
        const action = panel.getByRole("button", {
          name: "继续",
          exact: true,
        });
        await expect(action).toBeEnabled();
        await expect(action).toBeInViewport({ ratio: 1 });
        await panel.getByRole("button", { name: "查看审核详情" }).click();
        await expect(panel).toContainText("1980字词");
        await expect(panel).toContainText("198秒");
        await page.reload();
        await expect(action).toBeEnabled();
        expect(posts).toBe(0);
        await action.click();
        await expect(
          panel.getByRole("button", {
            name: "正在继续…",
          })
        ).toBeDisabled();
        finish();
        await expect(
          panel.getByRole("button", {
            name: reuse ? "正在核验已返回的正文…" : "正在修订正文…",
          })
        ).toBeDisabled();
        await page.reload();
        await expect(
          panel.getByRole("button", {
            name: reuse ? "正在核验已返回的正文…" : "正在修订正文…",
          })
        ).toBeDisabled();
        data.writingNotice = {
          running: true,
          title: "正在审核正文",
          text: "新版正文已保存，正在复审。原稿保留在历史中。",
        };
        await page.reload();
        await expect(panel).toContainText("新版正文已保存");
        await expect(action).toHaveCount(0);
        expect(posts).toBe(1);
      }
    );

for (const width of [375, 1440])
  test(
    width + "px 创作 Agent 恢复已返回审核报告，刷新不重发，终审单独委托",
    async ({ page }) => {
      await page.setViewportSize({ width, height: 812 });
      const request = {
        action: "recover_review" as const,
        runId: "run",
        workspaceId: "ws",
        version: 67,
        jobId: "failed",
        revisionId: "current",
      };
      const data: CreationConversation = {
        nodes: [],
        projects: [],
        run: null,
        turns: [
          {
            id: "prior",
            status: "ready",
            message: "继续剧本",
            receipt: { text: "当前稿件已保留" },
          },
        ],
        writingNotice: {
          title: "正文审核报告可恢复",
          text: "已核对当前稿和上次回执，结论为“通过”。恢复只保存报告，不改稿、不发起新调用。",
          issues: [{ label: "读演时核对", message: "带动作核实口播时长" }],
          request,
        },
      };
      let posts = 0,
        finish!: () => void;
      const wait = new Promise<void>((resolve) => {
        finish = resolve;
      });
      await page.route("**/api/**", async (route) => {
        const req = route.request();
        if (req.method() === "POST") {
          posts++;
          const input = req.postDataJSON();
          expect(input.writingRequest).toEqual(request);
          await wait;
          data.turns.push({
            id: input.requestId,
            status: "ready",
            message: input.message,
            receipt: { text: "已恢复审核报告，本次未调用模型。" },
          });
          data.writingNotice = {
            title: "正文审核通过，待全剧终审",
            text: "已保存正文和审核报告。全剧终审另用 1 次文字调用。",
            request: {
              action: "final_review",
              runId: "run",
              workspaceId: "ws",
              version: 68,
              revisionId: "current",
              reviewId: "restored",
            },
          };
          return route.fulfill({ status: 202, json: { id: input.requestId } });
        }
        if (req.url().includes("/api/creation-agent/conversation"))
          return route.fulfill({ json: data });
        return route.continue();
      });
      await page.goto("/creation-conversation.html");
      const panel = page.getByRole("region", { name: "剧本进度与选择" });
      const button = (name: string) => panel.getByRole("button", { name });
      const restore = panel.getByRole("button", { name: "继续", exact: true });
      await expect(panel).toContainText("接下来保存已返回的审核报告");
      await expect(restore).toBeInViewport({ ratio: 1 });
      await expect(panel).toContainText("不使用文字调用");
      await expect(panel).not.toContainText("文字模型可能计费");
      await button("查看审核详情").click();
      await expect(panel).toContainText("带动作核实口播时长");
      await page.reload();
      await expect(restore).toBeEnabled();
      expect(posts).toBe(0);
      await restore.click();
      await expect(button("正在继续…")).toBeDisabled();
      finish();
      await expect(restore).toBeEnabled();
      await expect(panel).toContainText("接下来检查全剧");
      await expect(panel).toContainText("全剧终审另用 1 次文字调用");
      await page.reload();
      await expect(restore).toBeEnabled();
      await expect(panel).toContainText("接下来检查全剧");
      await expect(panel).not.toContainText("接下来保存已返回");
      expect(posts).toBe(1);
    }
  );

for (const width of [375, 1440])
  test(
    width + "px 分镜中断保留上限和已核对分段，确认才续接，刷新不重发",
    async ({ page }) => {
      await page.setViewportSize({ width, height: 850 });
      const turnId = "db7a0732-607b-4d9d-b281-dbafbbffc000";
      const data: CreationConversation = {
        run: null,
        projects: [],
        nodes: [],
        turns: [
          {
            id: turnId,
            status: "failed",
            message: "这集每个生成段最多 30 秒，按这个上限生成分镜。",
            receipt: {
              text: "第 1 集第 2/5 场分镜未完成。已保留 1 个通过核对的分段。沿用 30 秒上限将核验后接续，调整上限会重新设计整集。新生成的分镜会调用文字模型，可能计费。不提交视频。",
              clipQuestion: { episode: 1, suggested: 30, sourceId: "current" },
            },
          },
        ],
      };
      let posts = 0,
        finish!: () => void;
      const wait = new Promise<void>((resolve) => {
        finish = resolve;
      });
      await page.route(
        "**/api/creation-agent/conversation**",
        async (route) => {
          const req = route.request();
          if (req.method() === "POST") {
            posts++;
            const input = req.postDataJSON();
            expect(input.clipSelection).toEqual({ turnId, clipSec: 30 });
            expect(input.resumeParts).toBeUndefined();
            await wait;
            data.turns.push({
              id: input.requestId,
              message: input.message,
              clipSelection: input.clipSelection,
              status: "processing",
              activity: "正在设计第 1 集第 2/5 场的机位和切点，已核对 9 镜…",
              storyboardEpisode: 1,
            });
            return route.fulfill({
              status: 202,
              json: { id: input.requestId },
            });
          }
          return route.fulfill({ json: data });
        }
      );
      await page.goto("/creation-conversation.html");
      const log = page.getByRole("log");
      await expect(log).toContainText("可能计费");
      await expect(log.getByRole("button", { name: "编辑并重试" })).toHaveCount(
        0
      );
      await page.reload();
      await expect(page.getByLabel("第 1 集每段视频最长")).toHaveValue("30");
      const button = page.getByRole("button", {
        name: "按此上限生成第 1 集分镜",
      });
      await expect(button).toBeEnabled();
      expect(posts).toBe(0);
      await button.click();
      await expect(
        page.getByRole("button", { name: "正在生成第 1 集分镜…" })
      ).toBeDisabled();
      finish();
      await expect(log).toContainText("已核对 9 镜");
      await page.reload();
      await expect(
        page.getByRole("button", { name: "正在制作分镜…" })
      ).toBeDisabled();
      expect(posts).toBe(1);
    }
  );

for (const width of [375, 1440])
  test(
    width + "px 分镜中断用量待核对，确认后按原稿续接，刷新不重发",
    async ({ page }) => {
      await page.setViewportSize({ width, height: 850 });
      const turnId = "db7a0732-607b-4d9d-b281-dbafbbffc003";
      const data = {
        run: null,
        projects: [],
        nodes: [],
        turns: [
          {
            id: turnId,
            status: "failed",
            message: "生成分镜",
            receipt: {
              text: "调用结果待核对。已保留 5 个通过核对的分段，共 44 镜。",
              clipQuestion: {
                episode: 1,
                suggested: 30,
                sourceId: "current",
                confirmUsage: true,
                retained: 44,
              },
            },
          },
        ],
      };
      let posts = 0;
      await page.route(
        "**/api/creation-agent/conversation**",
        async (route) => {
          if (route.request().method() === "POST") {
            posts++;
            expect(route.request().postDataJSON().clipSelection).toEqual({
              turnId,
              clipSec: 30,
              usageChecked: true,
            });
            return route.fulfill({ status: 202, json: { id: "accepted" } });
          }
          return route.fulfill({ json: data });
        }
      );
      await page.goto("/creation-conversation.html");
      const button = page.getByRole("button", { name: "接续第 1 集分镜" });
      await expect(button).toBeDisabled();
      const check = page.getByRole("checkbox", {
        name: /已核对上次调用和用量/,
      });
      await check.check();
      await expect(button).toBeEnabled();
      await page.getByLabel("第 1 集每段视频最长").selectOption("15");
      await expect(
        page.getByRole("button", { name: "重新生成第 1 集分镜" })
      ).toBeVisible();
      await expect(page.getByRole("log")).toContainText(
        "不会复用已核对的 44 镜"
      );
      await page.reload();
      await expect(button).toBeDisabled();
      expect(posts).toBe(0);
      await check.check();
      await button.click();
      await expect.poll(() => posts).toBe(1);
    }
  );

for (const width of [375, 1440])
  test(
    width + "px Muse 九镜自动复核后只确认报价，刷新不重发",
    async ({ page }) => {
      await page.setViewportSize({ width, height: 840 });
      const data: CreationConversation = {
        run: null,
        nodes: [],
        projects: [],
        turns: [
          {
            id: "previous",
            message: "接着做视频",
            status: "ready",
            receipt: { text: "首场核对中断。", prepareVideo: true },
          },
        ],
      };
      const posts: string[] = [];
      await page.route(
        "**/api/creation-agent/conversation**",
        async (route) => {
          const request = route.request();
          if (request.method() === "POST") {
            const body = request.postDataJSON();
            posts.push(body.control);
            data.turns.push({
              id: body.requestId,
              message: body.message,
              status: "processing",
            });
            return route.fulfill({ status: 202, json: { id: body.requestId } });
          }
          return route.fulfill({ json: data });
        }
      );
      await page.goto("/creation-conversation.html");
      const log = page.getByRole("log");
      await log
        .getByRole("button", { name: "核对第 1 集参考图并核价" })
        .click();
      await expect(
        log.getByRole("button", { name: "正在核对参考图和费用…" })
      ).toBeDisabled();
      await page.reload();
      await expect(
        log.getByRole("button", { name: "正在核对参考图和费用…" })
      ).toBeDisabled();
      Object.assign(data.turns[1], {
        status: "ready",
        receipt: {
          text: "1-1 的 9 镜已通过复核，沿用现有素材。",
          musePilot: [
            {
              seconds: 6,
              shots: [
                {
                  id: "1-1/S4",
                  mode: "A",
                  prompt: "孙丽画内对白，王建国、王秀兰闭口",
                  directorMs: 4777,
                  generationMs: 5800,
                  editMs: 4777,
                },
              ],
            },
          ],
          pending: {
            command: "video",
            episodeVideoHash: "verified",
            budget: 90,
          },
        },
      });
      await page.reload();
      await expect(
        log.getByRole("button", { name: "确认生成 1-1 九镜 · 最多 90 积分" })
      ).toBeEnabled();
      await log.getByText("查看 1-1 九镜提示词与时长").click();
      await log.getByText(/1-1\/S4 · 模式 A/).click();
      await expect(log).toContainText("孙丽画内对白，王建国、王秀兰闭口");
      await expect(log).toContainText("本段请求 6 秒");
      await expect(log).not.toContainText(/自动补齐固定服装|costume_reference/);
      expect(posts).toEqual(["prepare_video"]);
    }
  );

for (const width of [375, 1440])
  test(
    width + "px Muse 失败的九镜退款后可在原会话重新报价，刷新不重试",
    async ({ page }) => {
      await page.setViewportSize({ width, height: 840 });
      const data: CreationConversation = {
        run: null,
        nodes: [],
        projects: [],
        turns: [
          {
            id: "failed",
            message: "出片了吗",
            status: "ready",
            receipt: {
              text: "8 段均在提交 Muse 前失败。已退回 90 积分。",
              prepareVideo: true,
              museRetry: true,
            },
          },
        ],
      };
      const posts: string[] = [];
      await page.route(
        "**/api/creation-agent/conversation**",
        async (route) => {
          const req = route.request();
          if (req.method() === "POST") {
            const body = req.postDataJSON();
            posts.push(body.control);
            data.turns.push({
              id: body.requestId,
              message: body.message,
              status: "processing",
            });
            return route.fulfill({ status: 202, json: { id: body.requestId } });
          }
          return route.fulfill({ json: data });
        }
      );
      await page.goto("/creation-conversation.html");
      const log = page.getByRole("log");
      await expect(log).toContainText("已退回 90 积分");
      await log.getByRole("button", { name: "重新报价 1-1 九镜" }).click();
      await expect(
        log.getByRole("button", { name: "正在核对参考图和费用…" })
      ).toBeDisabled();
      await expect.poll(() => posts.length).toBe(1);
      Object.assign(data.turns[1], {
        status: "ready",
        receipt: {
          text: "已重新报价。",
          museRetry: true,
          pending: {
            command: "video",
            episodeVideoHash: "reverified",
            budget: 90,
          },
        },
      });
      await page.reload();
      const button = log.getByRole("button", {
        name: "确认重试 1-1 九镜 · 最多 90 积分",
      });
      await expect(button).toBeEnabled();
      expect(posts).toEqual(["prepare_video"]);
      await button.click();
      await expect
        .poll(() => posts)
        .toEqual(["prepare_video", "confirm_quote"]);
      await page.reload();
      expect(posts).toHaveLength(2);
    }
  );

for (const width of [375, 1440])
  test(
    width + "px Muse 停止后重排只预览，恢复等待和缺图反馈",
    async ({ page }) => {
      await page.setViewportSize({ width, height: 840 });
      const data: CreationConversation = {
        run: null,
        nodes: [],
        projects: [],
        turns: [
          {
            id: "stopped",
            message: "上次那批呢",
            status: "ready",
            receipt: {
              text: "已停止，已退回 90 积分。",
              offerMusePerformance: true,
            },
          },
        ],
      };
      const posts: string[] = [];
      await page.route(
        "**/api/creation-agent/conversation**",
        async (route) => {
          const req = route.request();
          if (req.method() === "POST") {
            const body = req.postDataJSON();
            posts.push(body.control + "/" + body.quoteTurnId);
            data.turns.push({
              id: body.requestId,
              message: body.message,
              status: "processing",
            });
            return route.fulfill({ status: 202, json: { id: body.requestId } });
          }
          return route.fulfill({ json: data });
        }
      );
      await page.goto("/creation-conversation.html");
      const log = page.getByRole("log");
      await log
        .getByRole("button", { name: "重新编排 1-1 九镜 · 仅预览" })
        .click();
      const loading = log.getByRole("button", { name: "正在重排 1-1 九镜…" });
      await expect(loading).toBeDisabled();
      await expect
        .poll(() => posts)
        .toEqual(["preview_muse_performance/stopped"]);
      await page.reload();
      await expect(loading).toBeDisabled();
      Object.assign(data.turns[1], {
        status: "ready",
        receipt: {
          text: "仅预览，未提交视频。",
          offerMusePerformance: true,
          musePerformance: {
            missingProps: [
              {
                instanceId: "bill",
                name: "缴费单",
                shots: ["1-1/S3"],
                required: true,
              },
            ],
            segments: [
              {
                taskId: "task",
                seconds: 8,
                reason: "先完成动作，再接对白",
                prompt: "孙丽画内对白，王建国闭口",
                references: [],
                shots: [
                  {
                    shotId: "1-1/S4",
                    director: { intent: "原始导演意图" },
                    mode: "A",
                    directorStartMs: 7200,
                    directorMs: 4777,
                    generationStartMs: 9000,
                    durationMs: 5800,
                    editStartMs: 7200,
                    editMs: 5800,
                    referenceSlots: [],
                    riskTags: [],
                    speech: [
                      {
                        id: "one",
                        speakerName: "孙丽",
                        startMs: 2250,
                        endMs: 7450,
                      },
                    ],
                    checks: [
                      {
                        field: "prop_reference",
                        status: "PENDING",
                        reason: "缴费单参考图未绑定",
                      },
                    ],
                  },
                ],
              },
            ],
          },
        },
      });
      await page.reload();
      await expect(log).toContainText("待补已核准的参考图");
      await log.getByText("第 1 段 · S4 · 8 秒").click();
      await log.getByText("查看本段 Muse 提示词与对白时间").click();
      await expect(log.getByText("孙丽画内对白，王建国闭口")).toBeVisible();
      await log.getByText("1-1/S4 · 模式 A · 待核对").click();
      await expect(log.getByText("段内发声 2.25–7.45 秒 · 孙丽")).toBeVisible();
      await log.getByText("对照原导演分镜").click();
      await expect(log.getByText("原始导演意图")).toBeVisible();
      await expect(
        log.getByRole("button", { name: /确认生成|确认重试|重新报价/ })
      ).toHaveCount(0);
      expect(posts).toHaveLength(1);
    }
  );

for (const width of [375, 1440])
  test(
    width + "px Muse 从历史查询核对道具，图片失败拦截，刷新等候且不提交视频",
    async ({ page }) => {
      await page.setViewportSize({ width, height: 840 });
      const key = "d".repeat(64);
      const data: CreationConversation = {
        run: null,
        projects: [],
        nodes: [],
        turns: [
          {
            id: "old",
            message: "分段和关联都好了么",
            status: "ready",
            receipt: {
              text: "沿用 v6，分段预览已完成，共 5 段。视频已停止。",
              musePropKey: key,
              offerMusePerformance: true,
              musePerformance: {
                version: "muse-v2.1",
                submissionAuthorized: false,
                directorMs: 25909,
                generationMs: 35000,
                editMs: 29082,
                missingProps: [
                  {
                    instanceId: "bill",
                    name: "缴费单",
                    required: true,
                    shots: ["1-1/S1", "1-1/S3"],
                  },
                ],
                segments: [],
              },
              episodeImages: [
                {
                  name: "缴费单",
                  image: "/api/asset-media/bill/content",
                  purpose: "道具主参考",
                },
              ],
            },
          },
        ],
      };
      const posts: string[] = [];
      let broken = true;
      await page.route("**/api/asset-media/bill/content", (route) =>
        broken
          ? route.fulfill({ status: 404 })
          : route.fulfill({
              contentType: "image/svg+xml",
              body: '<svg xmlns="http://www.w3.org/2000/svg" width="20" height="20"><rect width="20" height="16"/></svg>',
            })
      );
      await page.route(
        "**/api/creation-agent/conversation**",
        async (route) => {
          const req = route.request();
          if (req.method() === "POST") {
            const body = req.postDataJSON();
            expect(body).toMatchObject({
              control: "confirm_muse_props",
              quoteTurnId: "old",
              musePropKey: key,
            });
            expect(body).not.toHaveProperty("retryToken");
            posts.push(body.control);
            data.turns.push({
              id: body.requestId,
              message: body.message,
              status: "processing",
            });
            return route.fulfill({ status: 202, json: { id: body.requestId } });
          }
          return route.fulfill({ json: data });
        }
      );
      await page.goto("/creation-conversation.html");
      const log = page.getByRole("log");
      const button = log.getByRole("button", { name: /确认道具主图及用途/ });
      await expect(log).toContainText("候选图加载失败");
      await expect(button).toBeDisabled();
      broken = false;
      await page.reload();
      await expect(
        log.getByRole("img", { name: "缴费单候选图" })
      ).toBeVisible();
      await expect(button).toBeEnabled();
      expect(posts).toEqual([]);
      await button.click();
      const loading = log.getByRole("button", {
        name: "正在核对并关联道具图…",
      });
      await expect(loading).toBeDisabled();
      await page.reload();
      await expect(loading).toBeDisabled();
      await expect(
        log.getByRole("button", { name: /重新编排/ })
      ).toBeDisabled();
      Object.assign(data.turns[1], {
        status: "ready",
        receipt: {
          text: "已确认道具主图和用途，并关联至本场预览。未提交视频。",
        },
      });
      await page.reload();
      await expect(log).toContainText("并关联至本场预览");
      await expect(
        log.getByRole("button", { name: /确认生成|确认重试|重新报价|确认道具/ })
      ).toHaveCount(0);
      expect(posts).toEqual(["confirm_muse_props"]);
    }
  );

for (const width of [375, 1440]) {
  test(`${width}px 导演汇报独立显示，之前未回答的选择仍能提交`, async ({
    page,
  }) => {
    await page.setViewportSize({ width, height: 812 });
    const data: CreationConversation = {
      projects: [],
      nodes: [],
      run: null,
      turns: [
        {
          id: "55a4166b-9e1b-427b-a463-0586089633fe",
          message: "讨论人物",
          status: "ready",
          receipt: {
            text: "先定人物。",
            questions: [
              { question: "先读谁的戏？", options: ["姐姐", "妹妹"] },
            ],
          },
        },
        {
          id: "director-wake:test",
          role: "director",
          message: "",
          status: "ready",
          receipt: { text: "全剧已通过终审。最该读第1场。" },
        },
      ],
    };
    await page.route("**/api/creation-agent/conversation**", (route) =>
      route.fulfill({ json: data })
    );
    await page.goto("/creation-conversation.html?project=projectA");
    const panel = page.getByRole("region", { name: "Agent 对话" });
    await expect(panel.getByText("导演 · 写作汇报")).toBeVisible();
    await expect(panel).toContainText("全剧已通过终审");
    await panel.getByRole("radio", { name: "姐姐" }).check();
    await expect(
      panel.getByRole("button", { name: "提交选择", exact: true })
    ).toBeEnabled();
  });
}

for (const width of [375, 1440]) {
  test(`${width}px 实时需求卡进入视口才登记版本，默认会话不传空编号`, async ({
    page,
  }) => {
    await page.setViewportSize({ width, height: 812 });
    const seen: unknown[] = [];
    const data: CreationConversation = {
      projects: [],
      nodes: [],
      run: null,
      turns: [],
      writingNotice: {
        title: "核对本版需求",
        text: "姐妹在旧表店重逢。",
        request: {
          action: "confirm_brief",
          runId: "projectA",
          workspaceId: "workspaceA",
          version: 3,
          revisionId: "revisionA",
        },
      },
    };
    await page.route("**/api/creation-agent/conversation**", (route) => {
      if (route.request().method() === "PATCH") {
        seen.push(route.request().postDataJSON());
        return route.fulfill({ json: { saved: true } });
      }
      return route.fulfill({ json: data });
    });
    await page.goto("/creation-conversation.html?project=projectA");
    await expect(
      page.getByRole("button", { name: "按这版写到终审" })
    ).toBeInViewport();
    await expect
      .poll(() => seen)
      .toEqual([{ thread: "projectA", revisionId: "revisionA" }]);
  });
}

for (const width of [375, 1440]) {
  test(
    width + "px 文字服务故障后原话重试，方案确认后只发一次写作请求",
    async ({ page }) => {
      await page.setViewportSize({ width, height: 850 });
      const message = "给爸妈看一场两分钟的家庭风波，靠动作讲。";
      const data: CreationConversation = {
        run: null,
        projects: [],
        nodes: [],
        turns: [
          {
            id: "error",
            message,
            status: "failed",
            receipt: {
              text: "文字模型请求被限流。原消息已保留，请点“重试”。",
              retryDecision: true,
            },
          },
        ],
      };
      const sent: {
        message: string;
        proposalTurnId?: string;
        requestId: string;
      }[] = [];
      await page.route("**/api/creation-agent/conversation**", (route) => {
        const req = route.request();
        if (req.method() === "POST") {
          const body = req.postDataJSON();
          sent.push(body);
          data.turns.push({
            id: body.requestId,
            message: body.message,
            status: "processing",
          });
          return route.fulfill({ status: 202, json: { id: body.requestId } });
        }
        return route.fulfill({ json: data });
      });
      await page.goto("/creation-conversation.html?project=new-test");
      const log = page.getByRole("log");
      await log.getByRole("button", { name: "重试", exact: true }).click();
      await expect(
        log.getByRole("button", { name: "正在重试…" })
      ).toBeDisabled();
      expect(sent[0].message).toBe(message);
      data.turns[1] = {
        ...data.turns[1],
        status: "ready",
        receipt: {
          text: "《旧表》母亲把旧表从垃圾桶里捡了回来。",
          storyProposal: true,
        },
      };
      await page.reload();
      await expect(
        log.getByRole("button", { name: "重试", exact: true })
      ).toHaveCount(0);
      await log
        .getByRole("button", { name: "按这个写成剧本", exact: true })
        .click();
      await expect(
        log.getByRole("button", { name: "正在提交剧本写作…" })
      ).toBeDisabled();
      await page.reload();
      await expect(
        log.getByRole("button", { name: "正在提交剧本写作…" })
      ).toBeDisabled();
      expect(sent).toHaveLength(2);
      expect(sent[1]).toMatchObject({
        message: "按这个写成剧本",
        proposalTurnId: sent[0].requestId,
      });
      data.turns[2] = {
        ...data.turns[2],
        status: "ready",
        receipt: { text: "已提交剧本写作。", writingJobId: "job" },
      };
      await page.reload();
      await expect(log).toContainText("已提交剧本写作");
      await expect(
        log.getByRole("button", { name: "按这个写成剧本" })
      ).toHaveCount(0);
    }
  );
}

import { craftStory } from "../../tests/fixtures/screenplay-craft";
for (const width of [375, 1440])
  test("方案方向修改与开写分开 " + width, async ({ page }) => {
    await page.setViewportSize({ width, height: 850 });
    const data: CreationConversation = {
      run: null,
      projects: [],
      nodes: [],
      turns: [
        {
          id: "old",
          message: "讲个故事",
          status: "ready",
          receipt: {
            storyProposal: true,
            text: "《夜班车》母女重逢",
            story: craftStory,
          },
        },
      ],
    };
    const sent: Record<string, unknown>[] = [];
    await page.route("**/api/creation-agent/conversation**", (route) => {
      if (route.request().method() === "POST") {
        const body = route.request().postDataJSON();
        sent.push(body);
        data.turns.push({
          id: body.requestId,
          message: body.message,
          proposalAngle: body.proposalAngle,
          proposalTurnId: body.proposalTurnId,
          status: "processing",
        });
        return route.fulfill({ status: 202, json: { id: body.requestId } });
      }
      return route.fulfill({ json: data });
    });
    await page.goto("/creation-conversation.html?project=new-test");
    const log = page.getByRole("log");
    await log.getByRole("button", { name: "调整故事方向" }).click();
    await log.getByLabel("看点", { exact: true }).fill("一起上车");
    await log.getByLabel("避开", { exact: true }).fill("说教、旁白");
    await expect(
      log.getByRole("button", { name: "按这个写成剧本" })
    ).toBeDisabled();
    await log
      .getByRole("button", { name: "更新故事方案", exact: true })
      .click();
    await expect(
      log.getByRole("button", { name: "正在更新故事方案…" })
    ).toBeDisabled();
    await page.reload();
    await expect(
      log.getByRole("button", { name: "正在更新故事方案…" })
    ).toBeDisabled();
    expect(sent).toHaveLength(1);
    expect(sent[0]).toMatchObject({
      proposalTurnId: "old",
      proposalAngle: {
        payoff: ["一起上车"],
        avoid: ["说教", "旁白"],
        source: "author",
      },
    });
    data.turns[1] = {
      ...data.turns[1],
      status: "ready",
      receipt: {
        storyProposal: true,
        text: "两个人上了夜班车",
        story: { ...craftStory, angle: data.turns[1].proposalAngle },
      },
    };
    await page.reload();
    await expect(log.getByText("一起上车", { exact: true })).toBeVisible();
    await log.getByRole("button", { name: "按这个写成剧本" }).click();
    await expect.poll(() => sent.length).toBe(2);
    expect(sent[1].proposalTurnId).toBe(sent[0].requestId);
    expect(sent[1]).not.toHaveProperty("proposalAngle");
  });

for (const width of [375, 1440])
  test("选方向不自动开写 " + width, async ({ page }) => {
    await page.setViewportSize({ width, height: 850 });
    const other = { ...craftStory, title: "回家", ending: "两个人都下了车" };
    const data: CreationConversation = {
      run: null,
      projects: [],
      nodes: [],
      turns: [
        {
          id: "ideas",
          message: "来两个方向",
          status: "ready",
          receipt: {
            storyProposal: true,
            text: "两种方向",
            storyOptions: [craftStory, other],
          },
        },
      ],
    };
    const sent: Record<string, unknown>[] = [];
    await page.route("**/api/creation-agent/conversation**", (route) => {
      if (route.request().method() === "POST") {
        const body = route.request().postDataJSON();
        sent.push(body);
        data.turns.push({
          id: body.requestId,
          message: body.message,
          proposalNumber: body.proposalNumber,
          proposalTurnId: body.proposalTurnId,
          status: "ready",
          receipt: {
            storyProposal: true,
            text: "《回家》重新相约",
            story: other,
          },
        });
        return route.fulfill({ status: 202, json: { id: body.requestId } });
      }
      return route.fulfill({ json: data });
    });
    await page.goto("/creation-conversation.html?project=new-test");
    const log = page.getByRole("log");
    await expect(
      log.getByRole("button", { name: "按这个写成剧本" })
    ).toHaveCount(0);
    await log.getByRole("button", { name: "选择方向 2《回家》" }).click();
    await expect(
      log.getByRole("button", { name: "按这个写成剧本" })
    ).toBeEnabled();
    expect(sent).toHaveLength(1);
    expect(sent[0]).toMatchObject({
      proposalNumber: 2,
      proposalTurnId: "ideas",
    });
  });

for (const width of [375, 1440]) {
  test(`${width}px 有分镜后只有一条进度和一个主按钮，左右不重复`, async ({
    page,
  }) => {
    await page.setViewportSize({ width, height: 800 });
    const ask = "准备第 1 集的参考图，先报价";
    const data: CreationConversation = {
      run: {
        id: "red-bag",
        brief: {
          title: "米缸里的红袋",
          episodeCount: 1,
          seconds: 120,
          requirements: "婆婆把红袋藏进米缸。",
          style: "写实",
          aspectRatio: "9:16",
          audience: "家庭",
        },
        workflow: "screenplay",
        status: "ready",
        configId: "cfg",
        modelId: "model",
        writingWorkspaceId: "writing-1",
        error: null,
      },
      projects: [],
      turns: [],
      nodes: [
        {
          id: "storyboard:1",
          type: "storyboard",
          episode: 1,
          title: "第 1 集分镜",
          detail: "8 场 · 48 镜 · 152 秒",
          href: "/storyboards?board=one&episodeId=1",
        },
      ],
      writingNotice: {
        title: "第 1 集分镜已完成，下一步是参考图",
        text: "还缺 2 张：老太太、红布袋。",
        work: {
          episode: 1,
          total: 1,
          stage: "images",
          missing: ["老太太", "红布袋"],
        },
        options: [
          { label: "出参考图，先报价", hint: "同意后才出图。", message: ask },
          { label: "看第 1 集分镜", hint: "可以逐镜修改。", href: "/x" },
        ],
      },
    };
    const sent: string[] = [];
    await page.route("**/api/creation-agent/conversation**", (route) => {
      if (route.request().method() === "POST") {
        const { message, requestId } = route.request().postDataJSON();
        sent.push(message);
        data.turns.push({
          id: requestId,
          message,
          status: "ready",
          receipt: {
            text: "出图报价 8 积分。",
            pending: { command: "assets" },
          },
        } as CreationConversation["turns"][number]);
      }
      return route.fulfill({ json: data });
    });
    await page.goto("/creation-conversation.html");
    const progress = page.getByRole("region", { name: "作品进度" });
    await expect(progress.locator('[aria-current="step"]')).toContainText(
      "参考图"
    );
    const chat = page.getByRole("region", { name: "Agent 对话" });
    // 手机先看进度和下一步，电脑的对话照常打开。
    await expect(chat).toHaveCount(width < 768 ? 0 : 1);
    const next = page.getByRole("button", { name: "出参考图，先报价" });
    await expect(next).toHaveCount(1);
    await expect(next).toBeInViewport();
    await expect(page.getByRole("region", { name: "视频" })).toContainText(
      "参考图备齐后开始拍"
    );
    await expect(page.locator("body")).not.toContainText(/G\d|主角和画风/);
    await next.click();
    await expect(chat).toContainText("出图报价 8 积分");
    expect(sent).toEqual([ask]);
    // 有报价等作者同意时，刷新后直接打开对话。
    await page.reload();
    await expect(chat).toContainText("出图报价 8 积分");
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth)
    ).toBeLessThanOrEqual(width);
  });
}

for (const width of [375, 1440])
  test(`${width}px 多集作品看各集进度，单独做一集，连着做几集，下载成片`, async ({
    page,
  }) => {
    await page.setViewportSize({ width, height: 800 });
    const row = (
      episode: number,
      stage: NonNullable<
        NonNullable<CreationConversation["writingNotice"]>["episodes"]
      >[number]["stage"],
      more = {}
    ) => ({ episode, stage, title: "夜市", href: "/open/" + episode, ...more });
    const data: CreationConversation = {
      run: {
        id: "lamp",
        brief: {
          title: "修灯人",
          episodeCount: 8,
          seconds: 60,
          requirements: "修灯人重逢。",
          style: "写实",
          aspectRatio: "9:16",
          audience: "家庭",
        },
        workflow: "screenplay",
        status: "ready",
        configId: "cfg",
        modelId: "model",
        writingWorkspaceId: "writing-1",
        error: null,
      },
      projects: [],
      turns: [],
      nodes: [],
      writingNotice: {
        title: "第 2 集参考图已备齐",
        text: "可以开始拍了。",
        work: { episode: 2, total: 8, stage: "ready" },
        options: [],
        episodes: [
          row(1, "done", { film: { url: "/files/1.mp4", changed: true } }),
          row(2, "ready"),
          row(3, "images", { missing: 2 }),
          row(4, "storyboard"),
          row(5, "script", { written: true, scriptReview: "issues" }),
          row(6, "storyboard"),
          row(7, "script"),
          row(8, "script"),
        ],
      },
    };
    const sent: string[] = [];
    await page.route("**/api/creation-agent/conversation**", (route) => {
      if (route.request().method() === "POST") {
        const { message, requestId } = route.request().postDataJSON();
        sent.push(message);
        data.turns.push({
          id: requestId,
          message,
          status: "ready",
          receipt: { text: "好，我来核价。" },
        } as CreationConversation["turns"][number]);
      }
      return route.fulfill({ json: data });
    });
    await page.goto("/creation-conversation.html");
    const list = page.getByRole("region", { name: "各集进度" });
    await expect(list).toContainText("正文已保存 6/8 集");
    await expect(list).toContainText("成片已完成 1/8 集");
    await expect(list).toContainText("正文已审核，意见待处理");
    await expect(list).not.toContainText("还没检查");
    await expect(list.getByRole("listitem")).toHaveCount(6);
    await expect(list.getByRole("listitem").first()).toContainText(
      "成片好了，之后又改过剪辑"
    );
    await expect(
      list.getByRole("link", { name: "下载第 1 集成片" })
    ).toHaveAttribute("href", "/files/1.mp4");
    await expect(
      list.getByRole("link", { name: "第 1 集，看成片" })
    ).toHaveAttribute("href", "/open/1");
    await expect(list).toContainText("还缺 2 张参考图");
    await expect(
      page.getByRole("region", { name: "成片", exact: true })
    ).toContainText("第 1 集成片，之后又改过剪辑");
    await list.getByRole("button", { name: "看全部 8 集" }).click();
    await expect(list.getByRole("listitem")).toHaveCount(8);
    await expect(
      list.getByRole("link", { name: "第 5 集，查看审核意见" })
    ).toBeVisible();
    await expect(
      list.getByRole("link", { name: "第 7 集，看剧本" })
    ).toBeVisible();
    // 第 5 集剧本没定稿，只能连到第 4 集。
    await expect(list.getByLabel("到第几集").getByRole("option")).toHaveText([
      "第 3 集",
      "第 4 集",
    ]);
    await list.getByLabel("到第几集").selectOption("3");
    await expect(list.getByLabel("从第几集").getByRole("option")).toHaveText([
      "第 2 集",
      "第 3 集",
    ]);
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth)
    ).toBeLessThanOrEqual(width);
    await list.getByRole("button", { name: "做到成片，先报总价" }).click();
    await expect(
      page.getByRole("region", { name: "Agent 对话" })
    ).toContainText("好，我来核价");
    expect(sent).toEqual(["把第 2 到 3 集连着做到成片"]);
    if (width < 768)
      await page.getByRole("button", { name: "收起对话" }).click();
    await list.getByRole("button", { name: "把第 4 集做到成片" }).click();
    await expect.poll(() => sent.at(-1)).toBe("把第 4 集一路做到成片");
    // 等第二次提交写入界面，避免刷新时仍恢复为提交中的对话。
    await expect(
      page.getByRole("region", { name: "Agent 对话" })
    ).toContainText("把第 4 集一路做到成片");
    if (width < 768)
      await page.getByRole("button", { name: "收起对话" }).click();
    // 已经在做时不再给这些按钮。
    data.writingNotice!.making = true;
    await page.reload();
    await expect(list).toContainText("已经在按你交代的做");
    await expect(list.getByRole("button", { name: /做到成片/ })).toHaveCount(0);
    await list.getByRole("button", { name: "停下，不再花积分" }).click();
    await expect.poll(() => sent.at(-1)).toBe("先停在这里，不要继续花费");
    data.writingNotice!.making = false;
    data.turns.push({
      id: crypto.randomUUID(),
      status: "processing",
      message: "拆第四集",
      activity: "第 4 集已核对 8 镜",
      storyboardEpisode: 4,
      during: { storyboardEpisode: 4 },
    });
    await page.reload();
    if (width < 768) {
      await expect(page.getByLabel("任务中发消息")).toBeVisible();
      await page.getByRole("button", { name: "收起对话" }).click();
    }
    const active = list.getByRole("listitem").filter({ hasText: "第 4 集" });
    await expect(active).toContainText("正在拆分镜");
    await expect(active).not.toContainText("还没拆分镜");
    await active.getByRole("button", { name: "看第 4 集进度，发消息" }).click();
    await expect(page.getByLabel("任务中发消息")).toBeVisible();
    await expect(page.getByRole("log")).toContainText("第 4 集已核对 8 镜");
  });

for (const width of [375, 1440])
  test(`${width}px 做好成片的集，从更多设置去剪辑页填播放数据`, async ({
    page,
  }) => {
    await page.setViewportSize({ width, height: 800 });
    const data: CreationConversation = {
      run: null,
      projects: [
        { id: "c2", thread: "t2", title: "夜市", episodeCount: 1, ready: true },
        { id: "c1", thread: "t1", title: "夜市", episodeCount: 1, ready: true },
      ],
      turns: [],
      nodes: [],
      writingNotice: {
        title: "第 2 集正在拍",
        text: "拍好会告诉你。",
        work: { episode: 2, total: 3, stage: "shooting" },
        options: [],
        episodes: [
          {
            episode: 1,
            stage: "done",
            title: "夜市",
            href: "/1",
            projectId: "p1",
          },
          {
            episode: 2,
            stage: "shooting",
            title: "夜市",
            href: "/2",
            projectId: "p2",
          },
        ],
      },
    };
    await page.route("**/api/creation-agent/conversation**", (route) =>
      route.fulfill({ json: data })
    );
    await page.goto("/creation-conversation.html");
    await expect(
      page.getByLabel("换一部作品").getByRole("option").nth(1)
    ).toHaveText("夜市，同名第 2 部");
    const close = page.getByRole("button", { name: "收起对话" });
    if (width < 768 && (await close.isVisible())) await close.click();
    await page.getByRole("button", { name: "更多设置" }).click();
    await expect(page.getByRole("link", { name: /^填第 \d+ 集$/ })).toHaveCount(
      1
    );
    await expect(page.getByRole("link", { name: "填第 1 集" })).toHaveAttribute(
      "href",
      "/video-edit/p1?tool=data"
    );
  });

for (const width of [375, 1440])
  test(
    width + "px 跨集衔接只提交本集改稿，刷新后显示复审",
    async ({ page }) => {
      await page.setViewportSize({ width, height: 812 });
      const request = {
        action: "fix" as const,
        runId: "run",
        workspaceId: "ws",
        version: 12,
        revisionId: "beats-1",
        reviewId: "review-1",
      };
      const label = "按建议改第 1 集节拍并继续";
      const data: CreationConversation = {
        nodes: [],
        projects: [],
        run: null,
        turns: [
          {
            status: "ready",
            message: "进展如何",
            id: "turn",
            receipt: { text: "请核对道具交接。" },
          },
        ],
        writingNotice: {
          title: "节拍待核对",
          text: "请补上姐姐递表的动作。",
          options: [
            {
              label,
              hint: "只改这一集，保留原稿。改稿和复审各用 1 次文字调用，通过后接着写。",
              request,
            },
          ],
        },
      };
      const posts: unknown[] = [];
      let submit!: () => void;
      const wait = new Promise<void>((resolve) => {
        submit = resolve;
      });
      await page.route(
        "**/api/creation-agent/conversation**",
        async (route) => {
          if (route.request().method() !== "POST")
            return route.fulfill({ json: data });
          const input = route.request().postDataJSON();
          posts.push(input.writingRequest);
          await wait;
          data.turns.push({
            id: input.requestId,
            status: "ready",
            message: input.message,
            receipt: { text: "已保存新节拍。" },
          });
          data.writingNotice = {
            title: "复审第 1 集节拍",
            running: true,
            text: "正在核对交接动作。",
          };
          return route.fulfill({ status: 202, json: { id: input.requestId } });
        }
      );
      await page.goto("/creation-conversation.html");
      const panel = page.getByRole("region", { name: "剧本进度与选择" });
      const fix = panel.getByRole("button", { name: label });
      await expect(fix).toBeEnabled();
      await expect(panel).toContainText("补上姐姐递表");
      await fix.click();
      await expect(
        panel.getByRole("button", { name: "正在提交修改…" })
      ).toBeDisabled();
      submit();
      await expect(panel).toContainText("复审第 1 集节拍");
      await page.reload();
      await expect(panel).toContainText("复审第 1 集节拍");
      await expect(fix).toHaveCount(0);
      data.writingNotice = {
        title: "节拍待核对",
        text: "两集都要改，请核对交接动作。",
        options: [
          {
            label: "打开剧本核对",
            hint: "请在审核详情核对涉及各集的衔接，修改当前稿后再审核。",
            href: "/screenplays/ws?stage=plan",
          },
        ],
      };
      await page.reload();
      const check = panel.getByRole("link", { name: "打开剧本核对" });
      await expect(check).toBeVisible();
      await expect(check).toHaveAttribute("href", "/screenplays/ws?stage=plan");
      await expect(panel).toContainText("两集都要改");
      await expect(fix).toHaveCount(0);
      await expect(panel.getByText("重新审核并继续")).toHaveCount(0);
      expect(posts).toEqual([request]);
    }
  );

for (const width of [375, 1440])
  for (const pictures of [false, true])
    test(
      width +
        (pictures
          ? "px 复核画面保留本集正文，刷新不重复提交"
          : "px 只写第 2 集保留前集审读，提交和刷新都不扩大范围"),
      async ({ page }) => {
        await page.setViewportSize({ width, height: 812 });
        const label = pictures ? "重新核对第 2 集画面" : "只写第 2 集";
        const running = pictures ? "正在核对第 2 集画面" : "正在写第 2 集";
        const request = {
          action: pictures
            ? ("recheck_pictures" as const)
            : ("write_episode" as const),
          runId: "run",
          workspaceId: "ws",
          version: 12,
          revisionId: pictures ? "script2" : "plan",
          ...(pictures && { reviewId: "report2", jobId: "check2" }),
          episode: 2,
        };
        const data: CreationConversation = {
          nodes: [],
          projects: [],
          run: pictures
            ? {
                id: "lamp",
                brief: {
                  title: "修灯人",
                  episodeCount: 2,
                  seconds: 60,
                  requirements: "修灯人重逢。",
                  style: "写实",
                  aspectRatio: "9:16",
                  audience: "家庭",
                },
                workflow: "screenplay",
                status: "ready",
                configId: "cfg",
                modelId: "model",
                writingWorkspaceId: "writing-1",
                error: null,
              }
            : null,
          turns: [
            {
              status: "ready",
              message: "写到哪了",
              id: "turn",
              receipt: { text: "第一集还需要核对。" },
            },
          ],
          writingNotice: {
            ...(pictures && {
              episodes: [1, 2].map((episode) => ({
                episode,
                stage: "script" as const,
                title: "夜市",
                href: "/screenplays/ws?stage=review&unit=e" + episode,
                written: true,
                scriptReview:
                  episode === 1 ? ("issues" as const) : ("pictures" as const),
              })),
            }),
            title: pictures ? "第 2 集正文画面待复核" : "第 1 集正文审读待修订",
            text: "画面或声音单独审读时有歧义。",
            request: pictures
              ? undefined
              : {
                  action: "resume",
                  runId: "run",
                  workspaceId: "ws",
                  version: 12,
                },
            options: [
              {
                label,
                hint: pictures
                  ? "只用 1 次文字调用，保留正文、主审核和声音审读。"
                  : "保留前集正文、锁定和待核对意见。只在现有文字额度内写这一集并审核，不做全剧终审。",
                request,
              },
            ],
          },
        };
        const posts: unknown[] = [];
        let finish!: () => void;
        const wait = new Promise<void>((resolve) => {
          finish = resolve;
        });
        await page.route(
          "**/api/creation-agent/conversation**",
          async (route) => {
            if (route.request().method() !== "POST")
              return route.fulfill({ json: data });
            const input = route.request().postDataJSON();
            posts.push(input.writingRequest);
            await wait;
            data.turns.push({
              id: input.requestId,
              status: "ready",
              message: input.message,
              receipt: { text: "已提交本集写作。" },
            });
            data.writingNotice = {
              title: running,
              text: pictures ? "正在复核画面。" : "正在写本集分集大纲。",
              running: true,
            };
            return route.fulfill({
              status: 202,
              json: { id: input.requestId },
            });
          }
        );
        await page.goto("/creation-conversation.html");
        const panel = page.getByRole("region", { name: "剧本进度与选择" });
        const single = panel.getByRole("button", { name: label });
        await expect(panel).toContainText(
          pictures ? "只用 1 次文字调用" : "保留前集正文"
        );
        if (pictures) {
          const list = page.getByRole("region", { name: "各集进度" });
          await expect(list).toContainText("正文已保存 2/2 集");
          await expect(list).toContainText("成片已完成 0/2 集");
          await expect(list).toContainText("正文已审核，意见待处理");
          await expect(list).toContainText("正文画面待复核");
          await expect(
            list.getByRole("link", { name: "第 1 集，查看审核意见" })
          ).toHaveAttribute("href", "/screenplays/ws?stage=review&unit=e1");
          expect(posts).toEqual([]);
        }
        await single.click();
        await expect(
          panel.getByRole("button", {
            name: pictures ? "正在提交画面复核…" : "正在提交本集写作…",
          })
        ).toBeDisabled();
        finish();
        await expect(panel).toContainText(running);
        await page.reload();
        await expect(panel).toContainText(running);
        await expect(single).toHaveCount(0);
        data.writingNotice = {
          title: "第 2 集正文已写完并审核",
          stage: "script",
          text: "已保留其他集的稿件和审核意见。全剧终审尚未完成。",
          options: [
            {
              label: "查看本次写好的正文",
              hint: "可在分集写作中核对各集稿件和审核。",
              href: "/screenplays/ws?stage=script&unit=e2",
            },
          ],
        };
        await page.reload();
        await expect(panel).toContainText("全剧终审尚未完成");
        await expect(
          panel.getByRole("link", { name: "查看本次写好的正文" })
        ).toHaveAttribute("href", "/screenplays/ws?stage=script&unit=e2");
        await expect(single).toHaveCount(0);
        if (pictures) {
          data.writingNotice = {
            title: "第 2 集画面复核未完成",
            text: "已保留正文和原审核，请打开本集核对。",
            options: [
              {
                label: "查看第 2 集正文和审核",
                hint: "其他集保持不变。",
                href: "/screenplays/ws?stage=script&unit=e2",
              },
            ],
          };
          await page.reload();
          await expect(panel).toContainText("已保留正文和原审核");
          await expect(
            panel.getByRole("link", { name: "查看第 2 集正文和审核" })
          ).toHaveAttribute("href", "/screenplays/ws?stage=script&unit=e2");
          await expect(single).toHaveCount(0);
        }
        expect(posts).toEqual([request]);
      }
    );

for (const width of [375, 1440]) {
  test(`${width}px 任务中发消息，边问边补充，回复与整集回执各自更新`, async ({
    page,
  }) => {
    await page.setViewportSize({ width, height: 812 });
    const data: CreationConversation = {
      run: null,
      projects: [],
      nodes: [],
      turns: [
        {
          id: "c1f816e0-38fa-4181-9317-4791bfc5654c",
          message: "先做第二集的分镜",
          status: "processing",
          activity: "第 2 集第 1 场，已核对 7 镜",
          storyboardEpisode: 2,
          during: { storyboardEpisode: 2 },
          messages: [],
        },
      ],
    };
    const turn = data.turns[0];
    const messages = turn.messages!;
    const posts: unknown[] = [];
    const session = "84140952-42ba-4aa5-b59d-5ca1aef1f841";
    let release!: () => void;
    const wait = new Promise<void>((resolve) => {
      release = resolve;
    });
    await page.route("**/api/creation-agent/conversation**", async (route) => {
      if (route.request().method() === "GET")
        return route.fulfill({ json: data });
      const body = route.request().postDataJSON();
      posts.push(body);
      if (posts.length === 1) await wait;
      const question = body.during.mode === "ask";
      messages.push({
        id: body.requestId,
        mode: body.during.mode,
        message: body.message,
        state: question ? "answering" : "received",
        text: question ? "正在核对本集审核记录" : "已收到，等下一段",
      });
      return route.fulfill({ status: 202, json: { id: body.requestId } });
    });
    await page.goto(
      "/creation-conversation.html?project=film&session=" + session
    );
    const log = page.getByRole("log");
    const box = page.getByRole("textbox", { name: "任务中发消息" });
    const add = page.getByRole("button", { name: "补充第 2 集后续分镜" });
    const ask = page.getByRole("button", { name: "问导演", exact: true });
    const refresh = page.getByRole("button", { name: "刷新进度", exact: true });
    await expect(log).toContainText("已核对 7 镜");
    await expect(page.getByText("提问只讨论，可能产生文字费用")).toBeVisible();
    turn.activity = "第 2 集第 1 场，已核对 9 镜";
    await refresh.click();
    await expect(log).toContainText("已核对 9 镜");
    expect(posts).toHaveLength(0);
    const question = "前面那集怎么还没过？先别动它。";
    await box.fill(question);
    await ask.click();
    await expect(
      page.getByRole("button", { name: "正在提问…" })
    ).toBeDisabled();
    await expect(add).toBeDisabled();
    release();
    await expect(log).toContainText("正在核对本集审核记录");
    await expect(
      page.getByRole("button", { name: "导演回答中…" })
    ).toBeDisabled();
    const supplement = "后面他俩的手机各拿各的";
    await box.fill(supplement);
    await expect(add).toBeInViewport();
    await add.click();
    await expect(log).toContainText("已收到，等下一段");
    await page.reload();
    await expect(log).toContainText(question);
    await expect(log).toContainText(supplement);
    await expect(box).toHaveValue("");
    const expected = {
      thread: "film",
      sessionId: session,
      requestId: expect.stringMatching(/^[a-f0-9-]{36}$/),
    };
    expect(posts).toEqual([
      {
        ...expected,
        message: question,
        during: { turnId: "c1f816e0-38fa-4181-9317-4791bfc5654c", mode: "ask" },
      },
      {
        ...expected,
        message: supplement,
        during: {
          turnId: "c1f816e0-38fa-4181-9317-4791bfc5654c",
          mode: "supplement",
        },
      },
    ]);
    messages[0].state = "answered";
    messages[0].text = "第 1 集声音和画面各有一条意见，正文未改。";
    messages[1].state = "included";
    messages[1].text = "已带入第 2 集第 1 场第 3 段";
    await expect(log).toContainText(messages[0].text);
    await expect(log).toContainText(messages[1].text);
    await expect(log).toContainText("已核对 9 镜");
    await box.fill("改一下，后面别切特写");
    await add.click();
    await expect(log).toContainText("改一下，后面别切特写");
    await box.fill("上一场也能这么拍吗？");
    await ask.click();
    await expect(log).toContainText("正在核对本集审核记录");
    const unsent = "不要把这个讨论变成新指令";
    await box.fill(unsent);
    turn.status = "ready";
    turn.receipt = { text: "第 2 集分镜已保存。" };
    turn.during = undefined;
    messages[2].state = "unused";
    messages[2].text = "没有新段，本次未带入";
    await expect(log).toContainText(messages[2].text);
    await expect(log).toContainText(turn.receipt.text);
    await expect(box).toHaveCount(0);
    await expect(page.getByLabel("输入制作指令")).toHaveValue("");
    await page.getByText("原任务已结束或切换，查看保留的草稿").click();
    await expect(page.getByText(unsent, { exact: true })).toBeVisible();
    messages[3].state = "answered";
    messages[3].text = "上一场已经核对，原镜头没改。";
    await expect(log).toContainText(messages[3].text);
    await page.reload();
    await expect(log).toContainText(messages[3].text);
    await expect(page.getByLabel("输入制作指令")).toHaveValue("");
    expect(posts).toHaveLength(4);
  });

  test(`${width}px 任务中发消息，失败保留原请求，会话隔离且后台写作仍可对话`, async ({
    page,
  }) => {
    await page.setViewportSize({ width, height: 812 });
    const data: CreationConversation = {
      run: null,
      projects: [],
      nodes: [],
      turns: [
        {
          id: "0fb44982-6221-4202-8f95-062a7043f638",
          status: "processing",
          message: "给我三个方向",
          during: {},
        },
      ],
    };
    const posts: unknown[] = [];
    await page.route("**/api/creation-agent/conversation**", async (route) => {
      if (route.request().method() === "GET")
        return route.fulfill({ json: data });
      const body = route.request().postDataJSON();
      posts.push(body);
      if (posts.length === 1)
        return route.fulfill({
          status: 503,
          json: { error: "暂时无法接收，稍后重试" },
        });
      data.turns[0].messages = [
        {
          id: body.requestId,
          mode: "ask",
          message: body.message,
          state: "unknown",
          text: "回答结果待核对，请勿重复发送",
        },
      ];
      return route.abort();
    });
    await page.goto("/creation-conversation.html?project=film");
    const box = page.getByLabel("任务中发消息");
    const question = "刚才说的那个呢？";
    const ask = page.getByRole("button", { name: "问导演", exact: true });
    await box.fill(question);
    await expect(page.getByRole("button", { name: /补充第/ })).toHaveCount(0);
    await ask.click();
    await expect(page.getByRole("alert")).toContainText("暂时无法接收");
    await expect(box).toHaveValue(question);
    await page.reload();
    await expect(box).toHaveValue(question);
    await ask.click();
    await expect(page.getByRole("log")).toContainText("回答结果待核对");
    await expect(box).toHaveValue("");
    expect(posts).toHaveLength(2);
    expect(posts[0]).toEqual(posts[1]);
    data.busyElsewhere = true;
    data.turns = [];
    await page.reload();
    await expect(page.getByText(/另一条消息还在处理/)).toBeVisible();
    await expect(box).toHaveCount(0);
    data.busyElsewhere = false;
    data.writingNotice = {
      title: "正在写第 2 集",
      text: "正在检查节拍",
      running: true,
    };
    await page.reload();
    await expect(page.getByText("正在写第 2 集")).toBeVisible();
    await expect(box).toHaveCount(0);
    await page.getByLabel("输入制作指令").fill("这场戏的节奏怎么样？");
    await expect(
      page.getByRole("button", { name: "发送", exact: true })
    ).toBeEnabled();
    expect(posts).toHaveLength(2);
  });
}
