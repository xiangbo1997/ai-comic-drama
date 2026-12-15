import { expect, test, type Page } from "@playwright/test";

const endpoint = "**/api/projects/video/storyboard-segment-video**";
const sourceFingerprint = "a".repeat(64);
const defaultPrompt =
  "【起始状态】母亲在门口端盆。\n【镜头】儿子停在床边，母亲望向他。\n【结束状态】盆仍在母亲手中。";
const editedPrompt = `${defaultPrompt}\n母亲始终保留在画面左侧。`;
const model = "sd11-seedance-2.0-fast";
const plan = {
  segmentId: "01",
  sourceFingerprint,
  sceneIds: ["s1", "s2"],
  aspect: "9:16",
  duration: 9,
  shots: [
    {
      sceneId: "s1",
      shot: {
        id: "镜头 1",
        startMs: 12000,
        endMs: 16000,
        visual: "儿子把箱子推到床边",
        action: "箱轮越过门槛后停下",
      },
    },
    {
      sceneId: "s2",
      shot: {
        id: "镜头 2",
        startMs: 16000,
        endMs: 21000,
        visual: "母亲端盆站在门口",
        dialogue: "你问过我吗？",
        speaker: "母亲",
        continuity: "盆一直由母亲双手端住",
      },
    },
  ],
  references: [
    {
      slot: "首帧",
      name: "本段起始图",
      purpose: "运动起点",
      version: "b".repeat(64),
    },
    {
      slot: "[图2]",
      name: "母亲定妆图",
      kind: "character",
      purpose: "角色参考",
      version: "c".repeat(64),
      previewUrl: "/api/asset-media/reference/content",
    },
  ],
  prompt: defaultPrompt,
  model,
  warnings: [],
};

async function mockModel(page: Page) {
  await page.route("**/api/ai-models/configs", (route) =>
    route.fulfill({
      json: {
        configs: [
          {
            id: "seedance",
            providerId: "seedance-provider",
            provider: {
              id: "seedance-provider",
              name: "Seedance",
              slug: "seedance",
              category: "VIDEO",
              models: [{ id: model, name: "Seedance 2.0 Fast" }],
            },
            selectedModel: model,
            isDefault: true,
            testStatus: "SUCCESS",
            isEnabled: true,
          },
        ],
      },
    })
  );
}

type SegmentTask = {
  id: string;
  status: "PROCESSING" | "FAILED" | "COMPLETED";
  sourceFingerprint: string;
  prompt: string;
  error?: string;
  videoUrl?: string;
  duration?: number;
};

