import { expect, test, type Page } from "@playwright/test";
import { stageCard } from "../../tests/fixtures/stage-card";
import { applyScene, sceneOrderSchema } from "../../src/lib/stage-scene";
import type {
  VideoBoardCard,
  VideoBoardDocument,
} from "../../src/lib/video-board";

// 没有显卡的机器用软件画 3D。
test.use({
  launchOptions: {
    ...(process.env.PW_CHROME && { executablePath: process.env.PW_CHROME }),
    args: [
      "--use-gl=angle",
      "--use-angle=swiftshader",
      "--enable-unsafe-swiftshader",
    ],
  },
});

const PIXEL = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==",
  "base64"
);
async function open(
  page: Page,
  options: {
    muse?: boolean;
    tool?: string;
    slow?: number;
    cards?: VideoBoardCard[];
  } = {}
) {
  const card = stageCard();
  let saved: VideoBoardDocument = {
    name: "第 1 集",
    defaults: { duration: 9, aspectRatio: "9:16" },
    cards: options.cards ?? [card],
  };
  let version = 1;
  const calls: { path: string; body: string }[] = [];
  await page.route("**/api/**", async (route) => {
    const request = route.request();
    const path = new URL(request.url()).pathname;
    if (request.method() === "POST")
      calls.push({ path, body: request.postData() ?? "" });
    if (path.endsWith("/video-board")) {
      if (request.method() === "POST") {
        saved = request.postDataJSON().document;
        version++;
      }
      return route.fulfill({
        json: {
          board: { id: "b", version, document: saved, history: [], assets: [] },
        },
      });
    }
    if (path.endsWith("/stage-words")) {
      const { stage, shot, words } = request.postDataJSON();
      // 文字模型该列出的事，摆法用真的。
      const done = applyScene(
        stage,
        shot,
        "9:16",
        sceneOrderSchema.parse(
          words.startsWith("桌子")
            ? { props: [{ do: "move", name: "桌子", shift: "right" }] }
            : {
                props: [{ do: "add", name: "桌子", x: "center", z: "middle" }],
                people: [
                  { who: "妈妈", x: "left", z: "middle", pose: "sit" },
                  { who: "小满", near: "门", face: "妈妈" },
                ],
                cameras: [{ size: "全景", subject: "所有人" }],
                missing: ["灯光暗一点"],
              }
        )
      );
      return route.fulfill({ json: { ...done, changed: true } });
    }
    if (path.endsWith("/stage-frame")) {
      if (request.postDataJSON().action === "create" && options.slow)
        await new Promise((done) => setTimeout(done, options.slow));
      return route.fulfill({
        json:
          request.postDataJSON().action === "quote"
            ? {
                cost: 12,
                model: "image",
                used: ["小满", "妈妈", "客厅"],
                skipped: [],
                hash: "h",
              }
            : {
                cost: 12,
                reference: {
                  id: "frame",
                  type: "image",
                  alias: "@第 1 镜首帧-1",
                  name: "第 1 镜首帧",
                  mediaId: "upload:frame",
                  contentHash: "f".repeat(64),
                  manual: true,
                  purpose: "站位首帧，第 1 镜首帧",
                },
              },
      });
    }
    if (path.endsWith("/video-board/media")) {
      if (request.method() === "GET")
        return route.fulfill({ contentType: "image/png", body: PIXEL });
      return route.fulfill({
        json: (request.postData() ?? "").includes("previs")
          ? {
              media: {
                id: "00000000-0000-4000-8000-000000000001",
                kind: "video",
                name: "白模预演.mp4",
                contentHash: "a".repeat(64),
              },
            }
          : {
              reference: {
                id: "guide",
                type: "image",
                alias: "@白模-1",
                name: "白模",
                kind: "prop",
                mediaId: "upload:00000000-0000-4000-8000-000000000002",
                contentHash: "b".repeat(64),
                manual: true,
              },
            },
      });
    }
    if (path.endsWith("/credits"))
      return route.fulfill({ json: { credits: 500 } });
    if (path.endsWith("/generate"))
      return route.fulfill({ json: { groups: [] } });
    if (path.endsWith("/configs"))
      return route.fulfill({
        json: {
          configs: options.muse
            ? [
                {
                  id: "muse",
                  selectedModel: "muse-video",
                  isDefault: true,
                  testStatus: "SUCCESS",
                  provider: {
                    category: "VIDEO",
                    name: "Muse",
                    apiProtocol: "muse2api",
                    models: [],
                  },
                },
              ]
            : [],
        },
      });
    if (path.includes("/media/"))
      return route.fulfill({ contentType: "image/png", body: PIXEL });
    return route.fulfill({ json: {} });
  });
  await page.goto("/video-board.html");
  await page
    .getByRole("button", { name: options.tool ?? "站位导演台" })
    .click();
  const desk = page.getByRole("dialog");
  await expect(
    desk.getByRole("button", { name: "小满，可以拖" })
  ).toBeVisible();
  await expect(desk.getByText("正在打开 3D")).toHaveCount(0);
  return { desk, saved: () => saved, calls };
}
const snap = async (page: Page, name: string) => {
  const folder = process.env.DESK_SHOTS;
  if (!folder) return;
  await page.waitForTimeout(1200);
  await page.screenshot({ path: `${folder}/${name}.png` });
};

