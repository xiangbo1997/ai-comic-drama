import { test, expect } from "@playwright/test";
for (const width of [375, 1440]) {
  test(
    "全局质量面板读取片段、刷新等待、定位问题与审核采用 " + width,
    async ({ page }) => {
      await page.setViewportSize({ width, height: 850 });
      const board = {
        id: "board",
        version: 1,
        history: [],
        assets: [],
        document: {
          name: "竖屏试片",
          defaults: { duration: 8, aspectRatio: "9:16" },
          cards: [
            {
              id: "card",
              version: 1,
              title: "查看证件",
              duration: 8,
              aspectRatio: "9:16",
              prompt: "她抬眼",
              references: [],
              sourceSceneIds: [],
            },
          ],
        },
      };
      const result = {
        id: "clip",
        status: "COMPLETED",
        cost: 12,
        videoUrl: "/test.mp4",
      };
      const groups = [
        {
          id: "group",
          cardId: "card",
          cardVersion: 1,
          status: "COMPLETED",
          results: [result],
        },
      ];
      const endpoint = "**/api/projects/board-project/video-board";
      await page.route("**/api/ai-models/configs", (r) =>
        r.fulfill({ json: { configs: [] } })
      );
      await page.route(endpoint, (r) => r.fulfill({ json: { board } }));
      await page.route(endpoint + "/generate", (r) =>
        r.fulfill({ json: { groups } })
      );
      let state = "running",
        approved = false,
        adopted = false;
      const report = {
        duration: 10,
        hasAudio: true,
        issues: [],
        warnings: [],
        findings: [
          {
            severity: "P2",
            code: "DURATION_LONG",
            description: "超出计划 2 秒",
            suggestion: "核对剪辑点",
            startMs: 8000,
            endMs: 10000,
            needsRegeneration: null,
          },
        ],
        metrics: {
          frameRate: 24,
          analysisFps: 12,
          width: 720,
          height: 1280,
          integratedLufs: -18.6,
          decodeStatus: "passed",
        },
      };
      let checks: unknown[] = [];
      await page.route(endpoint + "/quality", async (r) => {
        if (r.request().method() === "POST") {
          const payload = r.request().postDataJSON();
          checks = payload.checks;
          expect(payload.atMs).toBe(8000);
          approved = true;
        }
        await r.fulfill({
          json: {
            reviews: [
              {
                id: "review",
                targetId: "clip",
                kind: "candidate",
                status: state,
                decision: approved
                  ? {
                      approved: true,
                      checks,
                      note: "已核对",
                      score: 100,
                      atMs: 8000,
                    }
                  : null,
                report: state === "completed" ? report : null,
              },
            ],
            timelineVersion: adopted ? 2 : 1,
            clips: adopted
              ? [{ cardId: "card", resultId: "clip", clipId: "A" }]
              : [],
            undo: adopted ? "receipt" : undefined,
          },
        });
      });
      await page.route(endpoint + "/adopt", async (r) => {
        const payload = r.request().postDataJSON();
        if (payload.action === "undo") {
          expect(payload.adoptionId).toBe("receipt");
          adopted = false;
        } else {
          expect(payload.reviewId).toBe("review");
          adopted = true;
        }
        await r.fulfill({ json: {} });
      });
      await page.goto("/video-board.html");
      await page.getByRole("button", { name: /全局质量面板/ }).click();
      await expect(
        page.getByRole("button", { name: /正在检测视频/ })
      ).toBeDisabled();
      await page.reload();
      await page.getByRole("button", { name: /全局质量面板/ }).click();
      await expect(
        page.getByRole("button", { name: /正在检测视频/ })
      ).toBeDisabled();
      state = "completed";
      await page.getByRole("button", { name: "刷新记录" }).click();
      await expect(page.getByText("超出计划 2 秒")).toBeVisible();
      await page.getByRole("button", { name: /定位画面/ }).click();
      await expect(
        page.getByRole("link", { name: /证据原图/ })
      ).toHaveAttribute("href", /atMs=8000/);
      const save = page.getByRole("button", { name: "保存七项审核" });
      await expect(save).toBeDisabled();
      for (const name of [
        "画质与场景",
        "人物一致性",
        "动作与道具",
        "镜头语言",
        "表演与口型",
        "声轨与字幕",
        "剧情节奏",
      ])
        await page
          .getByRole("combobox", { name, exact: true })
          .selectOption("pass");
      await page.getByPlaceholder(/填写具体表现/).fill("已核对");
      await save.click();
      await expect(page.getByText(/人工核对 100/)).toBeVisible();
      await page.getByRole("button", { name: "采用到时间线" }).click();
      await expect(page.getByText("当前候选已在时间线中。")).toBeVisible();
      await page.getByRole("button", { name: "回滚上次采用" }).click();
      await expect(
        page.getByRole("button", { name: "采用到时间线" })
      ).toBeVisible();
      expect(
        await page.evaluate(() => document.documentElement.scrollWidth)
      ).toBeLessThanOrEqual(width + 1);
    }
  );
}
