import { expect, test } from "@playwright/test";
import { openMore } from "./video-studio-page";

const card = {
  id: "door",
  version: 2,
  title: "走到门口",
  prompt: "走到门口停下。",
  aspectRatio: "9:16",
  duration: 8,
  references: [],
  sourceSceneIds: [],
};
const board = {
  id: "board",
  version: 3,
  history: [],
  assets: [],
  document: {
    name: "对照测试",
    defaults: { duration: 8, aspectRatio: "9:16" },
    cards: [card, { ...card, id: "room", title: "回到屋内" }],
  },
};
function result(id: string, cost: number) {
  return {
    id,
    status: "COMPLETED",
    videoUrl: "/" + id + ".mp4",
    duration: 7,
    cost,
  };
}

for (const width of [375, 1366]) {
  test(`画板预检按需读取、定位和历史候选并排审片 ${width}`, async ({
    page,
  }) => {
    await page.setViewportSize({ width, height: 850 });
    const endpoint =
      "**/api/projects/video-generation-board-project/video-board";
    await page.route("**/api/ai-models/configs", (r) =>
      r.fulfill({ json: { configs: [] } })
    );
    await page.route("**/*.mp4", (r) => r.fulfill({ status: 404 }));
    await page.route(endpoint, (r) => r.fulfill({ json: { board } }));
    const groups = [
      {
        id: "current",
        cardId: "door",
        cardVersion: 2,
        status: "COMPLETED",
        results: [result("first", 0), result("second", 16)],
      },
      {
        id: "old",
        cardId: "door",
        cardVersion: 1,
        status: "COMPLETED",
        results: [result("third", 8), result("fourth", 10)],
      },
    ];
    await page.route(endpoint + "/generate", (r) =>
      r.fulfill({ json: { groups } })
    );
    await page.route(endpoint + "/quality", (r) =>
      r.fulfill({ json: { reviews: [], clips: [], timelineVersion: 2 } })
    );
    let release = () => {};
    const wait = new Promise<void>((resolve) => {
      release = resolve;
    });
    let requests = 0;
    await page.route(endpoint + "/preflight", async (r) => {
      requests++;
      if (requests === 1) {
        await wait;
        return r.fulfill({ status: 503, json: { error: "读取失败" } });
      }
      return r.fulfill({
        json: {
          preflight: {
            manifestRevision: 3,
            manifestHash: "0".repeat(64),
            status: "blocked",
            cards: [],
            sources: {
              boardVersion: 3,
              timelineVersion: 2,
              storyboardVersion: 1,
            },
            summary: {
              shots: 2,
              ready: 0,
              completed: 1,
              unknown: 0,
              stale: 0,
              estimatedCredits: 24,
            },
            estimatedCreditsByShot: { door: 16, room: 8 },
            blockers: [
              {
                code: "REFERENCES_MISSING",
                message: "回到屋内缺少参考图",
                action: "打开素材引用",
                shotId: "room",
              },
            ],
          },
        },
      });
    });
    await page.goto("/video-board.html?workspace=video-generation");
    await openMore(page, "逐项核对");
    const inspect = page.getByRole("button", { name: "拍前检查", exact: true });
    await expect(inspect).toBeVisible();
    expect(requests).toBe(0);
    await inspect.click();
    await expect(
      page.getByRole("button", { name: "正在检查…" })
    ).toBeDisabled();
    release();
    const preflight = page.getByRole("region", { name: "拍前检查" });
    await expect(preflight).toContainText("读取失败");
    await page.getByRole("button", { name: "重新检查" }).click();
    await expect(preflight).toContainText("回到屋内缺少参考图");
    await preflight.getByText(/大约.*24 积分/).click();
    await expect(preflight.getByText("8 积分", { exact: true })).toBeVisible();
    await preflight.getByRole("button", { name: "去这一段" }).click();
    await expect(page.getByLabel("看第 2 段")).toHaveAttribute(
      "aria-current",
      "step"
    );
    await page.getByRole("button", { name: "几条放一起对比" }).click();
    const compare = page.getByRole("region", { name: "几条放一起对比" });
    await expect(compare).toContainText("还没有拍好的");
    await compare.getByRole("combobox").selectOption("door");
    await expect(compare.locator("video")).toHaveCount(2);
    await expect(compare.getByText("7 秒 · 0 积分")).toBeVisible();
    await compare.getByRole("checkbox", { name: "第 3 条（旧内容）" }).check();
    await expect(compare.locator("video")).toHaveCount(3);
    const fourth = compare.getByRole("checkbox", { name: "第 4 条（旧内容）" });
    await expect(fourth).toBeDisabled();
    await compare.getByRole("checkbox", { name: "第 2 条" }).uncheck();
    await fourth.check();
    await expect(compare.locator("video").last()).toHaveAttribute(
      "src",
      "/fourth.mp4"
    );
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth)
    ).toBeLessThanOrEqual(width);
    await compare
      .getByRole("button", { name: "查看第 4 条（旧内容）的核对记录" })
      .click();
    await expect(page.getByRole("combobox", { name: "看哪一条" })).toHaveValue(
      "fourth"
    );
    await expect(page.getByText("这一条是按旧分镜拍的。")).toBeVisible();
    await openMore(page, "新片段默认设置");
    await page.getByRole("checkbox", { name: "自动保存" }).uncheck();
    await page.getByRole("textbox", { name: "画板名称" }).fill("尚未保存");
    await openMore(page, "逐项核对");
    await inspect.click();
    await expect(preflight).toContainText("先保存改动");
    expect(requests).toBe(2);
  });
}
