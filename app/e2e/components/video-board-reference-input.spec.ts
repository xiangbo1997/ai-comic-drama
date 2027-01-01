import { expect, test } from "@playwright/test";
import { openClip, saveByHand } from "./video-studio-page";
for (const width of [390, 1366]) {
  test(`${width}px 预览图片用途与起画顺序，保留原稿`, async ({ page }) => {
    await page.setViewportSize({ width, height: 900 });
    const references = [
      {
        id: "face",
        type: "image",
        alias: "@秀兰-1",
        name: "秀兰",
        mediaId: "face",
        contentHash: "face-hash",
        purpose: "正脸特写",
        kind: "character",
      },
      {
        id: "back",
        type: "image",
        alias: "@秀兰-2",
        name: "秀兰",
        mediaId: "back",
        contentHash: "back-hash",
        purpose: "背面全身",
        kind: "character",
      },
    ];
    const prompt = "@秀兰-1停下，@秀兰-2转身。";
    const boardDocument = {
      name: "用途验收",
      defaults: { duration: 8, aspectRatio: "9:16" },
      cards: [
        {
          id: "card",
          title: "视角",
          prompt,
          references,
          duration: 8,
          aspectRatio: "9:16",
          sourceSceneIds: [],
        },
      ],
    };
    await page.route("**/api/**", (route) => {
      const path = new URL(route.request().url()).pathname;
      if (path.endsWith("/video-board"))
        return route.fulfill({
          json: {
            board: {
              id: "board",
              version: 1,
              document: boardDocument,
              history: [],
              assets: [],
            },
          },
        });
      if (path.endsWith("/generate"))
        return route.fulfill({ json: { groups: [] } });
      if (path.endsWith("/configs"))
        return route.fulfill({ json: { configs: [] } });
      return route.fulfill({ json: {} });
    });
    await page.goto("/video-board.html");
    await saveByHand(page);
    await openClip(page);
    await page.getByText("看看会发给模型什么", { exact: true }).click();
    const list = page.getByRole("list", { name: "送出图片与用途" });
    await expect(list).toContainText("图1 · 秀兰");
    await expect(list.getByRole("listitem").first()).toContainText("正脸特写");
    await expect(
      list.getByRole("img", { name: "秀兰 · 背面全身" })
    ).toBeVisible();
    await page.getByText("开场画面和接着上一段拍", { exact: true }).click();
    await page.getByLabel("开场画面", { exact: true }).selectOption("back");
    await expect(list.getByRole("listitem").first()).toContainText(
      "背面全身 · 锁定起始构图与可见状态"
    );
    await expect(list.locator("..").locator("pre")).toContainText(
      '[图1] 角色参考："秀兰"；用途："背面全身"'
    );
    await expect(
      page.getByRole("textbox", { name: "这一段的文字" })
    ).toHaveValue(prompt);
    expect(
      await page.evaluate(
        () => document.documentElement.scrollWidth <= window.innerWidth
      )
    ).toBe(true);
  });
}
