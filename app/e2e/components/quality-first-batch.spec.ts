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

for (const width of [375, 1280]) {
  test(
    "导出恢复显示音画时段、实测响度和检测未知 " + width,
    async ({ page }) => {
      await page.setViewportSize({ width, height: 812 });
      let unavailable = false;
      await page.route("**/api/**", async (route) => {
        if (!new URL(route.request().url()).pathname.endsWith("/export"))
          return route.fulfill({ json: [] });
        return route.fulfill({
          json: {
            status: "completed",
            videoUrl: "/saved.mp4",
            verification: {
              technicalStatus: unavailable ? "unknown" : "passed",
              deliveryStatus: "needs_review",
              checks: [],
              metrics: unavailable
                ? null
                : {
                    integratedLufs: -25.8,
                    truePeakDbtp: -10,
                    dialogueCheck: "unverified",
                  },
              findings: unavailable
                ? []
                : [
                    {
                      code: "DURATION_LONG",
                      startMs: 6000,
                      endMs: 10000,
                      severity: "P2",
                      description: "实测时长超出计划。",
                      suggestion: "保留末句，调整剪辑点。",
                    },
                  ],
            },
          },
        });
      });
      await page.goto("/quality-first-batch.html");
      const recover = page.getByRole("button", { name: "恢复最近成片" });
      await recover.click();
      await expect(page.getByText(/-25.8 LUFS.*-10.0 dBTP/)).toBeVisible();
      await expect(page.getByText(/6.000–10.000 秒/)).toBeVisible();
      await expect(page.getByText("保留末句，调整剪辑点。")).toBeVisible();
      await expect(page.getByText(/对白内容和口型尚未核对/)).toBeVisible();
      expect(
        await page.evaluate(
          () => document.documentElement.scrollWidth <= innerWidth
        )
      ).toBe(true);
      unavailable = true;
      await recover.click();
      await expect(page.getByText("编码文件技术检查尚未确认")).toBeVisible();
      await expect(page.getByText(/检测未完成/)).toBeVisible();
      await expect(page.getByText(/-25.8 LUFS/)).toHaveCount(0);
    }
  );
}
