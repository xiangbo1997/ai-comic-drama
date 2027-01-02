import { expect, test } from "@playwright/test";
import { openMore } from "./video-studio-page";
for (const width of [375, 1440]) {
  test(width + "px 后台交付等待、暂停、恢复、断线和成片", async ({ page }) => {
    await page.setViewportSize({ width, height: 812 });
    const delivery = {
      id: "a".repeat(64),
      sequence: 1,
      active: true,
      canAuthorize: true,
      automated: false,
      total: 3,
      completed: 1,
      approved: 0,
      status: "wait",
      message: "正在等待原任务。",
      limit: 60,
      spent: 60,
      events: [{ sequence: 1, message: "已排队" }],
      download: "",
    };
    let posts = 0,
      failed = true;
    await page.route("**/api/creation-agent/conversation**", (route) =>
      route.fulfill({
        json: {
          run: null,
          nodes: [],
          projects: [],
          turns: [
            {
              id: "t",
              message: "拍完整集",
              status: "ready",
              receipt: { text: "已提交本集。", delivery },
            },
          ],
        },
      })
    );
    await page.route("**/api/creation-agent/delivery", async (route) => {
      posts++;
      const body = route.request().postDataJSON();
      expect(body.sequence).toBe(delivery.sequence);
      await new Promise((r) => setTimeout(r, 320));
      if (!delivery.active && failed) {
        failed = false;
        return route.fulfill({
          status: 409,
          json: { error: "请核对最新状态。" },
        });
      }
      if (body.action === "authorize") {
        expect(body.extra).toBe(20);
        Object.assign(delivery, {
          automated: true,
          canAuthorize: false,
          limit: 80,
        });
        delivery.sequence++;
        return route.fulfill({ json: { ok: true } });
      }
      delivery.active = body.action === "resume";
      delivery.message = delivery.active
        ? "正在核对进度。"
        : "已暂停后续交付。";
      delivery.sequence++;
      return route.fulfill({ json: { ok: true } });
    });
    await page.goto("/creation-conversation.html");
    await expect(page.getByText("正在等待原任务。")).toBeVisible();
    await page.getByRole("button", { name: "暂停后续交付" }).click();
    await expect(page.getByRole("button", { name: /正在暂停/ })).toBeDisabled();
    await expect(page.getByText("已暂停后续交付。")).toBeVisible();
    await page.reload();
    await page.getByRole("button", { name: "恢复跟进原任务" }).click();
    await expect(
      page.getByRole("alert").filter({ hasText: "请核对最新状态" })
    ).toBeVisible();
    await page.getByRole("button", { name: "恢复跟进原任务" }).click();
    await expect(page.getByText("正在核对进度。")).toBeVisible();
    await page.getByText("设置自动采用和重拍上限").click();
    const input = page.getByRole("spinbutton");
    await input.fill("121");
    await expect(page.getByText(/请输入 0 至 120/)).toBeVisible();
    await expect(
      page.getByRole("button", { name: "授权自动采用" })
    ).toBeDisabled();
    await input.fill("20");
    delivery.completed = 2;
    delivery.sequence++;
    await expect(page.getByText(/已生成 2\/3/)).toBeVisible({ timeout: 10000 });
    await expect(input).toHaveValue("20");
    await page.getByRole("button", { name: /整集最多 80 积分/ }).click();
    await expect(
      page.getByRole("button", { name: /正在保存授权/ })
    ).toBeDisabled();
    await expect(page.getByText(/已授权导演按看片证据采用/)).toBeVisible();
    expect(posts).toBe(4);
    Object.assign(delivery, {
      active: false,
      status: "done",
      sequence: 6,
      completed: 3,
      approved: 3,
      message: "整集拍好了",
      download: "/film.mp4",
    });
    await expect(
      page.getByRole("link", { name: "查看整集成片" })
    ).toHaveAttribute("href", "/film.mp4");
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth)
    ).toBeLessThanOrEqual(width);
  });
}
for (const width of [375, 1440]) {
  test(width + "px 样片后核算整集只能请求新报价", async ({ page }) => {
    await page.setViewportSize({ width, height: 812 });
    const receipt = {
      text: "首场已确认",
      episodeBoard: { episode: 1, sceneIds: ["1-1"] },
      delivery: {
        id: "1".repeat(64),
        sequence: 6,
        active: false,
        completed: 3,
        total: 3,
        approved: 3,
        status: "done",
        message: "已确认样片",
        events: [],
      },
    };
    await page.route("**/api/creation-agent/conversation**", async (route) => {
      if (route.request().method() === "POST") {
        await new Promise((r) => setTimeout(r, 400));
        return route.fulfill({ json: { ok: true } });
      }
      return route.fulfill({
        json: {
          turns: [
            { id: "pilot", status: "ready", message: "批准首场", receipt },
          ],
          run: null,
          nodes: [],
          projects: [],
        },
      });
    });
    await page.goto("/creation-conversation.html");
    const sent = page.waitForRequest(
      (r) =>
        r.method() === "POST" && r.url().includes("creation-agent/conversation")
    );
    await page.getByRole("button", { name: "查看第 1 集整集报价" }).click();
    await expect(
      page.getByRole("button", { name: "正在核对整集报价…" })
    ).toBeDisabled();
    const action = (await sent).postDataJSON();
    expect(action).toMatchObject({
      quoteTurnId: "pilot",
      control: "quote_full_episode",
    });
    expect(action).not.toHaveProperty("budget");
  });
}

