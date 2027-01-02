import { expect, test, type Page } from "@playwright/test";
import { checkEdit, type EditPage } from "../../src/lib/edit-page";
import type {
  VideoEditAction,
  VideoEditClip,
  VideoEditWorkspaceData,
} from "../../src/lib/video-edit";

const clip = (order: number, more?: Partial<VideoEditClip>): VideoEditClip => ({
  sceneId: `scene-${order}`,
  sourceOrder: order,
  sourceVersion: "v1",
  videoUrl: `/v${order}.mp4`,
  imageUrl: null,
  audioUrl: null,
  sourceDurationMs: 5_000,
  startMs: 0,
  endMs: 5_000,
  speed: 1,
  dialogue: "原台词",
  narration: null,
  hasEmbeddedAudio: true,
  ...more,
});

/** 一个记得住改动的假后台：改剪辑、撤销、改整片设置、导出。 */
async function studio(
  page: Page,
  start: {
    clips?: VideoEditClip[];
    scenes?: VideoEditWorkspaceData["scenes"];
    state?: Partial<EditPage>;
    /** 先拦一下，返回错误就不往下做。 */
    fail?: (action: VideoEditAction) => object | undefined;
  } = {}
) {
  const api = {
    actions: [] as Array<VideoEditAction | { action: "fill" }>,
    exports: [] as Record<string, unknown>[],
    data: {
      project: { id: "video-edit-fixture", title: "老店", aspectRatio: "9:16" },
      timeline: { version: 1, clips: start.clips ?? [] },
      scenes: start.scenes ?? [],
      segments: [],
    } as VideoEditWorkspaceData,
    state: {
      planned: 0,
      shot: 0,
      shooting: 0,
      ready: [],
      removed: [],
      newer: [],
      numbers: {},
      checks: [],
      exports: [],
      ...start.state,
    } as EditPage,
    params: {} as Record<string, unknown>,
  };
  const saved: VideoEditClip[][] = [];
  const save = (clips: VideoEditClip[]) => {
    saved.push(api.data.timeline.clips);
    api.data.timeline = { version: api.data.timeline.version + 1, clips };
    return {
      json: { ...api.data.timeline, undo: String(saved.length - 1) },
    };
  };
  const at = "**/api/projects/video-edit-fixture";
  await page.route("**/*.mp4", (route) => route.fulfill({ status: 404 }));
  await page.route(at + "?view=video-edit-settings", (route) =>
    route.fulfill({
      json: {
        generationParams: api.params,
        coverImageUrl: null,
        seriesId: null,
      },
    })
  );
  await page.route(at, (route) => {
    api.params = route.request().postDataJSON().generationParams;
    return route.fulfill({ json: { generationParams: api.params } });
  });
  await page.route(at + "/export", (route) => {
    api.exports.push(route.request().postDataJSON());
    api.state.exports = [
      {
        id: "film",
        status: "completed",
        progress: 100,
        videoUrl: "/film.mp4",
        quality: "1080p",
        createdAt: "2027-01-01T00:00:00.000Z",
        current: true,
      },
    ];
    return route.fulfill({ json: { taskId: "film" } });
  });
  await page.route(at + "/video-edit/media?*", (route) => route.abort());
  await page.route(at + "/video-edit?view=page", (route) =>
    route.fulfill({
      json: {
        ...api.state,
        checks: checkEdit({ clips: api.data.timeline.clips }),
      },
    })
  );
  await page.route(at + "/video-edit", (route) => {
    if (route.request().method() === "GET")
      return route.fulfill({ json: api.data });
    const action = route.request().postDataJSON() as
      | VideoEditAction
      | { action: "fill" };
    api.actions.push(action);
    const { clips } = api.data.timeline;
    if (action.action === "fill") {
      save(api.state.ready.map((order) => clip(order)));
      const added = api.state.ready.length;
      api.state.ready = [];
      return route.fulfill({ json: { added, checking: [], notes: [] } });
    }
    const error = start.fail?.(action);
    if (error) return route.fulfill({ status: 409, json: error });
    if (action.action === "undo")
      return route.fulfill(save(saved[Number(action.token)]));
    if (action.action === "edit")
      return route.fulfill(
        save(
          clips.map((item) => {
            if (item.sceneId !== action.sceneId) return item;
            const next = {
              ...item,
              startMs: action.startMs,
              endMs: action.endMs,
              speed: action.speed,
              filter: action.filter ?? undefined,
            };
            if (action.subtitleText === null) delete next.subtitleText;
            else if (action.subtitleText !== undefined)
              next.subtitleText = action.subtitleText;
            return next;
          })
        )
      );
    if (action.action === "remove")
      return route.fulfill(
        save(clips.filter(({ sceneId }) => sceneId !== action.sceneId))
      );
    if (action.action === "duplicate")
      return route.fulfill(
        save([...clips, clip(1, { sceneId: `copy:${action.copyId}` })])
      );
    if (action.action === "move") {
      const from = clips.findIndex(({ sceneId }) => sceneId === action.sceneId);
      const to = from + (action.direction === "earlier" ? -1 : 1);
      const next = [...clips];
      next.splice(to, 0, ...next.splice(from, 1));
      return route.fulfill(save(next));
    }
    if (action.action === "adopt")
      return route.fulfill(
        save([
          ...clips,
          clip(Number(action.sceneId.slice(-1)), { videoUrl: action.videoUrl }),
        ])
      );
    if (action.action === "replace")
      return route.fulfill(
        save(
          clips.map((item) =>
            item.sceneId === action.sceneId
              ? { ...item, videoUrl: action.videoUrl }
              : item
          )
        )
      );
    return route.fulfill({ status: 400, json: { error: "没有准备这个动作" } });
  });
  await page.goto("/video-edit.html");
  return api;
}

