import { expect, test } from "@playwright/test";
import type {
  VideoEditAction,
  VideoEditClip,
  VideoEditWorkspaceData,
} from "../../src/lib/video-edit";

const clip: VideoEditClip = {
  sceneId: "file:a",
  importedMedia: {
    name: "门口.mp4",
    objectKey: "fixture",
    contentHash: "original",
    mimeType: "video/mp4",
  },
  sourceOrder: 1,
  sourceVersion: "original",
  videoUrl: "/original.mp4",
  imageUrl: null,
  audioUrl: "/voice.mp3",
  sourceDurationMs: 5_000,
  startMs: 0,
  endMs: 5_000,
  speed: 1,
  dialogue: null,
  narration: null,
  hasEmbeddedAudio: false,
};

for (const width of [375, 1366]) {
  test(
    width +
      "px imports a clip, recovers failed upload, and preserves edits on refresh",
    async ({ page }) => {
      await page.setViewportSize({ width, height: 900 });
      const data: VideoEditWorkspaceData = {
        project: {
          id: "video-edit-fixture",
          title: "老店",
          aspectRatio: "9:16",
        },
        timeline: { version: 0, clips: [] },
        scenes: [],
      };
      let finishUpload = () => {};
      const upload = new Promise<void>((resolve) => {
        finishUpload = resolve;
      });
      const operationIds: Array<string | null> = [];
      await page.route(
        "**/api/projects/video-edit-fixture/video-edit/media?*",
        async (route) => {
          const url = new URL(route.request().url());
          operationIds.push(url.searchParams.get("operationId"));
          if (operationIds.length === 1)
            return route.fulfill({
              status: 422,
              json: { error: "视频解码失败" },
            });
          await upload;
          expect(url.searchParams.get("name")).toBe("门口.mp4");
          data.timeline = { version: 1, clips: [clip] };
          return route.fulfill({
            json: { timeline: data.timeline, clipId: clip.sceneId },
          });
        }
      );
      let blockSave = true;
      await page.route("**/original.mp4", (route) =>
        route.fulfill({ status: 404 })
      );
      await page.route(
        /\/api\/projects\/video-edit-fixture\/video-edit(?:\?source=files)?$/,
        async (route) => {
          if (route.request().method() === "GET")
            return route.fulfill({ json: data });
          const action = route.request().postDataJSON() as VideoEditAction;
          if (action.action === "edit") {
            if (blockSave)
              return route.fulfill({
                status: 422,
                json: { error: "裁剪终点须晚于起点" },
              });
            data.timeline = {
              version: 2,
              clips: [
                {
                  ...clip,
                  startMs: action.startMs,
                  endMs: action.endMs,
                  speed: action.speed,
                  speechStartMs: action.speechStartMs,
                },
              ],
            };
          }
          return route.fulfill({ json: data.timeline });
        }
      );
      await page.goto("/video-edit.html");
      await expect(
        page.getByRole("heading", { name: "时间线还没有片段" })
      ).toBeVisible();
      const input = page.getByLabel("导入视频文件");
      await input.setInputFiles({
        name: "门口.mp4",
        mimeType: "video/mp4",
        buffer: Buffer.from("clip"),
      });
      await expect(page.getByRole("alert")).toContainText("视频解码失败");
      await page.getByRole("button", { name: "重试导入失败的文件" }).click();
      await expect(page.getByText("正在导入 门口.mp4…")).toBeVisible();
      await expect(input).toBeDisabled();
      finishUpload();
      await expect(
        page.getByRole("button", { name: "门口.mp4 · 5.00 秒" })
      ).toBeVisible();
      expect(operationIds[0]).toBe(operationIds[1]);

      const end = page.getByLabel("裁剪结束（秒）");
      const speechStart = page.getByLabel("对白起点（秒）");
      await speechStart.fill("0.75");
      await end.fill("3");
      await page.getByRole("button", { name: "保存片段设置" }).click();
      await expect(page.getByRole("alert")).toContainText("裁剪终点须晚于起点");
      await expect(end).toHaveValue("3");
      await expect(speechStart).toHaveValue("0.75");
      blockSave = false;
      await page.getByRole("button", { name: "保存片段设置" }).click();
      await expect(
        page.getByRole("button", { name: "门口.mp4 · 3.00 秒" })
      ).toBeVisible();

      await page.reload();
      await expect(speechStart).toHaveValue("0.75");
      await expect(page.locator("video")).toHaveAttribute(
        "src",
        "/original.mp4"
      );
      await expect(
        page.getByRole("button", { name: "门口.mp4 · 3.00 秒" })
      ).toBeVisible();
      expect(
        await page.evaluate(() => document.documentElement.scrollWidth)
      ).toBeLessThanOrEqual(width);
    }
  );
}

