import { expect, test, type Page } from "@playwright/test";
import {
  openMore,
  saveByHand,
  saveChanges,
  expectWords,
} from "./video-studio-page";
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
  let generates = 0;
  await page.route("**/api/**", async (route) => {
    const path = new URL(route.request().url()).pathname;
    if (path.endsWith("/video-board")) {
      if (route.request().method() === "POST") {
        saved = route.request().postDataJSON().document;
        version++;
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
  test(`这一段用到的 ${width}：加图、不用、还是要用，保存后还在`, async ({
    page,
  }) => {
    await page.setViewportSize({ width, height: 900 });
    const state = await mockBoard(page);
    await page.goto("/video-board.html");
    await saveByHand(page);
    await page.getByLabel("看第 2 段").click();
    const used = page.getByRole("region", { name: "这一段用到的" });
    const picker = page.getByRole("dialog");
    for (const [kind, name] of [
      ["角色", "叶禾"],
      ["场景", "旧戏院"],
      ["道具", "怀表"],
    ]) {
      await used.getByRole("button", { name: "加一样" }).click();
      await picker.getByRole("tab", { name: kind }).click();
      await picker.getByLabel("按名字找").fill(name);
      await picker
        .getByRole("button", { name: `用${name}，主图`, exact: true })
        .click();
      await expect(
        used.getByRole("listitem", { name, exact: true })
      ).toContainText(kind);
    }
    await used.getByRole("button", { name: "这一段不用怀表" }).click();
    await expect(used).toContainText("这一段不用：怀表");
    const words = page.getByRole("textbox", { name: "这一段的文字" });
    await words.press("End");
    await words.pressSequentially("@旧戏");
    await picker.getByRole("button", { name: "旧戏院，主图" }).click();
    await expectWords(page, /@旧戏院-1/);
    await saveChanges(page);
    await expect.poll(() => state().version).toBe(2);
    expect(state().saved.cards[0].references).toEqual([]);
    expect(state().saved.cards[1].references.map((ref) => ref.kind)).toEqual([
      "character",
      "location",
    ]);
    await page.reload();
    await page.getByLabel("看第 2 段").click();
    await expect(used).toContainText("这一段不用：怀表");
    await used.getByRole("button", { name: "这一段还是要用怀表" }).click();
    await expect(used).not.toContainText("这一段不用");
    expect(
      await page.evaluate(
        () => document.documentElement.scrollWidth <= innerWidth
      )
    ).toBe(true);
    expect(state().generates).toBe(0);
  });
}

test("要导入的片段列出逐段已审素材与待补项，采用后还用原来的", async ({
  page,
}) => {
  const state = await mockBoard(page);
  await page.goto("/video-board.html");
  await saveByHand(page);
  const boards = parseBoardTable(
    [
      "集,场次,场景,开始,结束,画面",
      "1,1,旧戏院,0,5,叶禾抬手。特写怀表，背景放着纸杯。",
      "1,1,旧戏院,5,10,叶禾回头看见小苏。",
    ].join("\n")
  );
  boards[0].scenes[0].characters = ["叶禾", "小苏"];
  boards[0].scenes[0].props = ["怀表", "纸杯"];
  await openMore(page, "导入分镜文件");
  await page.getByLabel("导入分镜文件").setInputFiles({
    name: "分镜.json",
    mimeType: "application/json",
    buffer: Buffer.from(JSON.stringify({ ...emptyTimedDocument, boards })),
  });
  const preview = page.getByRole("region", { name: "要导入的片段" });
  await expect(preview).toContainText("配好 3 张");
  await expect(preview).toContainText("角色「小苏」");
  await expect(preview).not.toContainText("道具「纸杯」");
  await preview.getByRole("button", { name: "加进来" }).click();
  await saveChanges(page);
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
