import { execFileSync } from "node:child_process";
import { expect, test, type Page } from "@playwright/test";

const defaults = { duration: 8, aspectRatio: "9:16", videoConfigId: "config" };
const cards = [
  ["潮汐将至", "俯拍港口，海浪漫过防波堤。"],
  ["灯塔亮起", "海面升起薄雾，远处的光束扫过帆船。"],
  ["收到信号", "舱内特写，电台突然传来断续的呼救。"],
  ["追踪航迹", "船长调转船头，迎着海浪向东航行。"],
  ["归港", "灯塔下，船员把救生圈抛向码头。"],
].map(([title, prompt], index) => ({
  ...defaults,
  id: String(index + 1),
  version: 2,
  title,
  prompt,
  sourceSceneIds: [],
  references: [
    {
      id: "image-" + index,
      type: "image",
      name: "港口灯塔",
      kind: "location",
      alias: "@港口灯塔-1",
      mediaId: "tower",
      contentHash: "a".repeat(64),
      assetId: "asset",
      revisionId: "revision",
      variantId: "variant",
      purpose: "夜景",
    },
  ],
}));

const groups = [
  "PROCESSING",
  "COMPLETED",
  "COMPLETED",
  "FAILED",
  "COMPLETED",
].map((status, index) => ({
  id: "group-" + index,
  cardId: cards[index].id,
  cardVersion: index === 2 ? 1 : 2,
  status,
  results:
    status === "COMPLETED"
      ? [
          {
            id: "result-" + index,
            status,
            videoUrl:
              "/api/video-board-results/" + cards[index].id + "/content",
            duration: 7,
          },
        ]
      : [],
}));

const lighthouse = `<svg xmlns="http://www.w3.org/2000/svg" width="180" height="320">
<defs><linearGradient id="sky" x2="0%" y2="100%"><stop stop-color="#162445"/><stop offset="1" stop-color="#bb7787"/></linearGradient></defs>
<rect width="180" height="320" fill="url(#sky)"/><circle cx="60" cy="100" r="24" fill="#fff0cc"/>
<path fill="#ffdd9955" d="M125 138L0 100V169Z"/><path fill="#ffdfac" d="M117 134H133V148H117Z"/>
<path fill="#152346" d="M113 134L125 122L137 134ZM117 148H133L138 201L180 195V320H0V218L110 199Z"/>
<path fill="#315679" d="M0 217L180 227V320H0Z"/><path stroke="#ebaa83" stroke-width="2" d="M36 233H77M28 240H80M51 252H110M38 268H71"/></svg>`;

async function mockEpisode(page: Page) {
  // 用可解码的短片检查浏览器连播，媒体和任务均不访问真实服务。
  const video = execFileSync("ffmpeg", [
    "-v",
    "error",
    "-f",
    "lavfi",
    "-i",
    "color=c=0x30566c:s=180x320:r=2:d=7",
    "-threads",
    "1",
    "-c:v",
    "libvpx",
    "-f",
    "webm",
    "pipe:1",
  ]);

  const catalogAsset = {
    assetId: "signal-asset",
    revisionId: "signal-revision",
    kind: "prop" as const,
    name: "海上信号灯",
    definition: {},
    images: [
      {
        variantId: "signal-variant",
        variantName: "主参考",
        mediaId: "signal-media",
        contentHash: "b".repeat(64),
      },
    ],
  };
  const posts: string[] = [];
  const endpoint = "/api/projects/board-project/video-board";
  await page.route("**/api/**", (route) => {
    const path = new URL(route.request().url()).pathname;
    if (path === endpoint)
      return route.fulfill({
        json: {
          board: {
            id: "board",
            version: 7,
            document: { name: "潮汐 · 第 1 集", defaults, cards },
            assets: [catalogAsset],
            history: [],
            episodeSource: {
              scope: "standalone:sample",
              version: 1,
              episodeId: "1",
              revisionId: "timed",
              warnings: [],
              href: "/storyboards?board=sample",
            },
          },
        },
      });
    if (path === endpoint + "/generate") {
      if (route.request().method() === "POST") posts.push(path);
      return route.fulfill({ json: { groups } });
    }
    if (path === "/api/ai-models/configs")
      return route.fulfill({
        json: {
          configs: [
            {
              id: "config",
              provider: {
                id: "provider",
                name: "Muse",
                slug: "muse",
                category: "VIDEO",
                apiProtocol: "muse2api",
                models: [{ id: "muse-video", name: "Muse 视频" }],
              },
              selectedModel: "muse-video",
              testStatus: "SUCCESS",
              isDefault: true,
            },
          ],
        },
      });
    if (path === "/api/asset-media/tower/content")
      return route.fulfill({ contentType: "image/svg+xml", body: lighthouse });
    if (path === "/api/asset-media/signal-media/content")
      return route.fulfill({
        contentType: "image/svg+xml",
        body: '<svg xmlns="http://www.w3.org/2000/svg" width="96" height="96"><rect width="96" height="96" fill="#162445"/><circle cx="48" cy="44" r="28" fill="#da6044"/><path fill="#e8ab66" d="M24 73h48v9H24z"/></svg>',
      });
    if (path.startsWith("/api/video-board-results/"))
      return route.fulfill({ contentType: "video/webm", body: video });
    return route.fulfill({ json: {} });
  });
  return posts;
}

