import { expect, test } from "@playwright/test";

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
    const inspect = page.getByRole("button", { name: "制作预检", exact: true });
    await expect(inspect).toBeVisible();
    expect(requests).toBe(0);
    await inspect.click();
    await expect(
      page.getByRole("button", { name: "正在读取预检…" })
    ).toBeDisabled();
    release();
    const preflight = page.getByRole("region", { name: "制作预检" });
    await expect(preflight).toContainText("读取失败");
    await page.getByRole("button", { name: "重新读取预检" }).click();
    await expect(preflight).toContainText("回到屋内缺少参考图");
    await preflight.getByText(/预计 24 积分/).click();
    await expect(preflight.getByText("8 积分", { exact: true })).toBeVisible();
    await preflight.getByRole("button", { name: "定位镜头卡" }).click();
    await expect(page.locator("#video-card-room")).toBeVisible();
    await page.getByRole("button", { name: "比较视频候选" }).click();
    const compare = page.getByRole("region", { name: "候选状态总览" });
    await expect(compare).toContainText("暂无可播放");
    await compare.getByRole("combobox").selectOption("door");
    await expect(compare.locator("video")).toHaveCount(2);
    await expect(compare.getByText("7 秒 · 0 积分")).toBeVisible();
    await compare.getByRole("checkbox", { name: "候选 3 · 历史 v1" }).check();
    await expect(compare.locator("video")).toHaveCount(3);
    const fourth = compare.getByRole("checkbox", { name: "候选 4 · 历史 v1" });
    await expect(fourth).toBeDisabled();
    await compare.getByRole("checkbox", { name: "候选 2 · 当前 v2" }).uncheck();
    await fourth.check();
    await expect(compare.locator("video").last()).toHaveAttribute(
      "src",
      "/fourth.mp4"
    );
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth)
    ).toBeLessThanOrEqual(width);
    await compare
      .getByRole("button", { name: "查看候选 4 · 历史 v1的审片记录" })
      .click();
    await expect(
      page.getByRole("combobox", { name: "审看片段版本" })
    ).toHaveValue("fourth");
    await expect(
      page.getByText("候选对应旧版分镜，请核对版本。")
    ).toBeVisible();
    await page.getByRole("checkbox", { name: "自动保存" }).uncheck();
    await page.getByRole("textbox", { name: "画板名称" }).fill("尚未保存");
    await inspect.click();
    await expect(preflight).toContainText("请先保存画板");
    expect(requests).toBe(2);
  });
}
