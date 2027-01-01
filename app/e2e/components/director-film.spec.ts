import { test, expect } from "@playwright/test";

for (const width of [375, 1440]) {
  test(
    width + "px 在对话补片头，冲突保留输入，恢复合成，复核并确认成片",
    async ({ page }) => {
      await page.setViewportSize({ width, height: 812 });
      const run = {
        id: "b".repeat(64),
        sequence: 5,
        total: 3,
        approved: 3,
        completed: 3,
        status: "pause",
        message: "请补片头",
        events: [],
        active: false,
        openingProjectId: "p1",
      };
      let saves = 0;
      await page.route("**/api/creation-agent/conversation**", (r) =>
        r.fulfill({
          json: {
            run: null,
            nodes: [],
            projects: [],
            turns: [
              {
                id: "t",
                status: "ready",
                message: "请合成整集",
                receipt: { text: "跟进本次合成", delivery: run },
              },
            ],
          },
        })
      );
      await page.route("**/api/creation-agent/delivery/film**", async (r) => {
        if (r.request().method() === "GET")
          return r.fulfill({
            json: { title: "归来", version: "c".repeat(64), programNo: "" },
          });
        const data = r.request().postDataJSON();
        expect((data.resume ?? data).sequence).toEqual(run.sequence);
        await new Promise((resolve) => setTimeout(resolve, 450));
        if (data.action === "opening") {
          expect(data.opening.licenseNo).toBe("沪批 2026-08");
          if (!saves++)
            return r.fulfill({
              status: 409,
              json: { error: "暂时无法保存，请重试。" },
            });
          Object.assign(run, {
            sequence: 6,
            openingProjectId: undefined,
            message: "请复核成片",
            film: {
              id: "f1",
              hash: "d".repeat(64),
              durationMs: 4000,
              review: {
                status: "uncertain",
                atMs: 1200,
                weakest: "停顿较长，请重点检查。",
              },
            },
            download: "/episode.mp4",
          });
          return r.fulfill({
            json: { ...data.opening, version: "a".repeat(64) },
          });
        }
        if (data.action === "comment") {
          expect(data).toMatchObject({
            note: "请缩短停顿",
            targetId: "f1",
            atMs: 0,
          });
          run.sequence++;
        } else {
          expect(data).toMatchObject({
            action: "decision",
            approve: true,
            acceptRisk: true,
          });
          Object.assign(run, {
            status: "done",
            message: "你已确认此版成片。",
            sequence: 8,
          });
        }
        return r.fulfill({ json: { ok: true } });
      });
      await page.goto("/creation-conversation.html");
      const save = page.getByRole("button", { name: "保存片头并继续合成" });
      // 没有编号的新作品先选中普通视频，不填编号也能保存。
      await expect(page.getByLabel("普通视频", { exact: true })).toBeChecked();
      await expect(page.getByLabel("节目编号", { exact: true })).toHaveCount(0);
      await expect(save).toBeEnabled();
      await page.getByLabel("发布版", { exact: true }).check();
      await expect(save).toBeDisabled();
      await expect(page.getByText(/没有编号时，请选择普通视频/)).toBeVisible();
      await page.getByLabel("许可证号", { exact: true }).fill("沪批 2026-08");
      await page.getByLabel("节目编号", { exact: true }).fill("节目 01");
      await save.click();
      await expect(page.getByText("正在保存并恢复合成…")).toBeDisabled();
      await expect(page.getByText("暂时无法保存，请重试。")).toBeVisible();
      await expect(page.getByLabel("许可证号", { exact: true })).toHaveValue(
        "沪批 2026-08"
      );
      await save.click();
      await expect(page.getByText("独立审查 · 不确定")).toBeVisible();
      await page.reload();
      await page.getByLabel(/暂停或拖动视频/).fill("请缩短停顿");
      await page.getByRole("button", { name: "记录时间点意见" }).click();
      await expect(page.getByText("正在记录意见…")).toBeDisabled();
      await expect(page.getByText("已记录 0.00 秒的意见。")).toBeVisible();
      await page.getByText(/接受风险并定稿/).click();
      await expect(page.getByText("正在确认成片…")).toBeDisabled();
      await expect(page.getByText("你已确认此版成片。")).toBeVisible();
      expect(
        await page.evaluate(() => document.documentElement.scrollWidth)
      ).toBeLessThanOrEqual(width);
    }
  );
}
