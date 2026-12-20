import { expect, test } from "@playwright/test";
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

for (const width of [375, 1440]) {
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
    const panel = page.getByRole("region", { name: "全剧成片进度" });
    const busy = panel.getByRole("button", { name: "正在确认全剧制作…" });
    await expect(busy).toBeDisabled();
    await page.reload();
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
    const status = panel.getByRole("region", { name: "全剧成片进度" });
    const button = (name: string) =>
      panel.getByRole("button", { name, exact: true });
    const input = panel.getByRole("textbox", { name: "输入制作指令" });
    await expect(panel.getByText("第 10 集已通过钩子复审。")).toBeVisible();
    await input.fill("保留我的修改意见");
    await button("规划全剧成片").click();
    await expect(status).toHaveCount(1);
    await expect(status).toContainText("已成片 0/10 集");
    await expect(status).toContainText("每集一个 MP4");
    await expect(status).toContainText("全剧预计 860 积分");
    await status.getByText("核对本次计划与制作范围").click();
    await expect(status.getByText("已核对全剧制作计划。")).toBeVisible();
    await expect(input).toHaveValue("保留我的修改意见");
    await button("确认全剧制作").click();
    await expect(panel.getByRole("alert")).toContainText("发送回执暂时未收到");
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
      await panel.evaluate((el) => el.scrollWidth <= el.clientWidth + 1)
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
    await panel.getByRole("button", { name: "规划全剧成片" }).click();
    await expect(input).toHaveValue(/修表师.*\n规划全剧成片/);
    const receipt = progress("awaiting_confirmation");
    receipt.pending!.seriesId = "older-plan";
    data.series = receipt;
    await page.reload();
    await expect(panel.getByText(/当前计划尚未核实/)).toBeVisible();
    await expect(
      panel.getByRole("button", { name: "确认全剧制作" })
    ).toHaveCount(0);
    await input.fill("确认全剧制作");
    await panel.getByRole("button", { name: "发送", exact: true }).click();
    await expect(panel.getByRole("alert")).toContainText(
      "请先读取当前全剧计划"
    );
    await expect(input).toHaveValue("确认全剧制作");
    expect(posts).toBe(0);
  });
}
