import { expect, test } from "@playwright/test";

const endpoint = "/api/projects/board-project";
const card = {
  id: "first",
  title: "病房对峙",
  prompt: "周建国走进病房。",
  sourceSceneIds: [],
  references: [],
  duration: 10,
  aspectRatio: "9:16",
};
const check = {
  available: true,
  version: 1,
  ready: false,
  clips: [
    {
      cardId: "first",
      title: "病房对峙",
      key: "E01/S01",
      duration: 13,
      references: 1,
      issues: [
        {
          level: "block",
          message: "人物“周建国”没有绑定图片，请先选择人物图。",
        },
        {
          level: "notice",
          message: "镜头合计 13 秒，卡片写的是 10 秒，导入时设为 13 秒。",
        },
      ],
    },
  ],
};

for (const available of [true, false])
  test(`即梦画布导入核对 ${available ? "列出要处理的片段" : "对其他账号不显示"}`, async ({
    page,
  }) => {
    await page.route("**/api/**", (route) => {
      const { pathname } = new URL(route.request().url());
      if (pathname === `${endpoint}/jimeng-canvas`)
        return route.fulfill({
          json: available ? check : { available: false },
        });
      if (pathname === `${endpoint}/video-board`)
        return route.fulfill({
          json: {
            board: {
              id: "board",
              version: 1,
              document: {
                name: "测试",
                cards: [card],
                defaults: { duration: 8, aspectRatio: "9:16" },
              },
              history: [],
              assets: [],
            },
          },
        });
      return route.fulfill({ json: { configs: [], groups: [] } });
    });
    const answered = page.waitForResponse(`**${endpoint}/jimeng-canvas`);
    await page.goto("/video-board.html");
    await answered;
    const panel = page.getByRole("region", { name: "即梦画布导入核对" });
    if (!available) {
      await expect(page.getByText("新卡默认设置")).toBeVisible();
      await expect(panel).toHaveCount(0);
      return;
    }
    await expect(panel.getByRole("status")).toHaveText(
      "1 段里有 1 段需要先处理。"
    );
    await expect(panel).toContainText("需处理：人物“周建国”没有绑定图片");
    await expect(panel).toContainText("提示：镜头合计 13 秒");
    await expect(
      panel.getByRole("button", { name: /E01\/S01 · 病房对峙 · 13 秒/ })
    ).toBeVisible();
    await panel.screenshot({ path: test.info().outputPath("panel.png") });
  });
