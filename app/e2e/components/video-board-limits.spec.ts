import { expect, test } from "@playwright/test";
import {
  expectReady,
  openClip,
  saveByHand,
  saveChanges,
} from "./video-studio-page";

for (const width of [375, 1440]) {
  test(`画板 ${width} 图片超过模型上限时说清去掉几张，换模型不丢图`, async ({
    page,
  }) => {
    await page.setViewportSize({ width, height: 900 });
    const endpoint = "/api/projects/board-project/video-board";
    const defaults = {
      duration: 8,
      aspectRatio: "9:16",
      videoConfigId: "muse",
    };
    const refs = Array.from({ length: 10 }, (_, i) => ({
      id: "r" + i,
      name: "灯塔",
      type: "image",
      alias: "@灯塔-" + (i + 1),
      mediaId: "image-" + i,
      manual: true,
    }));
    const first = {
      id: "first",
      title: "夜航",
      prompt: "夜幕降临。",
      sourceSceneIds: [],
      references: [refs[0]],
      ...defaults,
    };
    const second = {
      ...first,
      id: "second",
      title: "灯塔",
      references: refs,
      predecessorCardId: "first",
    };
    let saved = { name: "测试", cards: [first, second], defaults };
    let version = 1;
    let posts = 0;
    await page.route("**/api/ai-models/configs", (route) =>
      route.fulfill({
        json: {
          configs: [
            {
              id: "muse",
              selectedModel: "muse-video",
              testStatus: "SUCCESS",
              provider: {
                category: "VIDEO",
                name: "Muse",
                apiProtocol: "muse2api",
                models: [],
              },
            },
            {
              id: "h3-max",
              selectedModel: "minimax-h3-max",
              testStatus: "SUCCESS",
              provider: {
                category: "VIDEO",
                name: "H3 Max",
                apiProtocol: "minimax2api",
                models: [],
              },
            },
          ],
        },
      })
    );
    await page.route("**" + endpoint, (route) => {
      if (route.request().method() === "POST") {
        saved = route.request().postDataJSON().document;
        version++;
      }
      return route.fulfill({
        json: {
          board: {
            id: "board",
            version,
            document: saved,
            history: [],
            assets: [],
          },
        },
      });
    });
    await page.route("**" + endpoint + "/generate", (route) => {
      if (route.request().method() === "POST") posts++;
      return route.fulfill({ json: { groups: [] } });
    });
    await page.goto("/video-board.html");
    await saveByHand(page);
    await page.getByLabel("看第 2 段").click();
    await openClip(page);
    const used = page.getByRole("region", { name: "这一段用到的" });
    await expect(page.getByText(/这一段还不能拍/)).toContainText("请去掉 1 张");
    await page
      .locator("summary", { hasText: "开场画面和接着上一段拍" })
      .click();
    await page.getByLabel("接着哪一段的最后一帧拍").selectOption("");
    await page.getByLabel("开场画面").selectOption("r0");
    await expect(used).toContainText("会发给模型 10 张，最多 10 张");
    await expectReady(page, true);
    await page.getByRole("button", { name: "Muse", exact: true }).click();
    await page.getByRole("button", { name: /H3 Max/ }).click();
    await expect(used).toContainText("只收一张图");
    await expectReady(page, false);
    await expect(used.getByRole("listitem")).toHaveCount(10);
    await saveChanges(page);
    await expect.poll(() => version).toBe(2);
    expect(saved.cards[1].references).toEqual(refs);
    expect(posts).toBe(0);
  });
}