for (const width of [375, 1440]) {
  test(`整集工作台 ${width} 片段切换、本版连播、批量选择、刷新恢复任务与草稿`, async ({
    page,
  }, testInfo) => {
    const mobile = width === 375;
    await page.setViewportSize({ width, height: mobile ? 812 : 900 });
    const posts = await mockEpisode(page);
    await page.goto("/video-board.html");
    const button = (name: string) =>
      page.getByRole("button", { name, exact: true });
    const timeline = page.getByRole("region", { name: "整集时间线" });
    const clip = (index: string) =>
      timeline.getByRole("button", { name: new RegExp("^预览片段 " + index) });
    const preview = page.getByRole("region", { name: "片段预览" });
    const prompt = page.getByRole("textbox", { name: "卡片提示词" });
    const fits = async () =>
      expect(
        await page.evaluate(
          () => document.documentElement.scrollWidth <= innerWidth
        )
      ).toBe(true);
    await expect(
      page.getByRole("heading", { name: "整集生产工作台" })
    ).toBeVisible();
    await expect(page.getByRole("link", { name: "来源分镜" })).toHaveAttribute(
      "href",
      "/storyboards?board=sample"
    );
    await expect(timeline).toContainText("本版完成 2/5");
    await expect(timeline).toContainText("计划 00:40");
    await expect(clip("01")).toContainText("生成中");
    await expect(button("正在生成本卡视频…")).toBeDisabled();
    await fits();
    await page.screenshot({
      path: testInfo.outputPath("episode-" + width + ".png"),
    });
    if (mobile) {
      const selector = page.getByLabel("切换工作片段");
      await selector.selectOption("4");
      await expect(prompt).toHaveValue(cards[3].prompt);
      await selector.selectOption("1");
      await expect(prompt).toHaveValue(cards[0].prompt);
    } else {
      await expect(timeline).toBeInViewport();
      await expect(preview).toContainText("生成中，完成后自动更新");
      await button("编辑摄影镜头").click();
      await expect(page.getByLabel("景别", { exact: true })).toBeFocused();
      await expect(timeline).toBeInViewport();
      await page
        .locator("summary")
        .filter({ hasText: "导演设置 · 站位与镜头" })
        .click();
    }
    await timeline.getByLabel("选择片段 02").check();
    await expect(clip("01")).toHaveAttribute("aria-current", "step");
    await expect(button("生成所选卡片")).toBeEnabled();
    await timeline.getByLabel("选择片段 01").check();
    await expect(page.getByRole("region", { name: "批量操作" })).toContainText(
      "已选 2 卡"
    );
    await expect(button("所选任务正在处理或待核对")).toBeDisabled();
    await timeline.getByLabel("选择片段 01").uncheck();
    await clip("02").click();
    await expect(prompt).toHaveValue(cards[1].prompt);
    if (mobile) await button("预览").click();
    await expect(preview).toContainText("本版可播 2 段 · 跳过 3 段");
    await expect(preview).toContainText("实测 7 秒");
    const player = preview.locator("video");
    await expect(player).toHaveAttribute(
      "src",
      "/api/video-board-results/2/content"
    );
    await fits();
    await page.screenshot({
      path: testInfo.outputPath("preview-" + width + ".png"),
      fullPage: mobile,
    });
    await button("连续预览").click();
    await expect(button("停止连播")).toBeVisible();
    await expect(player).toHaveJSProperty("paused", false);
    await player.dispatchEvent("ended");
    await expect(clip("05")).toHaveAttribute("aria-current", "step");
    await expect(player).toHaveAttribute(
      "src",
      "/api/video-board-results/5/content"
    );
    await button("停止连播").click();
    await clip("03").click();
    await expect(preview).toContainText("本版暂无成片");
    await expect(player).toHaveCount(0);
    if (mobile) await button("素材").click();
    const search = page.getByLabel("搜索本集素材");
    await search.fill("码头");
    await expect(
      page.getByText("没有匹配项，请更换关键词或分类。")
    ).toBeVisible();
    await search.fill("灯塔");
    await expect(button("港口灯塔 已在本段")).toBeDisabled();
    await search.fill("信号");
    await expect(button("将海上信号灯加入本段")).toBeEnabled();
    await button("将海上信号灯加入本段").click();
    await expect(button("海上信号灯 已在本段")).toBeDisabled();
    await fits();
    if (mobile) await button("编辑").click();
    await page.getByLabel("自动保存").uncheck();
    await clip("02").click();
    const changed = cards[1].prompt + " 光束突然消失。";
    await prompt.fill(changed);
    await expect(timeline).toContainText("本版完成 1/5");
    await clip("01").click();
    await clip("02").click();
    await expect(prompt).toHaveValue(changed);
    await page.reload();
    await expect(clip("01")).toContainText("生成中");
    await expect(button("正在生成本卡视频…")).toBeDisabled();
    await clip("02").click();
    await expect(prompt).toHaveValue(changed);
    await fits();
    expect(posts).toEqual([]);
  });
}
