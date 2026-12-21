import { expect, test } from "@playwright/test";
import type { CreationConversation } from "../../src/lib/creation-conversation";
import {
  createDirectorRequest,
  createDirectorSession,
  finishDirectorSession,
} from "../../src/lib/director";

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

  test(`${width}px 显示创作对话的总导演计划状态`, async ({ page }) => {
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
    await expect(panel.getByText("总导演", { exact: false })).toBeVisible();
    await expect(panel.getByText("媒体制作", { exact: false })).toBeVisible();
    await expect(
      panel.getByRole("status").getByText("等待确认", { exact: false })
    ).toBeVisible();
    await expect(
      panel.getByText("需要确认后执行", { exact: false })
    ).toBeVisible();
    await expect(
      panel.getByText("plan_production", { exact: false })
    ).toBeVisible();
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
    await expect(
      panel.getByText("钩子审核未通过", { exact: false })
    ).toBeVisible();
    await panel
      .getByRole("textbox", { name: "输入制作指令" })
      .fill("先保留这段输入");
    await panel
      .getByRole("button", { name: "按审核意见修订并复审第 2 集" })
      .click();
    await expect(
      panel.getByText("连接中断，暂时无法读取制作状态。")
    ).toBeVisible();
    unavailable = false;
    await panel
      .getByRole("button", { name: "重新读取制作状态", exact: true })
      .click();
    await expect(
      panel.getByText("连接中断，暂时无法读取制作状态。")
    ).toBeHidden();
    await expect(
      panel.getByText("发送回执暂时未收到。", { exact: false })
    ).toBeHidden();
    await expect(
      panel.getByRole("textbox", { name: "输入制作指令" })
    ).toHaveValue("先保留这段输入");
    const progress = panel.getByRole("region", { name: "后台制作状态" });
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
      panel.getByRole("button", { name: "按审核意见修订并复审第 2 集" })
    ).toBeHidden();
    data.run = {
      ...run,
      status: "ready",
      error: null,
      retry: undefined,
      hookRecovery: undefined,
      hookReviewedEpisode: 2,
    };
    await expect(panel.getByText("第 2 集已通过钩子复审。")).toBeVisible();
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
      await panel.getByRole("button", { name: /导演进度与依据/ }).click();
      await expect(panel.getByText(/禁止重复提交/)).toBeVisible();
      const log = page
        .getByRole("region", { name: "Agent 对话" })
        .getByRole("log");
      expect((await log.boundingBox())?.height).toBeGreaterThan(100);
      await expect(panel.getByRole("button", { name: /确认生成/ })).toHaveCount(
        0
      );
      await panel.getByRole("button", { name: "查看第1集制作状态" }).click();
      await expect(page.getByText(/已读取原任务/)).toBeVisible();
      await expect(draft).toHaveValue("我还在想这个结尾");
      expect(messages).toEqual(["查看第1集制作状态"]);
    }
  );
}
