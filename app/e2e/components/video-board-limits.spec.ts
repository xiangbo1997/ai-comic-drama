import { expect, test } from "@playwright/test";

for (const width of [375, 1440]) {
  test(`画板 ${width} 单卡和批量预检限制总图片，保留手工参考`, async ({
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
    const card = page.getByRole("article", { name: "生成卡 2" });
    const one = card.getByRole("button", { name: "生成本卡视频", exact: true });
    const all = page.getByRole("button", { name: "生成所选卡片" });
    await page.getByRole("checkbox", { name: "自动保存" }).uncheck();
    await expect(card).toContainText("提交图片 11/10 张，含前卡尾帧");
    await expect(card).toContainText("请移除 1 张图片或拆分卡片");
    await expect(one).toBeDisabled();
    await page.getByRole("checkbox", { name: "选择全部卡片" }).check();
    await expect(all).toBeDisabled();
    await expect(page.getByRole("region", { name: "批量操作" })).toContainText(
      "灯塔"
    );
    await card.getByText("本卡设置、空间锚点与故事版").click();
    await card.getByLabel("前卡尾帧衔接").selectOption("");
    await card.getByLabel("起画图").selectOption("r0");
    await expect(card).toContainText("提交图片 10/10 张，含起画图");
    await expect(one).toBeEnabled();
    await expect(all).toBeEnabled();
    await card.getByRole("button", { name: "Muse", exact: true }).click();
    await card.getByRole("button", { name: /H3 Max/ }).click();
    await expect(card).toContainText("提交图片 10/1 张，含起画图");
    await expect(one).toBeDisabled();
    await expect(all).toBeDisabled();
    await expect(card.getByRole("button", { name: "移除素材" })).toHaveCount(
      10
    );
    await page.getByRole("button", { name: "保存画板" }).click();
    await expect.poll(() => version).toBe(2);
    expect(saved.cards[1].references).toEqual(refs);
    expect(posts).toBe(0);
  });
}
