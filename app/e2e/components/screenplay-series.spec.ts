import { expect, test } from "@playwright/test";

for (const width of [375, 1440]) {
  test(`手工入口 · ${width}px · 计划、授权、停止、恢复、下载共用全剧进度，无对话提交`, async ({
    page,
  }) => {
    await page.setViewportSize({ width, height: 870 });
    await page.route("**/api/screenplays", (route) =>
      route.fulfill({
        json: [
          {
            id: "writing-1",
            title: "厨房里的钥匙",
            updatedAt: "2026-12-01",
            settings: {
              specification: { medium: "short_drama", episodeCount: 1 },
            },
            progress: { scripts: 1, total: 1, reviewed: 1 },
          },
        ],
      })
    );
    await page.goto("/screenplay.html?mode=list");
    await expect(page.getByRole("link", { name: "全剧成片" })).toHaveAttribute(
      "href",
      "/screenplays/writing-1/series"
    );
    let phase = "";
    let fail = true;
    const actions: object[] = [];
    let release = () => {};
    const waitPlan = new Promise<void>((resolve) => {
      release = resolve;
    });
    let chats = 0;
    page.on("request", (req) => {
      if (req.url().includes("/api/creation-agent")) chats++;
    });
    await page.route("**/api/screenplay-series/writing-1", async (route) => {
      const req = route.request();
      if (req.method() === "POST") {
        const body = req.postDataJSON();
        actions.push(body);
        if (body.action === "plan") {
          await waitPlan;
          phase = "planning";
        }
        if (body.action === "confirm") {
          if (fail) {
            fail = false;
            await route.fulfill({
              status: 409,
              json: { error: "积分不足，请核对账户。" },
            });
            return;
          }
          phase = "running";
        }
        if (body.action === "stop") phase = "stopping";
        if (body.action === "resume") phase = "planning";
      }
      await route.fulfill({
        json: {
          title: "厨房里的钥匙",
          version: 4,
          episodeCount: 1,
          ...(phase && {
            runId: "origin",
            thread: "new-one",
            receipt: {
              text:
                phase === "blocked"
                  ? "第 1 集正文已更新，请先核对。"
                  : "正在核对当前版本。",
              pending:
                phase === "awaiting_confirmation"
                  ? { command: "series", seriesId: "plan-1", budget: 18 }
                  : undefined,
              series: {
                id: "plan-1",
                status: phase,
                credits: 18,
                total: 1,
                completed: phase === "completed" ? 1 : 0,
                episodes: [
                  {
                    episode: 1,
                    status: phase === "completed" ? "已交付" : "待核对",
                    stage: "storyboard",
                    href: "/video-generation/p",
                    ...(phase === "completed" && {
                      download: "/api/download/example.mp4",
                    }),
                  },
                ],
              },
            },
          }),
        },
      });
    });
    await page.goto("/screenplay-series.html");
    const button = (name: string) =>
      page.getByRole("button", { name, exact: true });
    await button("核对全剧制作计划").click();
    await expect(button("正在核对全剧计划…")).toBeDisabled();
    release();
    await expect(button("停止全剧制作")).toBeVisible();
    await page.reload();
    await expect(button("正在核对全剧计划…")).toBeDisabled();
    await expect(
      page.getByRole("link", { name: "向主 Agent 提问" })
    ).toHaveAttribute("href", "/creation-agent?project=new-one");
    phase = "awaiting_confirmation";
    await button("刷新成片进度").click();
    await button("确认全剧制作").click();
    await expect(page.getByRole("alert")).toContainText("积分不足");
    await expect(button("确认全剧制作")).toBeDisabled();
    await button("刷新成片进度").click();
    await button("确认全剧制作").click();
    await expect(
      page.getByText("正在制作全剧成片", { exact: true })
    ).toBeVisible();
    await button("停止全剧制作").click();
    await expect(button("正在停止全剧制作…")).toBeDisabled();
    phase = "blocked";
    await button("刷新成片进度").click();
    await expect(page.getByText("第 1 集正文已更新，请先核对。")).toBeVisible();
    await button("继续全剧制作").click();
    await expect(button("正在核对全剧计划…")).toBeDisabled();
    phase = "completed";
    await button("刷新成片进度").click();
    await expect(
      page.getByRole("link", { name: "下载第 1 集 MP4" })
    ).toHaveAttribute("href", "/api/download/example.mp4");
    expect(actions).toEqual([
      { action: "plan", expectedVersion: 4 },
      { action: "confirm", seriesId: "plan-1", budget: 18 },
      { action: "confirm", seriesId: "plan-1", budget: 18 },
      { action: "stop", seriesId: "plan-1" },
      { action: "resume", seriesId: "plan-1", expectedVersion: 4 },
    ]);
    expect(chats).toBe(0);
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth)
    ).toBeLessThanOrEqual(width);
  });
}