for (const width of [375, 1366]) {
  test.describe(`${width}px 按段生成视频`, () => {
    test.beforeEach(async ({ page }) => {
      await page.setViewportSize({ width, height: 900 });
      await mockModel(page);
    });

    test("保存当前提示词并从刷新恢复进行中的同一任务", async ({ page }) => {
      let task: SegmentTask | undefined;
      let releasePost = () => {};
      const postResponse = new Promise<void>((resolve) => {
        releasePost = resolve;
      });
      let writes = 0;
      await page.route(endpoint, async (route) => {
        const request = route.request();
        if (request.method() === "GET") {
          const params = new URL(request.url()).searchParams;
          expect(params.get("sceneId")).toBe("s1");
          expect(params.get("videoConfigId")).toBe("seedance");
          return route.fulfill({ json: { plan, task } });
        }

        expect(request.method()).toBe("POST");
        expect(request.postDataJSON()).toEqual({
          sceneId: "s1",
          videoConfigId: "seedance",
          sourceFingerprint,
          prompt: editedPrompt,
        });
        writes += 1;
        task = {
          id: `task-${writes}`,
          status: "PROCESSING",
          sourceFingerprint,
          prompt: editedPrompt,
        };
        if (writes === 1) await postResponse;
        return route.fulfill({ status: 202, json: { task } });
      });
      await page.route("**/media/segment-candidate.mp4", (route) =>
        route.fulfill({ status: 204 })
      );

      await page.goto("/storyboard-segment-video.html");
      const prompt = page.getByRole("textbox", { name: "本段视频提示词" });
      const active = page.getByRole("button", { name: "正在生成本段视频…" });
      await expect(prompt).toHaveValue(defaultPrompt);
      await expect(page.getByRole("img", { name: "母亲定妆图" })).toBeVisible();
      await expect(page.getByText("原文台词用于后期配音。")).toBeHidden();
      await expect(
        page.locator("details", { hasText: "视频设置" })
      ).not.toHaveAttribute("open", "");
      await page.getByText("查看逐镜分镜与台词", { exact: true }).click();
      await expect(page.getByText("原文台词用于后期配音。")).toBeVisible();
      await expect(
        page.getByText("镜头 1", { exact: false }).first()
      ).toBeVisible();
      await expect(
        page.getByText("镜头 2", { exact: false }).first()
      ).toBeVisible();
      await prompt.fill(editedPrompt);
      await page
        .getByRole("button", { name: "生成本段视频", exact: true })
        .click();
      await expect(active).toBeDisabled();
      releasePost();
      await expect.poll(() => writes).toBe(1);
      await page.reload({ waitUntil: "commit" });
      await expect(active).toBeDisabled();
      await expect(prompt).toHaveValue(editedPrompt);
      expect(writes).toBe(1);

      task = {
        id: "task-1",
        status: "FAILED",
        sourceFingerprint,
        prompt: editedPrompt,
        error: "视频通道暂时不可用",
      };
      await expect(
        page.getByText("视频通道暂时不可用", { exact: false }).first()
      ).toBeVisible();
      await expect(prompt).toHaveValue(editedPrompt);
      await page.getByRole("button", { name: "重试生成本段视频" }).click();
      await expect(active).toBeDisabled();
      await expect.poll(() => writes).toBe(2);

      task = {
        id: "task-2",
        status: "COMPLETED",
        sourceFingerprint,
        prompt: editedPrompt,
        videoUrl: "/media/segment-candidate.mp4",
        duration: 9,
      };
      await expect(
        page.getByText("本段视频已生成", { exact: false }).first()
      ).toBeVisible();
      await expect(
        page.getByRole("link", { name: "下载本段视频" })
      ).toHaveAttribute("href", task.videoUrl!);
      await expect(page.locator("video")).toHaveAttribute(
        "src",
        task.videoUrl!
      );
      await page.reload({ waitUntil: "commit" });
      await expect(
        page.getByRole("link", { name: "下载本段视频" })
      ).toBeVisible();
      expect(writes).toBe(2);
      expect(
        await page.evaluate(() => document.documentElement.scrollWidth)
      ).toBeLessThanOrEqual(width);
    });

    test("15 秒分段显示通道时长上限并禁用生成", async ({ page }) => {
      const issue = "当前模型单次最长 10 秒，本段需要 15 秒。";
      await page.route(endpoint, (route) => {
        const request = route.request();
        expect(request.method()).toBe("GET");
        expect(new URL(request.url()).searchParams.get("sceneId")).toBe("long");
        return route.fulfill({
          json: {
            plan: {
              ...plan,
              sceneIds: ["long", "s2"],
              duration: 15,
              issue,
            },
          },
        });
      });

      await page.goto("/storyboard-segment-video.html?long");
      await expect(page.getByText(issue, { exact: false })).toBeVisible();
      await page.getByRole("button", { name: "更换视频模型" }).click();
      await expect(
        page.locator("details", { hasText: "视频设置" })
      ).toHaveAttribute("open", "");
      await expect(
        page.getByRole("button", { name: "生成本段视频", exact: true })
      ).toBeDisabled();
      expect(
        await page.evaluate(() => document.documentElement.scrollWidth)
      ).toBeLessThanOrEqual(width);
    });
  });
}