test("电脑上按分镜摆好，拖人、改镜头后只写回改过的镜头", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  const { desk, saved } = await open(page);
  await snap(page, "站位导演台-电脑");
  await expect(desk.getByRole("button", { name: "没有改动" })).toBeDisabled();
  // 拖小满。
  const box = (await desk
    .getByRole("button", { name: "小满，可以拖" })
    .boundingBox())!;
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.down();
  await page.mouse.move(
    box.x + box.width / 2 - 20,
    box.y + box.height / 2 + 60,
    { steps: 6 }
  );
  await page.mouse.up();
  await expect(desk.getByRole("heading", { name: "小满" })).toBeVisible();
  await snap(page, "站位导演台-选中人物");
  // 一次拖动算一步。
  await desk.getByRole("button", { name: "撤销" }).click();
  await expect(desk.getByRole("button", { name: "没有改动" })).toBeVisible();
  await desk.getByRole("button", { name: "重做" }).click();
  await desk.getByLabel("姿势").selectOption("fold");
  await desk.getByRole("button", { name: "镜头 2" }).click();
  await desk.getByRole("button", { name: "去调镜头" }).click();
  await desk
    .getByRole("group", { name: "拍多大" })
    .getByRole("button", { name: "特写", exact: true })
    .click();
  await desk.getByRole("button", { name: "保存", exact: true }).click();
  await expect(desk.getByText("存好了")).toBeVisible();
  await expect.poll(() => saved().cards[0].stage?.version).toBe(1);
  const { shots } = saved().cards[0].direction!;
  expect(shots[1].size).toBe("特写");
  expect(shots[0].size).toBe("全景");
  expect(shots[0].stateBefore!.characters[0].pose).toBe("抱着胳膊");
  expect(shots[0].stateBefore!.characters[1].position).toBe("客厅沙发上");
});

test("没改就关不留痕迹，改了会先问", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  const { desk, saved, calls } = await open(page);
  await desk.getByRole("button", { name: "关闭导演台" }).click();
  await expect(desk).toHaveCount(0);
  expect(
    calls.filter(({ path }) => path.endsWith("/video-board"))
  ).toHaveLength(0);
  await page.getByRole("button", { name: "站位导演台" }).click();
  await desk.getByRole("button", { name: "小满，可以拖" }).focus();
  await page.keyboard.press("ArrowLeft");
  await desk.getByRole("button", { name: "关闭导演台" }).click();
  await expect(desk.getByText("改动还没保存")).toBeVisible();
  await desk.getByRole("button", { name: "不要这些改动" }).click();
  await expect(desk).toHaveCount(0);
  expect(saved().cards[0].stage).toBeUndefined();
});

test("真实首帧先报价，同意后设成开场画面", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  const { desk, saved, calls } = await open(page);
  await desk.getByRole("button", { name: "生成真实首帧，先报价" }).click();
  await expect(desk.getByText("12 积分").first()).toBeVisible();
  expect(calls.filter(({ body }) => body.includes('"create"'))).toHaveLength(0);
  await desk.getByRole("button", { name: "同意，花 12 积分" }).click();
  await expect(desk.getByText("已经设成这一段的开场画面")).toBeVisible();
  await expect.poll(() => saved().cards[0].startImageReferenceId).toBe("frame");
});

test("拍摄导演台：安排走位和推镜头，播放，出白模视频", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  const { desk, saved, calls } = await open(page, {
    muse: true,
    tool: "拍摄导演台",
  });
  await desk
    .getByRole("group", { name: "镜头怎么动" })
    .getByRole("button", { name: "推近" })
    .click();
  await desk
    .getByLabel("摆位")
    .getByRole("button", { name: "小满", exact: true })
    .click();
  await desk.getByRole("button", { name: "走到别处" }).click();
  await expect(
    desk.getByRole("button", { name: "小满走到这里，可以拖" })
  ).toBeVisible();
  await snap(page, "拍摄导演台-电脑");
  await desk.getByRole("slider", { name: "播到哪里" }).fill("1.5");
  await expect(desk.getByText("这块表是谁的？").first()).toBeVisible();
  await snap(page, "拍摄导演台-播放中");
  await desk.getByRole("button", { name: "从这里播" }).click();
  await expect(desk.getByRole("button", { name: "停下" })).toBeVisible();
  await desk.getByRole("button", { name: "停下" }).click();
  for (const shot of [1, 2, 3]) {
    await desk
      .getByRole("button", { name: new RegExp(`^镜头 ${shot}`) })
      .click();
    await desk.getByLabel(`镜头 ${shot} 拍几秒`).fill("0.5");
  }
  await desk.getByRole("button", { name: "让 Muse 照着这样拍" }).click();
  await expect(desk.getByText("会一起发给 Muse")).toBeVisible({
    timeout: 25_000,
  });
  expect(calls.some(({ body }) => body.includes("previs"))).toBe(true);
  await expect
    .poll(() => saved().cards[0].muse?.media[0]?.name)
    .toBe("白模预演.mp4");
  const [shot] = saved().cards[0].direction!.shots;
  expect(shot.movement).toContain("推");
  expect(shot.performance).toContain("走位：小满从");
});

