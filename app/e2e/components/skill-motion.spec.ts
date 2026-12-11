import { readFile } from "node:fs/promises";
import { expect, test } from "@playwright/test";

test("移动尺寸下七种示例均按进度绘制不同画面，播放可暂停", async ({ page }) => {
  await page.goto("/skill-motion.html");
  const canvas = page.getByRole("img");
  const progress = page.getByRole("slider", { name: "动画预览进度" });
  const samples = new Set<string>();
  for (const renderer of [
    "handdrawn",
    "teardown",
    "factory",
    "machine",
    "blueprint",
    "anatomy",
    "experiment",
  ]) {
    await page.getByLabel("示例类型").selectOption(renderer);
    const firstFrame = await canvas.evaluate((node: HTMLCanvasElement) =>
      node.toDataURL()
    );
    samples.add(firstFrame);
    await progress.fill("2.5");
    await expect(progress).toHaveValue("2.5");
    const laterFrame = await canvas.evaluate((node: HTMLCanvasElement) =>
      node.toDataURL()
    );
    expect(laterFrame).not.toBe(firstFrame);
  }
  expect(samples.size).toBe(7);
  expect(
    await page.evaluate(() => document.documentElement.scrollWidth)
  ).toBeLessThanOrEqual(375);

  await page.getByRole("button", { name: "播放示例" }).click();
  await expect
    .poll(async () => Number(await progress.inputValue()))
    .toBeGreaterThan(2.5);
  await page.getByRole("button", { name: "暂停示例" }).click();
  await expect(page.getByRole("button", { name: "播放示例" })).toBeVisible();
});

test("桌面录制在播放时从头开始并下载与声明格式一致的视频", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto("/skill-motion.html");
  const progress = page.getByRole("slider", { name: "动画预览进度" });
  await progress.fill("4");
  await page.getByRole("button", { name: "播放示例" }).click();
  await page.getByRole("button", { name: "录制 6 秒预览" }).click();
  await expect(
    page.getByRole("button", { name: "录制预览中…" })
  ).toBeDisabled();
  await expect(progress).toBeDisabled();
  await expect
    .poll(async () => Number(await progress.inputValue()))
    .toBeLessThan(2);

  const link = page.getByRole("link", { name: /下载 (MP4|WEBM) 预览/ });
  await expect(link).toBeVisible({ timeout: 12_000 });
  const pendingDownload = page.waitForEvent("download");
  await link.click();
  const download = await pendingDownload;
  expect(download.suggestedFilename()).toMatch(/\.(mp4|webm)$/);
  const file = await readFile((await download.path())!);
  expect(file.length).toBeGreaterThan(10_000);
  if (download.suggestedFilename().endsWith(".mp4")) {
    expect(file.toString("ascii", 4, 8)).toBe("ftyp");
  } else {
    expect(file.subarray(0, 4).toString("hex")).toBe("1a45dfa3");
  }
});