for (const width of [375, 1366]) {
  test(`${width}px adds generated scenes, replaces a version, copies and captions a clip`, async ({
    page,
  }) => {
    await page.setViewportSize({ width, height: 900 });
    const sceneClip = (order: number): VideoEditClip => ({
      ...clip,
      importedMedia: undefined,
      sceneId: `scene-${order}`,
      sourceOrder: order,
      audioUrl: null,
      hasEmbeddedAudio: true,
      dialogue: "原台词",
    });
    const scene = (order: number, videoUrl: string | null) => ({
      id: `scene-${order}`,
      order,
      description: `她推开老店的木门，回头看见门外的人（第 ${order} 镜）`,
      videoUrl,
      videoStatus: videoUrl ? ("COMPLETED" as const) : ("PENDING" as const),
    });
    const data: VideoEditWorkspaceData = {
      project: { id: "video-edit-fixture", title: "老店", aspectRatio: "9:16" },
      timeline: { version: 0, clips: [] },
      scenes: [scene(1, "/v1.mp4"), scene(2, "/v2.mp4"), scene(3, null)],
      segments: [],
    };
    const save = (clips: VideoEditClip[]) => {
      data.timeline = { version: data.timeline.version + 1, clips };
      return { json: data.timeline };
    };
    let failSecond = true;
    await page.route("**/*.mp4", (route) => route.fulfill({ status: 404 }));
    await page.route(
      /\/api\/projects\/video-edit-fixture\/video-edit(\/subtitles)?$/,
      async (route) => {
        const { clips } = data.timeline;
        if (route.request().method() === "GET")
          return route.fulfill({ json: data });
        if (route.request().url().endsWith("/subtitles"))
          return route.fulfill(
            save(
              clips.map((item) =>
                item.sceneId === "scene-1"
                  ? { ...item, subtitleText: "你终于回来了" }
                  : item
              )
            )
          );
        const action = route.request().postDataJSON() as VideoEditAction;
        if (action.action === "adopt") {
          if (action.sceneId === "scene-2" && failSecond) {
            failSecond = false;
            return route.fulfill({
              status: 422,
              json: { error: "视频无法解码" },
            });
          }
          return route.fulfill(
            save([
              ...clips,
              {
                ...sceneClip(Number(action.sceneId.slice(-1))),
                videoUrl: action.videoUrl,
              },
            ])
          );
        }
        if (action.action === "replace") {
          if (!action.allowTrim)
            return route.fulfill({
              status: 409,
              json: { error: "新版本只有 2.00 秒", code: "TRIM_REQUIRED" },
            });
          return route.fulfill(
            save(
              clips.map((item) =>
                item.sceneId === action.sceneId
                  ? { ...item, videoUrl: action.videoUrl }
                  : item
              )
            )
          );
        }
        if (action.action === "duplicate")
          return route.fulfill(
            save([
              ...clips,
              { ...sceneClip(1), sceneId: `copy:${action.copyId}` },
            ])
          );
        return route.fulfill({ json: data.timeline });
      }
    );
    await page.goto("/video-edit.html");
    const material = page.getByRole("region", { name: "项目素材" });
    await expect(material.getByText("还没有生成视频")).toBeVisible();
    await material
      .getByRole("button", { name: "加入全部已完成镜头（2）" })
      .click();
    await expect(material.getByRole("alert")).toContainText(
      "镜头 2 · 视频无法解码"
    );
    await material.getByRole("button", { name: "重试没有加入的镜头" }).click();
    await expect(
      material.getByRole("button", { name: "没有可加入的镜头" })
    ).toBeDisabled();
    expect(data.timeline.clips.map((item) => item.sceneId)).toEqual([
      "scene-1",
      "scene-2",
    ]);

    data.scenes[0].videoUrl = "/v1-new.mp4";
    await page.reload();
    await material
      .getByRole("button", { name: "把镜头 1替换为新版本" })
      .click();
    await expect(page.getByText("新版本只有 2.00 秒")).toBeVisible();
    expect(data.timeline.clips[0].videoUrl).toBe("/v1.mp4");
    await page.getByRole("button", { name: "缩短并替换" }).click();
    await expect(page.getByText("已替换为新版本")).toBeVisible();
    expect(data.timeline.clips[0].videoUrl).toBe("/v1-new.mp4");

    const caption = page.getByLabel("片段字幕");
    await expect(caption).toHaveValue("原台词");
    await caption.fill("改一半");
    await expect(
      page.getByRole("button", { name: "识别本片段字幕" })
    ).toBeDisabled();
    await caption.fill("原台词");
    await page.getByRole("button", { name: "识别本片段字幕" }).click();
    await expect(caption).toHaveValue("你终于回来了");
    await page.screenshot({
      path: `test-results/video-edit-material-${width}.png`,
      fullPage: true,
    });

    await page.getByRole("button", { name: "复制所选片段" }).click();
    await expect(
      page.getByRole("button", { name: "片段 1（副本）" })
    ).toHaveAttribute("aria-pressed", "true");
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth)
    ).toBeLessThanOrEqual(width);
  });
}