test("手机上两个台都能用，不横向滚动", async ({ page }) => {
  const { desk } = await open(page);
  await snap(page, "站位导演台-手机");
  await desk.getByRole("tab", { name: "拍摄" }).click();
  await expect(desk.getByRole("button", { name: "从这里播" })).toBeVisible();
  await snap(page, "拍摄导演台-手机");
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= window.innerWidth
    )
  ).toBe(true);
});

test("打不开 3D 时用简图，照样能摆", async ({ page }) => {
  await page.addInitScript(() => {
    HTMLCanvasElement.prototype.getContext = () => null;
  });
  await page.setViewportSize({ width: 1440, height: 900 });
  const { desk } = await open(page);
  await expect(desk.getByText("这台设备打不开 3D，先看简图")).toBeVisible();
  await expect(desk.getByRole("button", { name: "存白模图" })).toBeDisabled();
  await desk.getByRole("button", { name: "小满，可以拖" }).focus();
  await page.keyboard.press("ArrowDown");
  await expect(
    desk.getByRole("button", { name: "保存", exact: true })
  ).toBeEnabled();
  await snap(page, "打不开3D");
});

test("首帧画着的时候接着挪人，画好后不把摆位盖回去", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  const { desk, saved } = await open(page, { slow: 6000 });
  await desk.getByRole("button", { name: "生成真实首帧，先报价" }).click();
  await desk.getByRole("button", { name: "同意，花 12 积分" }).click();
  await expect(desk.getByText("正在画，大约一分钟")).toBeVisible();
  await desk.getByRole("button", { name: "小满，可以拖" }).focus();
  await page.keyboard.press("ArrowDown");
  await desk.getByRole("button", { name: "保存", exact: true }).click();
  await expect.poll(() => saved().cards[0].stage?.version).toBe(1);
  const place = () => saved().cards[0].stage!.shots[0].people[0].from.z;
  const moved = place();
  await desk.getByRole("button", { name: "关闭导演台" }).click();
  await expect(desk.getByText("首帧还在画")).toBeVisible();
  await desk.getByRole("button", { name: "先关掉" }).click();
  await expect(desk).toHaveCount(0);
  await expect.poll(() => saved().cards[0].startImageReferenceId).toBe("frame");
  expect(place()).toBe(moved);
});

test("播到哪一镜就改哪一镜，秒数能撤销", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  const { desk } = await open(page, { tool: "拍摄导演台" });
  const clip = (shot: number) =>
    desk
      .getByRole("group", { name: "镜头", exact: true })
      .getByRole("button", { name: new RegExp(`^镜头 ${shot}`) });
  await desk.getByRole("slider", { name: "播到哪里" }).fill("4");
  await expect(clip(2)).toHaveAttribute("aria-pressed", "true");
  await desk.getByRole("tab", { name: "站位" }).click();
  await expect(clip(2)).toHaveAttribute("aria-pressed", "true");
  await desk.getByRole("tab", { name: "拍摄" }).click();
  const seconds = desk.getByLabel("镜头 2 拍几秒");
  await seconds.fill("");
  await seconds.pressSequentially("12");
  await expect(seconds).toHaveValue("12");
  await expect(clip(2)).toContainText("12 秒");
  await expect(desk.getByText("超过这一段的")).toBeVisible();
  await seconds.blur();
  await desk.getByRole("button", { name: "撤销" }).click();
  await expect(clip(2)).toContainText("3 秒");
  // 拖过时间轴以后，直接按住人就能接着摆。
  await desk.getByRole("slider", { name: "播到哪里" }).fill("1");
  const box = (await desk
    .getByRole("button", { name: "小满，可以拖" })
    .boundingBox())!;
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2 + 50, {
    steps: 4,
  });
  await page.mouse.up();
  await expect(
    desk.getByRole("button", { name: "保存", exact: true })
  ).toBeEnabled();
  await expect(clip(1)).toHaveAttribute("aria-pressed", "true");
});

