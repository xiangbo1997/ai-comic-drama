import { expect, test, type Page } from "@playwright/test";
import type {
  CreationConversation,
  CreationReceipt,
} from "../../src/lib/creation-conversation";

function progress(status: string, completed = 0): CreationReceipt {
  return {
    text:
      status === "blocked"
        ? "第 2 集缺少人物主图，请补齐后继续。"
        : "已核对全剧制作计划。",
    pending:
      status === "awaiting_confirmation"
        ? { command: "series", seriesId: "current-plan", seriesCount: 10 }
        : undefined,
    series: {
      id: "current-plan",
      total: 10,
      completed,
      status,
      credits: 860,
      ...(status === "awaiting_confirmation" && {
        missingPropImages: [{ id: "prop-a", name: "欠条" }],
      }),
      episodes: Array.from({ length: 10 }, (_, index) => ({
        episode: index + 1,
        status: index < completed ? "已成片" : "等待制作",
        href: "/editor/episode-" + (index + 1),
        download:
          index < completed ? "/api/videos/" + (index + 1) + ".mp4" : undefined,
      })),
    },
  };
}

async function openManagement(page: Page) {
  if (page.viewportSize()!.width < 768)
    await page.getByRole("button", { name: "收起对话" }).click();
  await page.getByRole("button", { name: "制作管理" }).click();
}

async function openSeriesProgress(page: Page) {
  await openManagement(page);
  const toggle = page.getByText("全剧成片进度", { exact: true });
  await expect(toggle).toBeVisible();
  await expect(page.getByText("每集一个 MP4", { exact: true })).toBeHidden();
  await toggle.click();
}

async function returnToChat(page: Page) {
  if (page.viewportSize()!.width < 768)
    await page.getByRole("button", { name: /与 Agent 对话/ }).click();
}

