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