test("一句话搭场景，再说一句接着改，能撤销，保存才写回", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  const { desk, saved } = await open(page);
  const words = desk.getByLabel("一句话说怎么摆");
  await words.fill(
    "客厅，桌子在中间，妈妈坐左边，小满站门口看着她，镜头拍全景，灯光暗一点"
  );
  await desk.getByRole("button", { name: "照这样摆" }).click();
  await expect(desk.getByText("没做到的：灯光暗一点")).toBeVisible();
  for (const name of ["桌子", "椅子", "门"])
    await expect(
      desk.getByLabel("摆位").getByRole("button", { name, exact: true })
    ).toBeVisible();
  await snap(page, "一句话搭场景-电脑");
  await words.fill("桌子往右挪一点");
  await desk.getByRole("button", { name: "照这样摆" }).click();
  await expect(words).toHaveValue("");
  await desk.getByRole("button", { name: "撤销" }).click();
  expect(saved().cards[0].stage).toBeUndefined();
  await desk.getByRole("button", { name: "保存", exact: true }).click();
  await expect.poll(() => saved().cards[0].stage?.version).toBe(1);
  const [card] = saved().cards;
  const table = card.stage!.props.find(({ name }) => name === "桌子")!;
  expect(table.x).toBe(0);
  const [shot] = card.direction!.shots;
  expect(shot.performance).toContain("桌子在画面中间");
  expect(shot.stateBefore!.characters[1]).toMatchObject({
    name: "妈妈",
    screenSide: "left",
    pose: "坐着",
  });
});

/** 第二段的妈妈从沙发跑到了门口，怀表也换了手，左右还反了。 */
function broken() {
  const cards = ["one", "two"].map((id, n) => ({
    ...stageCard(),
    id,
    title: `第 ${n + 1} 段`,
    shotSources: [0, 1, 2].map((i) => ({
      episodeId: "e",
      sceneId: "s",
      segmentId: id,
      shotId: `${id}-${i}`,
      startMs: (n * 3 + i) * 3000,
      endMs: (n * 3 + i + 1) * 3000,
    })),
  }));
  for (const shot of cards[1].direction!.shots)
    for (const state of [shot.stateBefore!, shot.stateAfter!]) {
      Object.assign(state.characters[1], { position: "门口", pose: "站着" });
      state.props[0].holder = "妈妈";
    }
  return cards;
}
test("开拍前列出接不上的镜头，一次改好，改完不再提醒", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  const { desk, saved } = await open(page, { cards: broken() });
  await desk.getByRole("button", { name: "关闭导演台" }).click();
  const cuts = page.getByRole("region", { name: "镜头衔接" });
  await expect(cuts).toContainText("2 处前后两镜接不上");
  await expect(cuts).toContainText("第 1 段第 3 镜接第 2 段第 1 镜");
  await expect(cuts).toContainText("怀表上一镜在小满手里，这一镜在妈妈手里");
  await cuts.scrollIntoViewIfNeeded();
  await snap(page, "镜头衔接-电脑");
  // 自己改时直接打开那一段那一镜。
  await cuts.getByRole("button", { name: "自己改" }).first().click();
  await expect(desk).toContainText("第 2 段");
  await expect(desk.getByLabel("这一镜的提醒")).toContainText("接上一段");
  await snap(page, "导演台里的衔接提醒");
  // 台上也能直接改好，先不存。
  for (const text of ["妈妈上一镜", "怀表上一镜"])
    await desk
      .getByRole("button", { name: new RegExp(`^改好：${text}`) })
      .click();
  await expect(desk.getByText("接上一段")).toHaveCount(0);
  await snap(page, "导演台里改好衔接");
  await desk.getByRole("button", { name: "关闭导演台" }).click();
  await desk.getByRole("button", { name: "不要这些改动" }).click();
  await cuts.getByRole("button", { name: "都帮我改好" }).click();
  await expect(page.getByText("改好了 2 处，动的是第 2 段")).toBeVisible();
  await expect(cuts).toHaveCount(0);
  await expect
    .poll(
      () =>
        saved().cards[1].direction!.shots[0].stateBefore!.characters[1].position
    )
    .toBe("客厅沙发上");
});

test("手机上一句话和衔接清单都放得下", async ({ page }) => {
  const { desk } = await open(page, { cards: broken() });
  await expect(desk.getByLabel("一句话说怎么摆")).toBeVisible();
  await snap(page, "一句话搭场景-手机");
  await desk.getByRole("button", { name: "关闭导演台" }).click();
  const cuts = page.getByRole("region", { name: "镜头衔接" });
  await expect(cuts).toBeVisible();
  await cuts.evaluate((node) => node.scrollIntoView({ block: "center" }));
  await snap(page, "镜头衔接-手机");
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= window.innerWidth
    )
  ).toBe(true);
});
