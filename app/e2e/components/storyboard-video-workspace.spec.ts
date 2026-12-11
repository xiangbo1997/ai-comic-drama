import { expect, test, type Page } from "@playwright/test";
import {
  description,
  firstFrame,
  modelConfigs,
  modelId,
  projectId,
  sampleProject,
  storyboard,
  videoUrl,
} from "./storyboard-video-workspace-data";

const workspace = "/storyboard-video-workspace.html";
const pixel = Buffer.from(
  "R0lGODlhAQABAPAAAL++sgAAACH5BAAAAAAALAAAAAABAAEAAAICRAEAOw==",
  "base64"
);

async function mockWorkspace(page: Page) {
  const project = sampleProject();
  const scene = project.scenes[0];
  const projectApi = `/api/projects/${projectId}`;
  const writes = { generation: 0, adoption: 0 };
  await page.route("**/api/**", async (route) => {
    const request = route.request();
    const { pathname } = new URL(request.url());
    if (pathname === projectApi) return route.fulfill({ json: project });
    if (pathname === `${projectApi}/storyboard-import`)
      return route.fulfill({ json: storyboard });
    if (pathname === "/api/ai-models/configs")
      return route.fulfill({ json: modelConfigs });
    if (pathname.endsWith("/attempts"))
      return route.fulfill({ json: { attempts: [] } });
    if (pathname.endsWith("/asset-bindings"))
      return route.fulfill({ json: { binding: null } });
    if (pathname === `${projectApi}/scenes/s1`) {
      expect(request.method()).toBe("PATCH");
      Object.assign(scene, request.postDataJSON());
      return route.fulfill({ json: scene });
    }
    if (pathname === "/api/generate/video") {
      expect(request.method()).toBe("POST");
      expect(request.postDataJSON()).toMatchObject({
        projectId,
        sceneId: scene.id,
        duration: scene.duration,
        aspectRatio: project.aspectRatio,
        imageUrl: firstFrame,
        videoConfigId: modelId,
        singleScene: true,
        prompt: expect.stringContaining(scene.description),
      });
      writes.generation += 1;
      scene.videoStatus = "PROCESSING";
      return route.fulfill({ status: 202, json: { taskId: "shot-task" } });
    }
    if (pathname === "/api/generate/tasks/shot-task")
      return route.fulfill({
        json: {
          status: scene.videoStatus,
          result: scene.videoUrl ? { videoUrl: scene.videoUrl } : undefined,
        },
      });
    if (pathname === `${projectApi}/video-edit`) {
      expect(request.method()).toBe("POST");
      expect(request.postDataJSON()).toEqual({
        action: "adopt",
        sceneId: scene.id,
        videoUrl,
      });
      writes.adoption += 1;
      return route.fulfill({ json: {} });
    }
    return route.fulfill({ status: 404, json: { error: "测试端点未配置" } });
  });
  await page.route(`**${firstFrame}`, (route) =>
    route.fulfill({ body: pixel, contentType: "image/gif" })
  );
  await page.route(`**${videoUrl}`, (route) => route.fulfill({ status: 204 }));
  return { scene, writes };
}

for (const width of [375, 1366]) {
  test.describe(`${width}px 分镜视频工作台`, () => {
    test.beforeEach(async ({ page }) => {
      await page.setViewportSize({ width, height: 900 });
    });

    test("保存分镜、刷新恢复等待、失败重试后加入视频编辑", async ({ page }) => {
      const { scene, writes } = await mockWorkspace(page);
      const updatedDescription = "秀兰把钥匙推过木桌，阿宁抬头看她。";
      await page.goto(workspace);
      const script = page.getByRole("textbox", { name: "画面描述" });
      await expect(script).toHaveValue(description);
      await expect(page.getByText("@铜钥匙", { exact: true })).toBeVisible();
      await script.fill(updatedDescription);
      await expect.poll(() => scene.description).toBe(updatedDescription);
      await page
        .getByRole("button", { name: "生成本镜视频", exact: true })
        .click();

      const processing = page.getByRole("button", {
        name: "正在生成本镜视频…",
      });
      await expect(processing).toBeDisabled();
      await expect.poll(() => writes.generation).toBe(1);
      await page.reload({ waitUntil: "commit" });
      await expect(processing).toBeDisabled();
      await expect(script).toHaveValue(updatedDescription);
      expect(writes.generation).toBe(1);

      scene.videoStatus = "FAILED";
      await expect(
        page.getByRole("alert").filter({ hasText: "视频生成失败" })
      ).toBeVisible({ timeout: 10_000 });
      await expect(script).toHaveValue(updatedDescription);
      await page.getByRole("button", { name: "重试生成本镜视频" }).click();
      await expect(processing).toBeDisabled();
      await expect.poll(() => writes.generation).toBe(2);

      scene.videoStatus = "COMPLETED";
      scene.videoUrl = videoUrl;
      const controls = page.getByRole("region", { name: "分镜视频生成" });
      await expect(controls.locator("video")).toHaveAttribute("src", videoUrl, {
        timeout: 10_000,
      });
      await page
        .getByRole("button", { name: "加入视频编辑", exact: true })
        .click();
      await expect(
        page.getByRole("link", { name: "已加入 · 打开视频编辑" })
      ).toHaveAttribute("href", `/editor/${projectId}/video-edit?scene=s1`);
      expect(writes.adoption).toBe(1);
      expect(
        await page.evaluate(() => document.documentElement.scrollWidth)
      ).toBeLessThanOrEqual(width);
    });

    test("选择缺首帧的分镜，显示原因和处理入口", async ({ page }) => {
      const { writes } = await mockWorkspace(page);
      await page.goto(workspace);
      const navigator = page.getByRole("region", { name: "分镜列表" });
      if (width === 375) {
        await navigator
          .getByRole("combobox", { name: "选择分镜" })
          .selectOption("s2");
      } else {
        await navigator.getByRole("button", { name: /分镜 2/ }).click();
      }
      await expect(page).toHaveURL(/scene=s2/);
      await expect(page.getByRole("textbox", { name: "画面描述" })).toHaveValue(
        "阿宁走出店门，把钥匙放进口袋。"
      );
      await expect(
        page.getByRole("button", { name: "生成本镜视频", exact: true })
      ).toBeDisabled();
      const blocked = page.getByRole("status").filter({
        hasText: "请先生成本镜首帧",
      });
      await expect(blocked).toBeVisible();
      await expect(
        blocked.getByRole("link", { name: "打开首帧工具" })
      ).toHaveAttribute("href", "#storyboard-first-frame");
      expect(writes.generation).toBe(0);
      expect(
        await page.evaluate(() => document.documentElement.scrollWidth)
      ).toBeLessThanOrEqual(width);
    });
  });
}
