import { expect, test } from "@playwright/test";

test("来源覆盖可见，旧概览不能覆盖新稿，成片恢复仍显示待复核", async ({
  page,
}) => {
  const saved: Record<string, unknown>[] = [];
  await page.route("**/api/**", async (route) => {
    const path = new URL(route.request().url()).pathname;
    if (route.request().method() === "PATCH") {
      saved.push(route.request().postDataJSON());
      return route.fulfill({ json: { script: {} } });
    }
    if (path.endsWith("/review-report"))
      return route.fulfill({
        json: {
          report: {
            grade: "A",
            sections: [],
            suggestions: [],
            evidenceScope: {
              kind: "project_preflight",
              narrative: "unknown",
              continuity: "unknown",
              unverified: ["全片主观听审", "实际字幕内容"],
            },
          },
        },
      });
    if (path.endsWith("/export"))
      return route.fulfill({
        json: {
          status: "completed",
          videoUrl: "/saved.mp4",
          verification: {
            technicalStatus: "passed",
            deliveryStatus: "needs_review",
            contentHash: "a".repeat(64),
            checks: [
              {
                key: "full_decode",
                status: "passed",
                message: "实际音视频全片解码未报错",
              },
            ],
          },
        },
      });
    return route.fulfill({ json: [] });
  });
  await page.goto("/quality-first-batch.html");
  await expect(page.getByText("概览来源已对应当前剧本")).toBeVisible();
  await expect(
    page.getByText("展示9个原镜；未展示的3个原镜仍保留在生产分镜。")
  ).toBeVisible();
  await page.getByRole("button", { name: "保存分镜表打磨" }).click();
  await expect.poll(() => saved.length).toBe(1);
  expect(saved[0].expectedVersion).toBe(1);
  expect(saved[0].expectedSourceBasis).toEqual(expect.any(String));
  await page.getByRole("button", { name: "修改剧本" }).click();
  await expect(page.getByText(/剧本已更新，概览已过期/)).toBeVisible();
  await expect(
    page.getByRole("button", { name: "保存分镜表打磨" })
  ).toBeDisabled();
  await page.getByRole("button", { name: "生成审片报告" }).click();
  await expect(
    page.getByText("等级仅表示导出前检查结果，不代表完整成片已通过。")
  ).toBeVisible();
  await expect(page.getByText(/尚待核对：全片主观听审/)).toBeVisible();
  await page.getByRole("button", { name: "恢复最近成片" }).click();
  await expect(page.getByText("编码文件技术检查通过")).toBeVisible();
  await expect(
    page.getByText("画面内容、全片听审、字幕和封面仍待独立复核。")
  ).toBeVisible();
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth
    )
  ).toBe(true);
});
