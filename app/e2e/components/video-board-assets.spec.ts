import { expect, test, type Page } from "@playwright/test";
import {
  emptyTimedDocument,
  parseBoardTable,
} from "../../src/lib/timed-storyboard";

const original = "叶禾在戏院门口停步。";
const assets = [
  ["character", "叶禾"],
  ["location", "旧戏院"],
  ["prop", "怀表"],
  ["prop", "怀表盒"],
].map(([kind, name], index) => ({
  kind,
  name,
  assetId: "asset-" + index,
  revisionId: "revision-" + index,
  definition: {},
  images: [
    {
      variantId: "variant-" + index,
      variantName: "主图",
      mediaId: "image-" + index,
      contentHash: String(index + 1).repeat(64),
      autoBind: true,
    },
  ],
}));

async function mockBoard(page: Page) {
  const defaults = { duration: 5, aspectRatio: "9:16" };
  let saved = {
    name: "旧戏院",
    defaults,
    importWarnings: [] as { name: string; cardId: string }[],
    cards: ["回忆", "告别"].map((title, index) => ({
      id: "card-" + index,
      title,
      prompt: original,
      sourceSceneIds: [],
      references: [] as { kind: string; mediaId: string }[],
      ...defaults,
    })),
  };
  let version = 1;
  let reads = 0;
  let generates = 0;
  await page.route("**/api/**", async (route) => {
    const path = new URL(route.request().url()).pathname;
    if (path.endsWith("/video-board")) {
      if (route.request().method() === "POST") {
        saved = route.request().postDataJSON().document;
        version++;
      } else if (++reads === 2) {
        return route.fulfill({
          status: 500,
          json: { error: "素材服务暂不可用" },
        });
      }
      return route.fulfill({
        json: {
          board: { id: "board", version, document: saved, history: [], assets },
        },
      });
    }
    if (path.endsWith("/generate")) {
      if (route.request().method() === "POST") generates++;
      return route.fulfill({ json: { groups: [] } });
    }
    if (path.endsWith("/configs"))
      return route.fulfill({ json: { configs: [] } });
    if (path.startsWith("/api/asset-media/"))
      return route.fulfill({
        contentType: "image/svg+xml",
        body: '<svg xmlns="http://www.w3.org/2000/svg" width="60" height="60"><rect width="60" height="60" fill="#64748b"/></svg>',
      });
    return route.fulfill({ json: {} });
  });
  return () => ({ saved, version, generates });
}

for (const width of [375, 1440]) {
  test(`画板 ${width} 将角色、场景和道具关联到指定片段，正文引用可替换并保存`, async ({
    page,
  }) => {
    await page.setViewportSize({ width, height: 900 });
    const state = await mockBoard(page);
    await page.goto("/video-board.html");
    await page.getByLabel("自动保存").uncheck();
    const library = page.getByRole("region", { name: "本集素材", exact: true });
    const card = page.getByRole("article", { name: "生成卡 2", exact: true });
    const prompt = card.getByLabel("卡片提示词");
    const picker = card.getByRole("region", { name: "选择引用素材" });
    await prompt.focus();
    await expect(library.getByLabel("关联到片段")).toHaveValue("card-1");
    await library.getByRole("button", { name: "切换素材网格" }).click();
    await library.getByRole("button", { name: "角色", exact: true }).click();
    await expect(
      library.getByRole("button", { name: "将怀表加入本段" })
    ).toHaveCount(0);
    await library.getByRole("button", { name: "将叶禾加入本段" }).click();
    await expect(
      library.getByRole("button", { name: "叶禾 已在本段" })
    ).toBeDisabled();
    await library.getByRole("button", { name: "刷新素材" }).click();
    await expect(library).toContainText("刷新失败");
    await library.getByRole("button", { name: "刷新素材" }).click();
    await expect(library).toContainText("素材已刷新");
    await expect(
      library.getByRole("button", { name: "叶禾 已在本段" })
    ).toBeDisabled();
    for (const [kind, category, name] of [
      ["location", "场景", "旧戏院"],
      ["prop", "道具", "怀表"],
    ]) {
      await card
        .getByRole("button", { name: "关联" + category, exact: true })
        .click();
      await expect(picker.getByLabel("素材类型")).toHaveValue(kind);
      await expect(picker.getByRole("button", { name: /叶禾/ })).toHaveCount(0);
      await picker.getByLabel("搜索待关联素材").fill(name);
      await picker
        .getByRole("button", {
          name: new RegExp(name + ".*" + category + "图片"),
        })
        .first()
        .click();
      await expect(picker).toHaveCount(0);
      await expect(prompt).toHaveValue(original);
    }
    await prompt.focus();
    await prompt.press("End");
    await card
      .getByRole("button", { name: "在正文插入道具引用 @怀表-1" })
      .click();
    await expect(prompt).toHaveValue(original + "@怀表-1");
    await card.getByText("查看与替换正文引用", { exact: true }).click();
    await card.getByRole("button", { name: "替换此处", exact: true }).click();
    await picker.getByRole("button", { name: /怀表盒.*道具图片/ }).click();
    await expect(prompt).toHaveValue(original + "@怀表盒-1");
    await card.getByText("核对提交图片和提示词", { exact: true }).click();
    const manifest = card.getByRole("list", { name: "送出图片与用途" });
    await expect(manifest).toContainText("图2 · 旧戏院");
    await expect(manifest.locator("..").locator("pre")).toContainText(
      '道具参考："怀表盒"'
    );
    await expect(manifest.locator("..").locator("pre")).toContainText(
      '场景参考："旧戏院"'
    );
    await page.getByRole("button", { name: "保存画板", exact: true }).click();
    await expect.poll(() => state().version).toBe(2);
    expect(state().saved.cards[0].references).toEqual([]);
    expect(state().saved.cards[1].references.map((ref) => ref.kind)).toEqual([
      "character",
      "location",
      "prop",
      "prop",
    ]);
    await page.reload();
    await expect(prompt).toHaveValue(original + "@怀表盒-1");
    await expect(
      card.getByRole("button", { name: "在正文插入场景引用 @旧戏院-1" })
    ).toBeVisible();
    expect(
      await page.evaluate(
        () => document.documentElement.scrollWidth <= innerWidth
      )
    ).toBe(true);
    expect(state().generates).toBe(0);
  });
}

