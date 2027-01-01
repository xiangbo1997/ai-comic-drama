import { expect, test } from "@playwright/test";
import { unfold } from "./video-studio-page";
import {
  buildTimedEpisode,
  emptyTimedDocument,
  parseTraditionalScript,
  timedDefaults,
} from "@/lib/timed-storyboard";

for (const width of [375, 1280]) {
  test(`视频画板核对实际图片槽位与参考职责 ${width}`, async ({ page }) => {
    await page.setViewportSize({ width, height: 812 });
    await page.route("**/api/**", (route) => {
      const url = new URL(route.request().url());
      if (!url.pathname.endsWith("/video-board"))
        return route.fulfill({ json: { configs: [], groups: [] } });
      return route.fulfill({
        json: {
          board: {
            id: "board",
            version: 1,
            assets: [],
            history: [],
            document: {
              name: "参考图用例",
              defaults: { duration: 8, aspectRatio: "9:16" },
              cards: [
                {
                  id: "cut",
                  title: "走廊",
                  duration: 8,
                  aspectRatio: "9:16",
                  sourceSceneIds: [],
                  prompt: "人在门口看向走廊",
                  startImageReferenceId: "start",
                  references: [
                    {
                      id: "location",
                      type: "image",
                      alias: "@走廊",
                      name: "走廊",
                      kind: "location",
                      revisionId: "rev-room",
                    },
                    {
                      id: "start",
                      type: "image",
                      alias: "@起画",
                      name: "起画",
                      kind: "character",
                    },
                  ],
                },
              ],
            },
          },
        },
      });
    });
    await page.goto("/video-board.html");
    await unfold(page, "怎么拍");
    await page.getByText("看看会发给模型什么", { exact: true }).click();
    const images = page.getByRole("list", { name: "送出图片与用途" });
    await expect(images.getByRole("listitem").nth(0)).toContainText(
      "图1 · 起画"
    );
    await expect(images.getByRole("listitem").nth(0)).toContainText(
      "锁定起始构图"
    );
    await expect(images.getByRole("listitem").nth(1)).toContainText(
      "图2 · 走廊"
    );
    await expect(images.getByRole("listitem").nth(1)).toContainText(
      "空间关系与主光方向"
    );
    await expect(images.getByRole("listitem").nth(1)).toContainText(
      "素材版本 rev-room"
    );
  });

  test(`时间分镜预检定位道具跳变 ${width}`, async ({ page }) => {
    await page.setViewportSize({ width, height: 812 });
    const source = "第一集\n1-1\n场景：店里\n△她拿起手机。\n林秀兰：接电话。";
    const options = { ...timedDefaults, minSec: 1 };
    const board = buildTimedEpisode(
      parseTraditionalScript(source).episodes[0],
      options
    );
    const shots = board.scenes[0].segments.flatMap(({ shots }) => shots);
    const state = {
      light: "侧光",
      background: "门",
      characters: [],
      props: [
        { name: "手机", holder: "林秀兰", position: "手中", state: "亮屏" },
      ],
    };
    shots[0].stateAfter = state;
    shots[1].stateBefore = {
      ...state,
      props: [{ ...state.props[0], holder: null, position: "地面" }],
    };
    await page.route("**/api/**", (route) => {
      const url = new URL(route.request().url());
      if (url.pathname !== "/api/timed-storyboard" || url.searchParams.size)
        return route.fulfill({ json: { items: [], configs: [] } });
      return route.fulfill({
        json: {
          title: "时间分镜",
          version: 1,
          document: {
            ...emptyTimedDocument,
            mode: "script",
            source,
            options,
            boards: [board],
          },
        },
      });
    });
    await page.goto("/screenplay-storyboard.html");
    await page.getByText(/处要看一眼/).click({ timeout: 15_000 });
    const preflight = page.getByRole("list", { name: "要看一眼的地方" });
    await expect(preflight).toContainText(
      "手机 · 上镜 林秀兰（亮屏） · 本镜 地面（亮屏）",
      { timeout: 15_000 }
    );
    await preflight
      .getByRole("button", { name: /第1场第1镜接第1场第2镜/ })
      .click();
    await expect(page.locator(`[id="timed-${shots[1].id}"]`)).toBeFocused();
  });
}