for (const width of [375, 1440]) {
  test(
    width + "px 对话内审片、失败重读、剪辑返回后保留输入",
    async ({ page }) => {
      await page.setViewportSize({ width, height: 812 });
      const endpoint = "**/api/projects/episode-one/video-board";
      let reads = 0;
      await page.route("**/api/creation-agent/conversation**", (route) =>
        route.fulfill({
          json: {
            run: null,
            nodes: [],
            projects: [],
            turns: [
              {
                id: "t",
                message: "拍完了吗",
                status: "ready",
                receipt: {
                  text: "请核对候选。",
                  episodeBoard: {
                    episode: 1,
                    projectId: "episode-one",
                    revisionId: "r1",
                  },
                  href: "/video-generation/episode-one",
                  nodeId: "video:1",
                },
              },
            ],
          },
        })
      );
      await page.route("**/api/ai-models/configs", (route) =>
        route.fulfill({ json: { configs: [] } })
      );
      await page.route(endpoint, async (route) => {
        reads++;
        await new Promise((r) => setTimeout(r, 350));
        if (reads === 1)
          return route.fulfill({
            status: 409,
            json: { error: "暂时无法读取本集" },
          });
        return route.fulfill({
          json: {
            board: {
              id: "board",
              version: 1,
              history: [],
              assets: [],
              document: {
                name: "第一集",
                defaults: { duration: 8, aspectRatio: "9:16" },
                cards: [
                  {
                    id: "card",
                    version: 1,
                    title: "病房",
                    duration: 8,
                    aspectRatio: "9:16",
                    prompt: "她抬眼",
                    references: [],
                    sourceSceneIds: [],
                  },
                ],
              },
            },
          },
        });
      });
      await page.route(endpoint + "/generate", (r) =>
        r.fulfill({
          json: {
            groups: [
              {
                id: "g",
                cardId: "card",
                cardVersion: 1,
                status: "COMPLETED",
                results: [
                  {
                    id: "clip",
                    status: "COMPLETED",
                    cost: 12,
                    videoUrl: "/test.mp4",
                  },
                ],
              },
            ],
          },
        })
      );
      await page.route(endpoint + "/quality", (r) =>
        r.fulfill({
          json: {
            reviews: [
              {
                id: "rv",
                targetId: "clip",
                kind: "candidate",
                status: "running",
              },
            ],
            clips: [],
            timelineVersion: 1,
          },
        })
      );
      await page.route("**/api/projects/episode-one?*", (r) =>
        r.fulfill({ json: { generationParams: {}, coverImageUrl: null } })
      );
      await page.route("**/api/projects/episode-one/video-edit*", (r) =>
        r.fulfill({
          json: r.request().url().includes("view=page")
            ? {
                shootHref: "/video-generation/episode-one",
                planned: 1,
                shot: 0,
                shooting: 0,
                ready: [],
                removed: [],
                newer: [],
                numbers: {},
                checks: [],
                exports: [],
              }
            : {
                project: { title: "第一集" },
                timeline: { version: 1, clips: [] },
                scenes: [],
                segments: [],
              },
        })
      );
      await page.goto("/creation-conversation.html");
      const input = page.getByRole("textbox", { name: "输入制作指令" });
      await input.fill("先保留这条，别发新单");
      expect(reads).toBe(0);
      await page.getByRole("button", { name: "审看第 1 集并剪辑" }).click();
      const review = page.getByRole("dialog");
      await expect(
        review.getByText(/正在(?:打开本集审片工具|读取)…/)
      ).toBeVisible();
      await expect(review.getByText("暂时无法读取本集")).toBeVisible();
      await review.getByRole("button", { name: "重新读取" }).click();
      await openMore(page, "逐项核对");
      await expect(
        review.getByRole("button", { name: /正在检查…/ })
      ).toBeDisabled();
      await review.getByRole("button", { name: "剪辑与导出" }).click();
      await expect(
        review.getByText("还没有拍好的片段", { exact: false })
      ).toBeVisible();
      await review.getByRole("button", { name: "返回审片" }).click();
      await expect(
        review.getByRole("button", { name: /正在检查…/ })
      ).toBeVisible();
      expect(
        await review.evaluate((e) => e.scrollWidth - e.clientWidth)
      ).toBeLessThanOrEqual(1);
      await review.getByRole("button", { name: "返回对话" }).click();
      await expect(input).toHaveValue("先保留这条，别发新单");
      expect(reads).toBeGreaterThanOrEqual(2);
      await expect(page).toHaveURL(/creation-conversation\.html/);
    }
  );
}