test("分镜导入预览列出逐段已审素材与待补项，采用后保留原文", async ({
  page,
}) => {
  const state = await mockBoard(page);
  await page.goto("/video-board.html");
  await page.getByLabel("自动保存").uncheck();
  const boards = parseBoardTable(
    [
      "集,场次,场景,开始,结束,画面",
      "1,1,旧戏院,0,5,叶禾抬手。特写怀表，背景放着纸杯。",
      "1,1,旧戏院,5,10,叶禾回头看见小苏。",
    ].join("\n")
  );
  boards[0].scenes[0].characters = ["叶禾", "小苏"];
  boards[0].scenes[0].props = ["怀表", "纸杯"];
  await page.getByLabel("导入分镜文件").setInputFiles({
    name: "分镜.json",
    mimeType: "application/json",
    buffer: Buffer.from(JSON.stringify({ ...emptyTimedDocument, boards })),
  });
  const preview = page.getByRole("region", { name: "分镜导入预览" });
  await expect(preview).toContainText("已匹配 3 张");
  await expect(preview).toContainText("角色「小苏」");
  await expect(preview).not.toContainText("道具「纸杯」");
  await preview.getByRole("button", { name: "采用导入卡片" }).click();
  await page.getByRole("button", { name: "保存画板", exact: true }).click();
  await expect.poll(() => state().version).toBe(2);
  const [first, second] = state().saved.cards.slice(2);
  expect(state().saved.importWarnings).toContainEqual(
    expect.objectContaining({ cardId: second.id, name: "小苏" })
  );
  expect(first.prompt).toContain("叶禾抬手。特写怀表，背景放着纸杯。");
  expect(first.references.map((ref) => ref.kind)).toEqual([
    "character",
    "prop",
    "location",
  ]);
  expect(second.references.map((ref) => ref.kind)).toEqual([
    "character",
    "location",
  ]);
  expect(state().generates).toBe(0);
});

for (const width of [375, 1440]) {
  test(`新建视频画板 ${width} 默认进入整集制作，缺图有占位且可刷新恢复`, async ({
    page,
  }) => {
    await page.setViewportSize({ width, height: 900 });
    let imageAvailable = false;
    await page.route("**/api/**", (route) => {
      const path = new URL(route.request().url()).pathname;
      if (path.endsWith("/video-board"))
        return route.fulfill({
          json: {
            board: {
              id: "video-generation-board-project",
              history: [],
              version: 0,
              document: {
                name: "新画板",
                defaults: { duration: 8, aspectRatio: "9:16" },
                cards: [],
              },
              assets: [assets[2]],
            },
          },
        });
      if (path.endsWith("/generate"))
        return route.fulfill({ json: { groups: [] } });
      if (path.endsWith("/configs"))
        return route.fulfill({ json: { configs: [] } });
      if (path.includes("/asset-media/"))
        return imageAvailable
          ? route.fulfill({
              contentType: "image/svg+xml",
              body: '<svg xmlns="http://www.w3.org/2000/svg" width="48" height="48"><circle cx="24" cy="24" r="22" fill="gold"/></svg>',
            })
          : route.fulfill({ status: 404 });
      return route.fulfill({ json: {} });
    });
    await page.goto("/video-board.html?workspace=video-generation");
    await expect(
      page.getByRole("heading", { name: "整集生产工作台" })
    ).toBeVisible();
    await expect(page.getByLabel("导入分镜文件")).toHaveCount(1);
    await page.getByLabel("自动保存").uncheck();
    await page
      .getByRole("button", { name: "添加片段并进入工作台", exact: true })
      .click();
    await expect(
      page.getByRole("region", { name: "整集时间线" })
    ).toBeVisible();
    await expect(
      page.getByRole("button", { name: "编辑角色站位", exact: true })
    ).toBeVisible();
    if (width === 375)
      await page.getByRole("button", { name: "素材", exact: true }).click();
    const library = page.getByRole("region", { name: "本集素材", exact: true });
    const prop = library.getByRole("button", { name: "将怀表加入本段" });
    await expect(prop).toContainText("缺图");
    imageAvailable = true;
    await library.getByRole("button", { name: "刷新素材" }).click();
    await expect(library).toContainText("素材已刷新");
    await expect(prop).not.toContainText("缺图");
    await prop.click();
    if (width === 375)
      await page.getByRole("button", { name: "预览", exact: true }).click();
    const preview = page.getByRole("region", { name: "片段预览" });
    await expect(preview.getByRole("img", { name: "怀表" })).toBeVisible();
    expect(
      await page.evaluate(
        () => document.documentElement.scrollWidth <= innerWidth
      )
    ).toBe(true);
  });
}