const fits = async (page: Page, width: number) =>
  expect(
    await page.evaluate(() => document.documentElement.scrollWidth)
  ).toBeLessThanOrEqual(width);

for (const width of [375, 1366]) {
  test(`${width}px 传视频来剪：没传上的能再传，改了就存，刷新还在`, async ({
    page,
  }) => {
    await page.setViewportSize({ width, height: 900 });
    let blocked = true;
    const api = await studio(page, {
      fail: (action) =>
        action.action === "edit" && blocked
          ? { error: "别人刚改过，请再试一次。" }
          : undefined,
    });
    let finish = () => {};
    const upload = new Promise<void>((resolve) => (finish = resolve));
    const ids: Array<string | null> = [];
    await page.route(
      "**/api/projects/video-edit-fixture/video-edit/media?*",
      async (route) => {
        const query = new URL(route.request().url()).searchParams;
        ids.push(query.get("operationId"));
        if (ids.length === 1)
          return route.fulfill({
            status: 422,
            json: { error: "这个视频打不开" },
          });
        await upload;
        expect(query.get("name")).toBe("门口.mp4");
        api.data.timeline = {
          version: 2,
          clips: [
            clip(1, {
              sceneId: "file:a",
              dialogue: null,
              audioUrl: "/voice.mp3",
              importedMedia: {
                name: "门口.mp4",
                objectKey: "fixture",
                contentHash: "original",
                mimeType: "video/mp4",
              },
            }),
          ],
        };
        return route.fulfill({
          json: { timeline: api.data.timeline, clipId: "file:a" },
        });
      }
    );
    const next = page.getByRole("region", { name: "下一步" });
    await expect(next).toContainText("还没有视频");
    await next.getByRole("button", { name: "上传视频" }).click();
    const input = page.getByLabel("选视频", { exact: true }).last();
    await input.setInputFiles({
      name: "门口.mp4",
      mimeType: "video/mp4",
      buffer: Buffer.from("clip"),
    });
    await expect(page.getByText("门口.mp4：这个视频打不开")).toBeVisible();
    await page.getByRole("button", { name: "没传上的再传一次" }).click();
    await expect(page.getByText("正在传 门口.mp4…")).toBeVisible();
    await expect(input).toBeDisabled();
    finish();
    await expect(page.getByText("传好了 1 个，放在最后。")).toBeVisible();
    expect(ids[0]).toBe(ids[1]);

    // 没存上时，填的数字还在，不用重新填。
    const tail = page.getByLabel("结尾掐掉");
    await tail.fill("2");
    await tail.press("Enter");
    await expect(page.getByText("别人刚改过，请再试一次。")).toBeVisible();
    await expect(tail).toHaveValue("2");
    blocked = false;
    await tail.focus();
    await tail.press("Enter");
    const list = page.getByRole("navigation", { name: "片段" });
    await expect(list).toContainText("3.0 秒");
    await expect(list).toContainText("掐过");

    await page.reload();
    await expect(page.getByLabel("结尾掐掉")).toHaveValue("2");
    await expect(list).toContainText("3.0 秒");
    await fits(page, width);
  });

  test(`${width}px 放进来、剪、撤销、检查、导出，一路走通`, async ({
    page,
  }) => {
    await page.setViewportSize({ width, height: 900 });
    const api = await studio(page, {
      state: { planned: 3, shot: 3, ready: [1, 2, 3], shootHref: "/shoot" },
    });
    const next = page.getByRole("region", { name: "下一步" });
    await next.getByRole("button", { name: "把拍好的 3 段放进来" }).click();
    const list = page.getByRole("navigation", { name: "片段" });
    await expect(list).toContainText("3 段共 15 秒");

    await list.getByRole("button", { name: "看第 2 段" }).click();
    await page.getByRole("button", { name: "1.25 倍" }).click();
    await expect(list).toContainText("1.25 倍");
    await page.getByLabel("滤镜").selectOption("warm");
    await expect(list).toContainText("有滤镜");
    const undo = page.getByRole("button", { name: "撤销", exact: true });
    const redo = page.getByRole("button", { name: "重做", exact: true });
    await undo.click();
    await expect(list).not.toContainText("有滤镜");
    await undo.click();
    await expect(list).not.toContainText("1.25 倍");
    await expect(undo).toBeHidden();
    await redo.click();
    await expect(list).toContainText("1.25 倍");
    await redo.click();
    await expect(list).toContainText("有滤镜");

    const words = page.getByRole("textbox", { name: "字幕" });
    await expect(words).toHaveValue("原台词");
    await words.fill("这一句特别长".repeat(12));
    await words.blur();
    await expect(page.getByText(/^字幕太长/)).toBeVisible();
    await page.getByRole("button", { name: "换回台词" }).click();
    await expect(words).toHaveValue("原台词");
    await expect(page.getByText(/^字幕太长/)).toBeHidden();

    await page.getByRole("button", { name: "复制一份" }).click();
    await expect(list).toContainText("第 4 段（复制的）");
    await expect(
      list.getByRole("button", { name: "看第 4 段" })
    ).toHaveAttribute("aria-current", "step");
    await page.getByRole("button", { name: "去掉", exact: true }).click();
    await expect(list).toContainText("3 段共");
    await list.getByRole("button", { name: "看第 3 段" }).click();
    await page.getByRole("button", { name: "往前", exact: true }).click();
    await expect
      .poll(() => api.data.timeline.clips.map((item) => item.sourceOrder))
      .toEqual([1, 3, 2]);

    // 选一个音效，放在现在看到的地方，再把台词做成花字。
    await page.getByLabel("选一个音效").selectOption({ index: 1 });
    await page.getByRole("button", { name: "放在现在看到的地方" }).click();
    await expect(page.getByText(/^第 \d+(\.\d+)? 秒响$/)).toBeVisible();
    await page.getByLabel(/^这句做成花字/).click();
    await expect(page.getByLabel(/^这句做成花字/)).toBeChecked();
    await expect
      .poll(() => api.params)
      .toMatchObject({
        sfx: [{ offsetSec: 0 }],
        emphasis: [expect.any(String)],
      });
    await page.getByRole("button", { name: /^去掉音效/ }).click();
    await expect.poll(() => api.params.sfx).toEqual([]);

    await next.getByRole("button", { name: "导出成片" }).click();
    await expect(next).toContainText("检查过了，没发现问题");
    await next.getByRole("button", { name: "开始合成" }).click();
    await expect(next.getByRole("link", { name: "下载成片" })).toHaveAttribute(
      "href",
      /film\.mp4/
    );
    expect(api.exports[0]).toMatchObject({
      quality: "1080p",
      includeSubtitles: true,
      includeAudio: true,
      videoEditScope: "timeline",
      videoEditVersion: api.data.timeline.version,
    });
    // 做好了就直接看成片，点片段再回到剪辑。
    await expect(page.getByRole("region", { name: "成片" })).toBeVisible();
    await list.getByRole("button", { name: "看第 1 段" }).click();
    await expect(page.getByRole("button", { name: "播放" })).toBeVisible();
    await page.screenshot({
      path: `test-results/video-edit-${width}.png`,
      fullPage: true,
    });
    await fits(page, width);
  });
}

