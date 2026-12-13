import { expect, test } from "@playwright/test";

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