for (const width of [375, 1440]) {
  test(`${width}px 剧本重创进行中时隐藏旧全剧继续入口`, async ({ page }) => {
    await page.setViewportSize({ width, height: 812 });
    const data: CreationConversation = {
      run: {
        id: "script-rewrite",
        status: "writing",
        modelId: "model",
        configId: "config",
        error: null,
        brief: {
          title: "婆婆不卖房",
          requirements: "一位母亲拒绝出售自己的老房并追查儿子的债务",
          audience: "现实向",
          style: "都市写实",
          episodeCount: 10,
          aspectRatio: "9:16",
          seconds: 60,
        },
      },
      projects: [],
      nodes: [],
      turns: [],
      series: progress("blocked"),
    };
    await page.route("**/api/creation-agent/conversation**", (route) =>
      route.fulfill({ json: data })
    );
    await page.goto("/creation-conversation.html");
    await openSeriesProgress(page);
    const panel = page.getByRole("region", { name: "全剧成片进度" });
    await expect(
      panel.getByText("剧本创作处理中，完成后自动核对全剧制作计划")
    ).toBeVisible();
    await expect(
      panel.getByRole("button", { name: "继续全剧制作" })
    ).toHaveCount(0);
    await expect(
      panel.getByRole("button", { name: "停止全剧制作" })
    ).toHaveCount(0);
    await expect(panel).not.toContainText("第 2 集缺少人物主图");
  });

  test(`${width}px 逐镜展开画面来源和实际参考，刷新进度时保留展开状态`, async ({
    page,
  }) => {
    await page.setViewportSize({ width, height: 812 });
    const receipt = progress("running", 1);
    const episode = receipt.series!.episodes[1];
    episode.status = "视频生成中";
    episode.shots = [
      {
        order: 1,
        source: "still",
        status: "completed",
        references: [
          { slot: 2, kind: "character", name: "小程" },
          { slot: 3, kind: "location", name: "渡口候船室" },
        ],
      },
      {
        order: 2,
        source: "references",
        status: "submitted",
        references: [
          { slot: 1, kind: "character", name: "小程" },
          { slot: 2, kind: "prop", name: "船票" },
        ],
      },
      { order: 3, source: "previous", status: "planned" },
      { order: 4, source: "still", status: "failed" },
    ];
    const data: CreationConversation = {
      run: null,
      nodes: [],
      turns: [],
      projects: [],
      series: receipt,
    };
    await page.route("**/api/creation-agent/conversation**", (route) =>
      route.fulfill({ json: data })
    );
    await page.goto("/creation-conversation.html");
    await openSeriesProgress(page);
    const panel = page.getByRole("region", { name: "全剧成片进度" });
    const toggle = panel.getByText(/逐镜来源与参考图/);
    await expect(toggle).toHaveCount(1);
    const list = panel.getByRole("list", { name: "第 2 集逐镜来源与参考图" });
    await expect(list).toHaveCount(0);
    await toggle.click();
    const shots = list.getByRole("listitem");
    await expect(shots).toHaveCount(4);
    await expect(shots.nth(0)).toContainText(/第 1 镜.*分镜首帧.*已完成/);
    await expect(shots.nth(0)).toContainText(
      /图 2 角色 小程.*图 3 场景 渡口候船室/
    );
    await expect(shots.nth(0)).not.toContainText("道具");
    await expect(shots.nth(1)).toContainText(
      /按资产构图.*已取得回执.*图 1 角色 小程.*图 2 道具 船票/
    );
    await expect(shots.nth(2)).toContainText(/上段尾帧.*待提交/);
    await expect(shots.nth(3)).toContainText(/分镜首帧.*失败/);
    episode.shots[2].status = "submitted";
    episode.shots[2].references = [
      { slot: 2, kind: "location", name: "渡口月台".repeat(18) },
      {
        slot: 3,
        kind: "character",
        name: "https://example.invalid/private?token=secret",
      },
    ];
    await panel.getByRole("button", { name: "刷新成片进度" }).click();
    await expect(shots.nth(2)).toContainText(/已取得回执.*图 2 场景 渡口月台/);
    await expect(list).not.toContainText("secret");
    expect(
      await list.evaluate((el) => el.scrollWidth <= el.clientWidth + 1)
    ).toBe(true);
    await toggle.click();
    await expect(list).toHaveCount(0);
    await expect(
      panel.getByRole("link", { name: "打开第 2 集" })
    ).toHaveAttribute("href", "/editor/episode-2");
  });

  test(`${width}px 刷新恢复排队中的全剧确认，读取失败时阻止重复提交`, async ({
    page,
  }) => {
    await page.setViewportSize({ width, height: 812 });
    const data: CreationConversation = {
      run: null,
      projects: [],
      nodes: [],
      series: progress("awaiting_confirmation"),
      turns: [
        { id: "in-flight", message: "确认全剧制作", status: "processing" },
      ],
    };
    let offline = false;
    let posts = 0;
    await page.route("**/api/creation-agent/conversation**", async (route) => {
      if (route.request().method() === "POST") posts++;
      if (offline) return route.abort("failed");
      return route.fulfill({ json: data });
    });
    await page.goto("/creation-conversation.html");
    await openSeriesProgress(page);
    const panel = page.getByRole("region", { name: "全剧成片进度" });
    const busy = panel.getByRole("button", { name: "正在确认全剧制作…" });
    await expect(busy).toBeDisabled();
    await panel.getByText(/1 项关键道具缺已审主图/).click();
    await expect(panel.getByRole("link", { name: "核对欠条" })).toHaveAttribute(
      "href",
      "/assets/props?assetId=prop-a"
    );
    await page.reload();
    await openSeriesProgress(page);
    await expect(busy).toBeDisabled();
    await expect(
      panel.getByRole("button", { name: "停止全剧制作" })
    ).toBeDisabled();
    data.series = progress("running", 2);
    data.turns = [];
    await expect(panel).toContainText("已成片 2/10 集", { timeout: 10000 });
    offline = true;
    await panel.getByRole("button", { name: "刷新成片进度" }).click();
    await expect(panel).toContainText("进度暂未更新");
    await expect(
      panel.getByRole("button", { name: "停止全剧制作" })
    ).toBeDisabled();
    offline = false;
    data.series = progress("running", 3);
    await panel.getByRole("button", { name: "刷新成片进度" }).click();
    await expect(panel).toContainText("已成片 3/10 集");
    await expect(
      panel.getByRole("button", { name: "停止全剧制作" })
    ).toBeEnabled();
    expect(posts).toBe(0);
  });

  test(`${width}px 全剧计划按当前编号确认，刷新恢复进度，停止、继续及分集下载`, async ({
    page,
  }) => {
    await page.setViewportSize({ width, height: 860 });
    const data: CreationConversation = {
      projects: [],
      nodes: [],
      turns: [],
      run: {
        id: "project",
        status: "ready",
        modelId: "model",
        configId: "config",
        error: null,
        hookReviewedEpisode: 10,
        brief: {
          title: "末班渡轮",
          requirements: "码头最后一班渡轮的票上写着明天的日期",
          audience: "都市",
          style: "写实",
          episodeCount: 10,
          aspectRatio: "9:16",
          seconds: 60,
        },
      },
    };
    const posts: Array<{
      message: string;
      requestId: string;
      seriesId?: string;
    }> = [];
    let loseReceipt = true;
    await page.route("**/api/creation-agent/conversation**", async (route) => {
      if (route.request().method() === "GET")
        return route.fulfill({ json: data });
      const body = route.request().postDataJSON();
      posts.push(body);
      if (body.message === "确认全剧制作" && loseReceipt) {
        loseReceipt = false;
        return route.abort("failed");
      }
      const next =
        body.message === "确认全剧制作"
          ? progress("running", 1)
          : body.message === "停止全剧制作"
            ? progress("stopping", 1)
            : body.message === "继续全剧制作"
              ? progress("running", 2)
              : progress("awaiting_confirmation");
      data.series = next;
      data.turns.push({
        message: body.message,
        id: body.requestId,
        status: "ready",
        receipt: next,
      });
      return route.fulfill({ status: 202, json: { id: body.requestId } });
    });
    await page.goto("/creation-conversation.html");
    const panel = page.getByRole("region", { name: "Agent 对话" });
    const status = page.getByRole("region", { name: "全剧成片进度" });
    const button = (name: string) =>
      page.getByRole("button", { name, exact: true });
    const input = panel.getByRole("textbox", { name: "输入制作指令" });
    await expect(panel.getByText(/钩子复审/)).toHaveCount(0);
    await input.fill("保留我的修改意见");
    await openManagement(page);
    await expect(page.getByText("第 10 集已通过钩子复审。")).toBeVisible();
    await button("规划全剧成片").click();
    await expect(page.getByText("全剧成片进度", { exact: true })).toBeVisible();
    await expect(status).toBeHidden();
    await returnToChat(page);
    await expect(panel.getByText(/预计最多 860 积分/)).toBeInViewport();
    await expect(input).toHaveValue("保留我的修改意见");
    await panel.getByRole("button", { name: "核对制作计划" }).click();
    await expect(status).toHaveCount(1);
    await expect(status).toContainText("已成片 0/10 集");
    await expect(status).toContainText("每集一个 MP4");
    await expect(status).toContainText("全剧预计 860 积分");
    await status.getByText("核对本次计划与制作范围").click();
    await expect(status.getByText("已核对全剧制作计划。")).toBeVisible();
    await button("确认全剧制作").click();
    await expect(page.getByRole("alert")).toContainText("发送回执暂时未收到");
    await button("确认全剧制作").click();
    await expect(status).toContainText("已成片 1/10 集");
    expect(posts[1].seriesId).toBe("current-plan");
    expect(posts[2]).toEqual(posts[1]);
    await expect(button("确认全剧制作")).toHaveCount(0);
    await expect(
      status.getByRole("link", { name: "下载第 1 集 MP4" })
    ).toHaveAttribute("href", "/api/videos/1.mp4");
    await expect(
      status.getByRole("link", { name: "下载第 2 集 MP4" })
    ).toHaveCount(0);
    await button("停止全剧制作").click();
    await expect(button("正在停止全剧制作…")).toBeDisabled();
    await page.reload();
    await expect(panel.getByText(/正在停止制作/)).toBeInViewport();
    await openSeriesProgress(page);
    await expect(button("正在停止全剧制作…")).toBeDisabled();
    data.series = progress("stopped", 1);
    await button("刷新成片进度").click();
    await expect(button("继续全剧制作")).toBeEnabled();
    data.series = progress("blocked", 1);
    await button("刷新成片进度").click();
    await expect(status).toContainText("第 2 集缺少人物主图");
    await button("继续全剧制作").click();
    await expect(status).toContainText("已成片 2/10 集");
    data.series = progress("completed", 10);
    data.turns = [];
    await page.reload();
    await expect(panel.getByText(/已完成 10 集/)).toBeInViewport();
    await openSeriesProgress(page);
    await expect(status).toContainText("全剧成片已完成");
    await expect(status.getByRole("link", { name: /下载第/ })).toHaveCount(10);
    await expect(
      status.getByRole("link", { name: "打开第 10 集" })
    ).toHaveAttribute("href", "/editor/episode-10");
    await expect(button("停止全剧制作")).toHaveCount(0);
    expect(posts.map((p) => p.message)).toEqual([
      "规划全剧成片，每集一个 MP4",
      "确认全剧制作",
      "确认全剧制作",
      "停止全剧制作",
      "继续全剧制作",
    ]);
    expect(
      await status.evaluate((el) => el.scrollWidth <= el.clientWidth + 1)
    ).toBe(true);
  });

  test(`${width}px 保留故事文本，过期计划不接受按钮或手工确认`, async ({
    page,
  }) => {
    await page.setViewportSize({ width, height: 812 });
    const data: CreationConversation = {
      run: null,
      projects: [],
      nodes: [],
      turns: [],
    };
    let posts = 0;
    await page.route("**/api/creation-agent/conversation**", async (route) => {
      if (route.request().method() === "POST") posts++;
      return route.fulfill({ json: data });
    });
    await page.goto("/creation-conversation.html");
    const panel = page.getByRole("region", { name: "Agent 对话" });
    const input = panel.getByRole("textbox", { name: "输入制作指令" });
    await input.fill("一个修表师穿过夜市追查失踪的信。");
    await openManagement(page);
    await page.getByRole("button", { name: "规划全剧成片" }).click();
    await expect(input).toHaveValue(/修表师.*\n规划全剧成片/);
    const receipt = progress("awaiting_confirmation");
    receipt.pending!.seriesId = "older-plan";
    data.series = receipt;
    await page.reload();
    await expect(panel.getByText(/当前计划尚未核实/)).toBeVisible();
    await panel.getByRole("button", { name: "核对制作计划" }).click();
    await expect(
      page.getByRole("region", { name: "全剧成片进度" })
    ).toContainText("当前计划尚未核实");
    await expect(
      page.getByRole("button", { name: "确认全剧制作" })
    ).toHaveCount(0);
    await returnToChat(page);
    await input.fill("确认全剧制作");
    await panel.getByRole("button", { name: "发送", exact: true }).click();
    await expect(panel.getByRole("alert")).toContainText(
      "请先读取当前全剧计划"
    );
    await expect(input).toHaveValue("确认全剧制作");
    expect(posts).toBe(0);
  });
}