test("按镜头挑：换成更短的新视频前先问，看得到每个镜头放没放", async ({
  page,
}) => {
  const scene = (order: number, videoUrl: string | null) => ({
    id: `scene-${order}`,
    order,
    description: `她推开老店的木门（第 ${order} 镜）`,
    videoUrl,
    videoStatus: videoUrl ? ("COMPLETED" as const) : ("PENDING" as const),
  });
  const api = await studio(page, {
    clips: [clip(1)],
    scenes: [scene(1, "/v1-new.mp4"), scene(2, "/v2.mp4"), scene(3, null)],
    fail: (action) =>
      action.action === "replace" && !action.allowTrim
        ? { error: "新版本只有 2.00 秒", code: "TRIM_REQUIRED" }
        : undefined,
  });
  await page.getByRole("button", { name: "更多", exact: true }).click();
  await page.getByRole("button", { name: /^挑镜头放进来/ }).click();
  await page.getByRole("button", { name: "把镜头 2放进来" }).click();
  await expect(
    page.getByRole("button", { name: "看镜头 2在哪一段" })
  ).toBeVisible();
  await page.getByRole("button", { name: "把镜头 1换成新拍的" }).click();
  await expect(
    page.getByRole("button", { name: "换上", exact: true })
  ).toBeVisible();
  expect(api.data.timeline.clips[0].videoUrl).toBe("/v1.mp4");
  await page.getByRole("button", { name: "换上", exact: true }).click();
  await expect
    .poll(() => api.data.timeline.clips[0].videoUrl)
    .toBe("/v1-new.mp4");
});
