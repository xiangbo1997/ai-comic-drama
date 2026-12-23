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
  await page.getByRole("button", { name: "制作管理" }).click();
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

for (const width of [375, 1440]) {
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
    await expect(
      page.getByRole("link", { name: "打开完整剧本" })
    ).toHaveAttribute("href", "/screenplays/writing-1?stage=requirements");
    await expect(
      page.getByRole("link", { name: "打开全剧制作台" })
    ).toHaveAttribute("href", "/screenplays/writing-1/series");
    for (const [label, stage] of [
      ["故事需求", "requirements"],
      ["骨架与人物", "skeleton"],
      ["全剧规划", "plan"],
      ["分集写作", "script"],
      ["审阅与下载", "review"],
    ]) {
      await expect(page.getByRole("link", { name: label })).toHaveAttribute(
        "href",
        `/screenplays/writing-1?stage=${stage}`
      );
    }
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
    const stage = page.getByRole("region", { name: "片段视频" });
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
      page.getByRole("link", { name: "查看资产图片" })
    ).toHaveAttribute("href", "/assets/characters?assetId=a");
    await expect(page.getByRole("img", { name: "桂芳" })).toHaveAttribute(
      "src",
      "/api/asset-media/card/content"
    );
    await expect(
      page.getByRole("link", { name: "打开资产制作" })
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
      await page.getByRole("button", { name: /导演进度与依据/ }).click();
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
          assetPlanSummary: "资产提取 Agent 已核对 4 项候选",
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
    await expect(
      panel.getByRole("button", { name: "规划全剧成片" })
    ).toBeHidden();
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
      /导演|G2｜|G8|scene-|Muse|全剧成片|提取依据|资产提取|制作管理|制作详情|制作工具|处理详情|钩子复审|默认对话模型/
    );
    await expect(panel.getByRole("region")).toHaveCount(0);
    await expect(draft).toBeInViewport({ ratio: 1 });
    await openManagement(page);
    const management = page.getByRole("region", { name: "制作管理" });
    const summary = management.getByText("全剧成片进度", { exact: true });
    const progress = management.getByRole("region", { name: "全剧成片进度" });
    await expect(progress).toBeHidden();
    await summary.click();
    await expect(progress).toContainText("Muse 单次支持");
    await expect(progress).toContainText("资产提取 Agent");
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
      page.getByRole("button", { name: "制作管理" })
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
    await page.route("**/api/creation-agent/conversation**", (route) =>
      route.fulfill({ json: data })
    );
    await page.goto("/creation-conversation.html");
    const log = page.getByRole("log");
    await expect(log).toContainText("正在逐集复审修订稿");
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
    data.run = {
      ...data.run,
      status: "ready",
      serialProgress: "20 集重组稿已完成逐集审读，待作者确认。",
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
      log.getByRole("link", { name: "阅读分集剧本" })
    ).toHaveAttribute("href", "/screenplays/writing-1?stage=script");
    expect(await log.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(
      true
    );
  });
}
