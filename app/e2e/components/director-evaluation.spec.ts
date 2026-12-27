import { test, expect } from "@playwright/test";
import { execFileSync } from "node:child_process";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";

for (const width of [375, 1440])
  test(width + "px 离线片段校准、分组校验和匿名评分", async ({ page }) => {
    await page.setViewportSize({ width, height: 840 });
    await page.goto(
      pathToFileURL(
        resolve("../docs/architecture/creative-director-evaluation.html")
      ).href
    );
    const input = page.locator("#labels");
    const rows = [
      {
        id: "1",
        human: { identity: true, room: false, action: true },
        checks: { identity: false, room: true, action: null },
      },
    ];
    await input.setInputFiles({
      name: "review.json",
      mimeType: "application/json",
      buffer: Buffer.from(JSON.stringify(rows)),
    });
    await expect(page.locator("#report")).toContainText("人物身份　误报 1");
    await expect(page.locator("#report")).toContainText(
      "房间　误报 0 · 漏报 1"
    );
    await expect(page.locator("#report")).toContainText(
      "动作　误报 0 · 漏报 0 · 一致 0 · 无法判断 1"
    );
    const buffer = execFileSync("ffmpeg", [
      "-v",
      "error",
      "-f",
      "lavfi",
      "-i",
      "color=blue:size=64x64:rate=5:duration=1",
      "-c:v",
      "libvpx",
      "-threads",
      "1",
      "-f",
      "webm",
      "pipe:1",
    ]);
    const files = ["A", "B", "C", "D"].map((k) => ({
      name: k + "01.webm",
      mimeType: "video/webm",
      buffer,
    }));
    await page.locator("#films").setInputFiles(files.slice(1));
    await expect(page.locator("#notice")).toContainText("文件不完整");
    await page.locator("#films").setInputFiles(files);
    await expect(page.locator("#player video")).toHaveCount(4);
    await expect(page.locator("#player")).not.toContainText("01.webm");
    await page.waitForFunction(() =>
      [...document.querySelectorAll("video")].every((v) => v.readyState >= 1)
    );
    for (const el of await page.locator("#player input[type=number]").all())
      await el.fill("0.6");
    await page.locator("select").selectOption("0");
    await page.getByRole("button", { name: /提交评分/ }).click();
    await expect(page.locator("#summary")).toContainText("甲 = ");
    await expect(page.locator("#notice")).toContainText("暂不建议扩大试点");
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth)
    ).toBeLessThanOrEqual(width);
  });