for (const width of [375, 1440]) {
  test(`${width}px 首集旧会话找回两批计划，按整剧报价显式确认并在刷新后恢复`, async ({
    page,
  }) => {
    await page.setViewportSize({ width, height: 740 });
    const plan: NonNullable<CreationConversation["productionBatches"]> = {
      sourceId: "draft",
      title: "老房子（20集重组稿）",
      total: 20,
      credits: 4680,
      missingProps: 4,
      quote: "a".repeat(64),
      batches: [
        {
          workspaceId: "first",
          first: 1,
          last: 10,
          status: "awaiting_confirmation",
          credits: 2172,
          completed: 0,
        },
        {
          workspaceId: "second",
          first: 11,
          last: 20,
          status: "awaiting_confirmation",
          credits: 2508,
          completed: 0,
        },
      ],
    };
    const data: CreationConversation = {
      run: {
        id: "first-cut",
        status: "ready",
        modelId: "model",
        configId: "config",
        error: null,
        writingWorkspaceId: "old",
        brief: {
          title: "老房子（首集拍摄版）",
          episodeCount: 1,
          seconds: 60,
          aspectRatio: "9:16",
          requirements: "旧房",
          audience: "家庭",
          style: "写实",
        },
      },
      projects: [],
      fullScript: { workspaceId: "whole", title: plan.title, total: 20 },
      nodes: [
        {
          type: "script",
          id: "full-script",
          title: "完整剧本",
          detail: "20 集正文",
          href: "/screenplays/whole?stage=script&view=full",
        },
        {
          type: "script",
          id: "script",
          title: "首集拍摄版",
          detail: "1 集正文",
          href: "/screenplays/old?stage=script",
        },
      ],
      productionBatches: plan,
      turns: [
        {
          id: "old",
          message: "可以，开始把20集全部创作完剧本吧",
          status: "failed",
          receipt: {
            text: "主模型回复超时，消息已保留。可点“编辑并重试”重新发送。",
          },
        },
      ],
    };
    let chats = 0;
    const orders: unknown[] = [];
    let release!: () => void;
    const wait = new Promise<void>((resolve) => {
      release = resolve;
    });
    await page.route("**/api/creation-agent/conversation**", (route) => {
      if (route.request().method() === "POST") chats++;
      return route.fulfill({ json: data });
    });
    await page.route(
      "**/api/creation-agent/production-batches",
      async (route) => {
        orders.push(route.request().postDataJSON());
        if (orders.length === 1)
          return route.fulfill({
            status: 409,
            json: { error: "积分不足，本次未启动。" },
          });
        await wait;
        delete plan.quote;
        plan.batches.forEach((b) => {
          b.status = "running";
        });
        if (width === 375) return route.abort("connectionreset");
        await route.fulfill({ json: { started: 20 } });
      }
    );
    await page.goto("/creation-conversation.html");
    const panel = page.getByRole("region", { name: "分批制作计划" });
    const start = panel.getByRole("button", {
      name: "确认制作全部 20 集（最多 4680 积分）",
    });
    await expect(start).toBeVisible();
    const whole = "/screenplays/whole?stage=script&view=full";
    await expect(
      page.getByRole("link", { name: "阅读全 20 集正文" })
    ).toHaveAttribute("href", whole);
    const script = page.getByRole("region", { name: "剧本", exact: true });
    await expect(script.getByText("20 集正文", { exact: true })).toBeVisible();
    await expect(
      script.getByRole("link", { name: "阅读完整剧本" })
    ).toHaveAttribute("href", whole);
    await expect(
      script.getByRole("link", { name: "打开首集拍摄版" })
    ).toHaveAttribute("href", "/screenplays/old?stage=script");
    await expect(
      page.getByRole("link", { name: "打开完整剧本（20 集）" })
    ).toHaveAttribute("href", whole);
    await expect(page.getByRole("link", { name: "分集写作" })).toHaveAttribute(
      "href",
      "/screenplays/whole?stage=script"
    );
    await expect(page.locator('a[href="/screenplays/old/series"]')).toHaveCount(
      0
    );
    await expect(page.getByText(/无需重发写作请求/)).toBeVisible();
    await expect(page.getByRole("button", { name: "编辑并重试" })).toBeHidden();
    await expect(panel.getByRole("link", { name: /11–20/ })).toHaveAttribute(
      "href",
      "/screenplays/second/series"
    );
    const input = page.getByRole("textbox", { name: "输入制作指令" });
    await input.fill("确认全剧制作");
    await page.getByRole("button", { name: "发送", exact: true }).click();
    await expect(input).toHaveValue("确认全剧制作");
    expect(orders).toEqual([]);
    await input.fill("保留我正在写的修改意见");
    await start.click();
    await expect(panel.getByRole("alert")).toContainText("积分不足");
    await panel.getByRole("button", { name: "重新核对分批制作计划" }).click();
    await start.click();
    await expect(
      panel.getByRole("button", { name: "正在确认分批制作…" })
    ).toBeDisabled();
    expect(orders).toHaveLength(2);
    expect(orders[1]).toEqual({
      sourceId: "draft",
      quote: "a".repeat(64),
      total: 20,
      budget: 4680,
    });
    release();
    await expect(panel.getByText(/制作中/)).toHaveCount(2);
    await expect(input).toHaveValue("保留我正在写的修改意见");
    await page.reload();
    await expect(panel.getByText(/制作中/)).toHaveCount(2);
    await expect(start).toHaveCount(0);
    await expect(
      script.getByRole("link", { name: "阅读完整剧本" })
    ).toHaveAttribute("href", whole);
    expect(chats).toBe(0);
    expect(
      await panel.evaluate((node) => node.scrollWidth <= node.clientWidth + 1)
    ).toBe(true);
  });
}
