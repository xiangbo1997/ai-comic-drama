import { expect, test, type Page } from "@playwright/test";
import type { VideoBoardDocument } from "../../src/lib/video-board";

const original =
  "分镜1（3秒）：林昭到达渡口。\n分镜2（5秒）：摊开手心露出钥匙。";

async function mockDirectorBoard(page: Page) {
  const defaults = { duration: 8, aspectRatio: "9:16" } as const;
  let saved: VideoBoardDocument = {
    name: "导演设置验证",
    defaults,
    cards: [
      {
        id: "first",
        title: "渡口",
        prompt: original,
        sourceSceneIds: [],
        references: [
          {
            id: "location",
            alias: "@渡口-1",
            name: "渡口",
            type: "image",
            mediaId: "dock",
            kind: "location",
          },
          {
            id: "prop",
            alias: "@钥匙-1",
            name: "钥匙",
            type: "image",
            mediaId: "key",
            kind: "prop",
          },
        ],
        ...defaults,
      },
    ],
  };
  let version = 1;
  let generated = 0;
  let optimized: unknown;
  let finish = () => {};
  const wait = new Promise<void>((resolve) => {
    finish = resolve;
  });
  await page.route("**/api/**", async (route) => {
    const request = route.request();
    const path = new URL(request.url()).pathname;
    if (path.endsWith("/video-board")) {
      if (request.method() === "POST") {
        saved = request.postDataJSON().document;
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
    }
    if (path.endsWith("/generate")) {
      if (request.method() === "POST") generated++;
      return route.fulfill({ json: { groups: [] } });
    }
    if (path.endsWith("/optimize")) {
      if (request.method() === "GET")
        return route.fulfill({ json: { status: "PROCESSING" } });
      optimized = request.postDataJSON().direction;
      await wait;
      return route.fulfill({ json: { prompt: original + "缓慢推近。" } });
    }
    if (path.endsWith("/configs"))
      return route.fulfill({ json: { configs: [] } });
    if (path.includes("/media/"))
      return route.fulfill({
        contentType: "image/svg+xml",
        body: '<svg xmlns="http://www.w3.org/2000/svg" width="30" height="30"></svg>',
      });
    return route.fulfill({ json: {} });
  });
  return { state: () => ({ saved, version, generated, optimized }), finish };
}

for (const width of [375, 1440]) {
  test(`视频导演 ${width} 逐镜选图、时长拦截、提交预览及刷新恢复`, async ({
    page,
  }) => {
    await page.setViewportSize({ width, height: 900 });
    const { state } = await mockDirectorBoard(page);
    await page.goto("/video-board.html");
    await page.getByLabel("自动保存").uncheck();
    const card = page.getByRole("article", { name: "生成卡 1", exact: true });
    const director = card.locator("details").filter({
      has: page.locator("summary").filter({ hasText: "导演设置 · 站位与镜头" }),
    });
    await director.locator("summary").click();
    await director.getByLabel("导演意图").fill("交代人物与环境的距离");
    await director.getByLabel("角色站位与视线").fill("林昭站在左侧，望向河面");
    await director.getByLabel("轴线侧").selectOption("A");
    await director.getByLabel("镜头时长（秒）").fill("3");
    await director.getByRole("checkbox", { name: /渡口/ }).check();
    await director.getByLabel("选择导演镜头").selectOption("1");
    await director.getByLabel("轴线侧").selectOption("B");
    await expect(director.getByRole("status")).toContainText("过轴动作");
    await director.getByLabel("轴线侧").selectOption("neutral");
    await director.getByRole("checkbox", { name: /钥匙/ }).check();
    await director.getByLabel("镜头时长（秒）").fill("6");
    await expect(director.getByRole("alert")).toContainText("超过本卡 8 秒");
    await director.getByLabel("镜头时长（秒）").fill("5");
    await expect(director.getByRole("alert")).toHaveCount(0);
    await director.getByLabel("道具与状态").fill("钥匙在手心翻转");
    await director.getByLabel("景别", { exact: true }).fill("大特写");
    await director.getByLabel("机位", { exact: true }).fill("俯拍");
    await director.getByLabel("运镜", { exact: true }).fill("缓推");
    await director.getByLabel("焦段", { exact: true }).fill("85mm");
    await card.getByText("核对提交图片和提示词", { exact: true }).click();
    const preview = card
      .getByRole("list", { name: "送出图片与用途" })
      .locator("..")
      .locator("pre");
    await expect(preview).toContainText("镜头1：3秒；本镜参考[图1]");
    await expect(preview).toContainText("镜头2：5秒；本镜参考[图2]");
    await expect(preview).toContainText(
      "角色站位与视线：林昭站在左侧，望向河面"
    );
    await expect(preview).toContainText(
      "景别：大特写；机位：俯拍；运镜：缓推；焦段：85mm"
    );
    await expect(card.getByLabel("卡片提示词")).toHaveValue(original);
    await page.getByRole("button", { name: "保存画板", exact: true }).click();
    await expect.poll(() => state().version).toBe(2);
    expect(
      state().saved.cards[0].direction?.shots.map((s) => s.referenceIds)
    ).toEqual([["location"], ["prop"]]);
    expect(
      await page.evaluate(
        () => document.documentElement.scrollWidth <= innerWidth
      )
    ).toBe(true);
    await page.reload();
    await card.getByRole("button", { name: "编辑角色站位" }).click();
    await expect(director.getByLabel("角色站位与视线")).toBeFocused();
    await expect(director.getByLabel("导演意图")).toHaveValue(
      "交代人物与环境的距离"
    );
    await director.getByRole("button", { name: "下一镜头" }).click();
    await card.getByRole("button", { name: "编辑摄影镜头" }).click();
    await expect(director.getByLabel("景别", { exact: true })).toBeFocused();
    await expect(director.getByLabel("道具与状态")).toHaveValue(
      "钥匙在手心翻转"
    );
    await expect(
      director.getByRole("checkbox", { name: /钥匙/ })
    ).toBeChecked();
    expect(state().generated).toBe(0);
  });
}

test("优化遵从逐镜导演设置，过期的候选保留比较但不能覆盖新稿", async ({
  page,
}) => {
  const mock = await mockDirectorBoard(page);
  await page.goto("/video-board.html");
  await page.getByLabel("自动保存").uncheck();
  await page
    .locator("summary")
    .filter({ hasText: "导演设置 · 站位与镜头" })
    .click();
  await page.getByLabel("导演意图").fill("突出空间距离");
  await page.getByText("AI 提示词优化", { exact: true }).click();
  await page
    .getByRole("button", { name: "生成本卡优化候选", exact: true })
    .click();
  await expect(
    page.getByRole("button", { name: "正在优化本卡提示词…" })
  ).toBeDisabled();
  await expect
    .poll(() => mock.state().optimized)
    .toMatchObject({ shots: [{ intent: "突出空间距离" }] });
  await page.getByLabel("导演意图").fill("改为突出表情");
  mock.finish();
  await expect(page.getByLabel("待采用提示词候选")).toHaveValue(/缓慢推近/);
  await expect(
    page.getByRole("button", { name: "采用候选为当前正文", exact: true })
  ).toBeDisabled();
  await expect(page.getByRole("alert")).toContainText("导演设置已变化");
  await expect(page.getByLabel("卡片提示词")).toHaveValue(original);
  await expect(page.getByLabel("导演意图")).toHaveValue("改为突出表情");
});

for (const width of [375, 1440]) {
  test(`视频导演 ${width} 纠正持物手并在刷新后保留实例`, async ({ page }) => {
    await page.setViewportSize({ width, height: 900 });
    const mock = await mockDirectorBoard(page);
    const [initial] = mock.state().saved.cards;
    const state = (hand: "left" | "right") => ({
      background: "窗外是江面",
      light: "自然光",
      characters: [],
      props: [
        {
          name: "钥匙",
          instanceId: "key-001",
          holder: "林昭",
          hand,
          position: "手心",
          state: "握紧",
        },
      ],
    });
    initial.direction = {
      shots: [{ stateAfter: state("right") }, { stateBefore: state("left") }],
    };
    initial.shotSources = [
      {
        episodeId: "1",
        sceneId: "渡口",
        segmentId: "G1",
        shotId: "S1",
        startMs: 0,
        endMs: 3000,
      },
      {
        episodeId: "1",
        sceneId: "渡口",
        segmentId: "G1",
        shotId: "S2",
        startMs: 3000,
        endMs: 8000,
      },
    ];
    await page.goto("/video-board.html");
    await page.getByLabel("自动保存").uncheck();
    const card = page.getByRole("article", { name: "生成卡 1", exact: true });
    const director = card.locator("details").filter({
      has: page.locator("summary").filter({ hasText: "导演设置 · 站位与镜头" }),
    });
    const openSecond = async () => {
      await director.locator("summary").click();
      await director.getByLabel("选择导演镜头").selectOption("1");
      await director
        .getByRole("button", { name: "编辑入镜和镜末状态" })
        .click();
    };
    await openSecond();
    await expect(director.getByText(/原分镜.*S2/u)).toBeVisible();
    await expect(director.getByRole("status")).toContainText(/右手.*左手/u);
    await director
      .getByRole("combobox", { name: "持物手", exact: true })
      .selectOption("right");
    await expect(director.getByRole("status")).toHaveCount(0);
    await director.getByLabel("道具朝向").fill("齿尖朝外");
    await expect
      .poll(() =>
        page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)
      )
      .toBe(true);
    await page.getByRole("button", { name: "保存画板", exact: true }).click();
    await expect.poll(() => mock.state().version).toBe(2);
    await page.reload();
    await openSecond();
    await expect(
      director.getByRole("combobox", { name: "持物手", exact: true })
    ).toHaveValue("right");
    await expect(director.getByLabel("道具实例编号")).toHaveValue("key-001");
    await expect(director.getByLabel("道具朝向")).toHaveValue("齿尖朝外");
    expect(mock.state().generated).toBe(0);
  });
}
