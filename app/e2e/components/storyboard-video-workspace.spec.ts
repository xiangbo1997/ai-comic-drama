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

async function mockWorkspace(page: Page, segmented = false) {
  const project = sampleProject();
  const linked = structuredClone(storyboard);
  if (segmented) {
    for (let index = 0; index < 4; index++) {
      const id = `s${index + 1}`;
      if (index > 1)
        project.scenes.push({ ...project.scenes[1], id, order: index + 1 });
      linked.shots[index] = {
        ...linked.shots[0],
        sceneId: id,
        key: id,
        shotId: `S0${index + 1}`,
        sourceSceneId: "shop",
        segmentId: index < 2 ? "G1" : "G2",
        startMs: index * 4000,
        endMs: (index + 1) * 4000,
      };
    }
  }
  const scene = project.scenes[0];
  const projectApi = `/api/projects/${projectId}`;
  const writes = { generation: 0, adoption: 0 };
  await page.route("**/api/**", async (route) => {
    const request = route.request();
    const { pathname } = new URL(request.url());
    if (pathname === projectApi) return route.fulfill({ json: project });
    if (pathname === `${projectApi}/storyboard-import`)
      return route.fulfill({ json: linked });
    if (segmented && pathname === `${projectApi}/storyboard-segment-video`) {
      const first = new URL(request.url()).searchParams.get("sceneId") === "s1";
      const entries = first ? linked.shots.slice(0, 2) : linked.shots.slice(2);
      const sourceFingerprint = first ? "first" : "second";
      return route.fulfill({
        json: {
          plan: {
            segmentId: first ? "G1" : "G2",
            sourceFingerprint,
            sceneIds: entries.map(({ sceneId }) => sceneId),
            aspect: "9:16",
            duration: 8,
            shots: entries.map(
              ({ sceneId, shotId, startMs, endMs, action }) => ({
                sceneId,
                shot: { id: shotId, startMs, endMs, visual: action },
              })
            ),
            references: [],
            prompt: first ? "把钥匙交给阿宁。" : "阿宁走到店门外。",
            warnings: [],
          },
          ...(first && {
            task: {
              id: "first-video",
              status: "COMPLETED",
              sourceFingerprint,
              prompt: "把钥匙交给阿宁。",
              videoUrl,
            },
          }),
        },
      });
    }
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
      if (segmented) {
        expect(request.postDataJSON()).toEqual({
          action: "adopt-segment",
          taskId: "first-video",
        });
        writes.adoption += 1;
        if (writes.adoption === 1)
          return route.fulfill({
            status: 409,
            json: { error: "时间线已有该范围的镜头" },
          });
        return route.fulfill({
          json: {
            version: 1,
            clips: [{ sceneId: "segment:preview-1", videoUrl }],
          },
        });
      }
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

    test("制作段首屏可操作，预览后直接进入下一段", async ({ page }) => {
      await mockWorkspace(page, true);
      await page.goto(workspace);
      const prompt = page.getByRole("textbox", { name: "本段视频提示词" });
      await expect(prompt).toHaveValue("把钥匙交给阿宁。");
      await expect(
        page.getByRole("button", { name: "重新生成本段视频" })
      ).toBeInViewport();
      await expect(page.getByRole("button", { name: "逐镜制作" })).toBeHidden();
      const segment = page.getByRole("combobox", { name: "制作段" });
      await expect(segment).toHaveValue("s1");
      await page.getByRole("button", { name: "制作下一段" }).click();
      await expect(segment).toHaveValue("s3");
      await expect(prompt).toHaveValue("阿宁走到店门外。");
      await expect(
        page.getByRole("button", { name: "生成本段视频", exact: true })
      ).toBeEnabled();
      await page.getByText("项目工具", { exact: true }).click();
      await expect(
        page.getByRole("button", { name: "逐镜制作" })
      ).toBeVisible();
    });

    test("整段加入失败后保留预览，重试成功打开对应剪辑", async ({ page }) => {
      const { writes } = await mockWorkspace(page, true);
      await page.goto(workspace);
      const result = page.getByRole("region", { name: "本段视频预览" });
      const adopt = result.getByRole("button", {
        name: "加入视频编辑",
        exact: true,
      });
      await adopt.click();
      await expect(result.getByRole("alert")).toHaveText(
        "时间线已有该范围的镜头"
      );
      await expect(result.locator("video")).toHaveAttribute("src", videoUrl);
      await adopt.click();
      await expect(page.locator("body")).toHaveAttribute(
        "data-navigation",
        `/editor/${projectId}/video-edit?scene=segment%3Apreview-1`
      );
      expect(writes.adoption).toBe(2);
    });
  });
}
