import { expect, test, type Page } from "@playwright/test";

const script = {
  schemaVersion: 1,
  title: "门外的未来",
  hook: "她看见未来的自己",
  premise: "两个自己在门口相遇",
  targetDurationSec: 15,
  aspectRatio: "9:16",
  characters: [],
  shots: [
    {
      key: "s1",
      durationSec: 15,
      description: "门前的人回头",
      imagePrompt: "门前的人",
      videoPrompt: "回头",
      dialogue: "是你",
      narration: "",
      subtitle: "是你",
      characterKeys: [],
    },
  ],
  ending: "门缓缓关上",
  suggestedCaption: "未来来信",
  hashtags: [],
};
async function shortVideo(page: Page) {
  let planned = false;
  const plan = {
    id: "motion-run",
    kind: "RENDER",
    status: "PLANNED",
    version: 1,
    planHash: "hash",
    spentCredits: 0,
    reservedCredits: 0,
    maxCredits: 100,
    plan: {
      renderMode: "motion",
      models: [],
      upperBoundCredits: 3,
      supplierFees: "上游另行计费",
    },
  };
  await page.route("**/api/short-videos/**", async (route) => {
    const path = new URL(route.request().url()).pathname.split(
      "/api/short-videos/"
    )[1];
    if (path === "capabilities")
      return route.fulfill({
        json: {
          userId: "isolated",
          autoSubmitEnabled: false,
          defaultTimeZone: "Asia/Shanghai",
          platforms: [],
        },
      });
    if (path === "models")
      return route.fulfill({
        json: {
          items: [
            {
              id: "image-model",
              selectedModel: "image",
              provider: { category: "IMAGE", name: "test" },
            },
          ],
        },
      });
    if (path === "videos/video-1")
      return route.fulfill({
        json: {
          id: "video-1",
          title: script.title,
          version: 1,
          scripts: [
            { id: "script-1", version: 1, origin: "MANUAL", content: script },
          ],
          artifacts: [],
          runs: planned ? [plan] : [],
        },
      });
    if (path === "runs/motion-run") return route.fulfill({ json: plan });
    if (path === "videos/video-1/render-plans") {
      planned = true;
      return route.fulfill({ json: plan });
    }
    return route.fulfill({ json: { items: [], nextCursor: null } });
  });
}

test("编辑器保存三种出片模式，切换本身不生成素材", async ({ page }) => {
  const requests: string[] = [];
  page.on("request", (request) => {
    if (request.url().includes("/api/")) requests.push(request.url());
  });
  await page.goto("/motion-comic.html");
  const select = page.getByRole("combobox", { name: "出片模式" });
  for (const strategy of ["motion", "hybrid", "full"]) {
    await select.selectOption(strategy);
    await expect(page.getByLabel("已保存出片模式")).toHaveText(strategy);
  }
  expect(requests).toEqual([]);
  await expect(page.locator("body")).toHaveJSProperty("scrollWidth", 375);
  await select.selectOption("motion");
  for (const width of [375, 1280]) {
    await page.setViewportSize({ width, height: 812 });
    await expect(page.locator("body")).toHaveJSProperty("scrollWidth", width);
    await page.screenshot({
      path: `/tmp/motion-comic-ui-${width}.png`,
      fullPage: true,
    });
  }
});

test("无视频模型也能创建动态漫计划，切换表单不改变已建计划模式", async ({
  page,
}) => {
  await shortVideo(page);
  await page.goto("/short-video.html");
  const create = page.getByRole("button", {
    name: "查看生成计划",
    exact: true,
  });
  await page
    .getByRole("combobox", { name: "IMAGE模型" })
    .selectOption("image-model");
  await expect(create).toBeDisabled();
  await page.getByRole("combobox", { name: "出片方式" }).selectOption("motion");
  await expect(page.getByRole("combobox", { name: "VIDEO模型" })).toHaveCount(
    0
  );
  await expect(create).toBeEnabled();
  const request = page.waitForRequest(
    (req) => req.url().endsWith("/render-plans") && req.method() === "POST"
  );
  await create.click();
  const body = (await request).postDataJSON();
  expect(body).toMatchObject({
    renderMode: "motion",
    modelConfigIds: { image: "image-model" },
    ttsEnabled: false,
  });
  expect(body.modelConfigIds).not.toHaveProperty("video");
  await expect(page.getByLabel("计划出片方式")).toHaveText("图片动态漫");
  await page.getByRole("combobox", { name: "出片方式" }).selectOption("video");
  await expect(page.getByLabel("计划出片方式")).toHaveText("图片动态漫");
  await expect(create).toBeDisabled();
});

test("图片横移在起点、中点和终点均覆盖画面，不露黑边", async ({ page }) => {
  await page.goto("/motion-comic.html");
  for (const name of ["kenBurnsPanLeft", "kenBurnsPanRight"]) {
    const gaps = await page
      .getByTestId("pan-image")
      .evaluate((element, animationName) => {
        const image = element as HTMLElement;
        image.style.animationName = animationName;
        const animation = image.getAnimations()[0];
        animation.pause();
        return [0, 5000, 10000].map((time) => {
          animation.currentTime = time;
          const bounds = image.getBoundingClientRect();
          const frame = image.parentElement!.getBoundingClientRect();
          return {
            left: bounds.left - frame.left,
            right: frame.right - bounds.right,
            translateX: new DOMMatrix(getComputedStyle(image).transform).m41,
          };
        });
      }, name);
    for (const gap of gaps) {
      expect(gap.left).toBeLessThanOrEqual(0.05);
      expect(gap.right).toBeLessThanOrEqual(0.05);
    }
    const start = gaps[0].translateX;
    const end = gaps[2].translateX;
    if (name === "kenBurnsPanLeft") {
      expect(start).toBeLessThan(0);
      expect(end).toBeGreaterThan(0);
      expect(end).toBeGreaterThan(start);
    } else {
      expect(start).toBeGreaterThan(0);
      expect(end).toBeLessThan(0);
      expect(end).toBeLessThan(start);
    }
  }
});

test("动态漫预览优先图片，切回完整视频复用原视频素材", async ({ page }) => {
  await page.route("**/legacy-video.mp4", (route) =>
    route.fulfill({ status: 204 })
  );
  await page.goto("/motion-comic.html");
  const preview = page.getByRole("region", { name: "双素材预览" });
  await expect(preview.locator("video")).toHaveAttribute(
    "src",
    "/legacy-video.mp4"
  );
  await page.getByRole("combobox", { name: "出片模式" }).selectOption("motion");
  await expect(preview.locator("video")).toHaveCount(0);
  await expect(preview.locator("img")).toHaveCount(1);
  await expect(preview.getByText("0:15", { exact: true })).toBeVisible();
  await page.getByRole("combobox", { name: "出片模式" }).selectOption("full");
  await expect(preview.locator("video")).toHaveAttribute(
    "src",
    "/legacy-video.mp4"
  );
  await expect(preview.locator("img")).toHaveCount(0);
});
