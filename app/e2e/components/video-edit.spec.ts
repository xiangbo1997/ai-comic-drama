import { expect, test } from "@playwright/test";
import type {
  VideoEditAction,
  VideoEditClip,
  VideoEditWorkspaceData,
} from "../../src/lib/video-edit";

const clip: VideoEditClip = {
  sceneId: "a",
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
      "px joins a clip, preserves blocked changes, and pins its saved version",
    async ({ page }) => {
      await page.setViewportSize({ width, height: 900 });
      const data: VideoEditWorkspaceData = {
        project: {
          id: "video-edit-fixture",
          title: "老店",
          aspectRatio: "9:16",
        },
        timeline: { version: 0, clips: [] },
        scenes: [
          {
            id: "a",
            order: 1,
            description: "走入老店",
            videoUrl: clip.videoUrl,
            videoStatus: "COMPLETED",
          },
        ],
      };
      let resolveAdopt = () => {};
      const adopt = new Promise<void>((resolve) => {
        resolveAdopt = resolve;
      });
      let blockSave = true;
      await page.route("**/original.mp4", (route) =>
        route.fulfill({ status: 404 })
      );
      await page.route(
        "**/api/projects/video-edit-fixture/video-edit",
        async (route) => {
          if (route.request().method() === "GET")
            return route.fulfill({ json: data });
          const action = route.request().postDataJSON() as VideoEditAction;
          if (action.action === "adopt") {
            await adopt;
            data.timeline = { version: 1, clips: [clip] };
          } else if (action.action === "edit") {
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
      await page
        .getByRole("button", { name: "加入时间线", exact: true })
        .click();
      await expect(
        page.getByRole("button", { name: "正在加入时间线…" })
      ).toBeDisabled();
      resolveAdopt();
      await expect(
        page.getByRole("button", { name: "分镜 1 · 5.00 秒" })
      ).toBeVisible();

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
        page.getByRole("button", { name: "分镜 1 · 3.00 秒" })
      ).toBeVisible();

      data.scenes[0].videoUrl = "/regenerated.mp4";
      await page.reload();
      await expect(speechStart).toHaveValue("0.75");
      await expect(
        page.getByRole("button", { name: "替换为新视频" })
      ).toBeVisible();
      await expect(page.locator("video")).toHaveAttribute(
        "src",
        "/original.mp4"
      );
      await expect(
        page.getByRole("button", { name: "分镜 1 · 3.00 秒" })
      ).toBeVisible();
      expect(
        await page.evaluate(() => document.documentElement.scrollWidth)
      ).toBeLessThanOrEqual(width);
    }
  );
}
