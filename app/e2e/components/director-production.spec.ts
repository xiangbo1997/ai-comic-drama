import { expect, test } from "@playwright/test";
for (const width of [375, 1440])
  test(
    width + "px 导演记忆保存、冲突恢复、刷新续查与完成",
    async ({ page }) => {
      await page.setViewportSize({ width, height: 812 });
      const preference = "对白后留半秒空镜";
      const production = {
        current: "剧本终稿",
        mode: "standard",
        storage: true,
        stateVersion: "v1",
        activity: "暂无在途任务",
        decision: "请核对本版正文",
        stages: {
          script: { target: "script", status: "draft", reason: "待终审" },
        },
        episodes: [{ episode: 1, scenes: 2, revisionId: "script-1" }],
        affected: [],
        budget: { approved: 0 },
        intents: [],
        memories: [] as { id: string; content: string; scope: string }[],
        working: "",
        notice: "",
      };
      const data = {
        run: {
          id: "work",
          status: "ready",
          workflow: "screenplay",
          brief: {
            title: "旧表",
            episodeCount: 1,
            style: "写实",
            aspectRatio: "9:16",
          },
        },
        nodes: [],
        projects: [],
        turns: [],
        production,
      };
      let done!: () => void;
      const wait = new Promise<void>((r) => {
        done = r;
      });
      let writes = 0;
      await page.route("**/api/creation-agent/conversation**", (route) =>
        route.fulfill({ json: data })
      );
      await page.route("**/api/creation-agent/director", async (route) => {
        const body = route.request().postDataJSON();
        writes++;
        expect(body.runId).toBe("work");
        if (body.operation.name === "direct") {
          production.working = production.activity =
            "正在整理作品设定和场次意图";
          production.stateVersion = "v4";
          return route.fulfill({
            status: 202,
            json: { status: "queued", summary: "场次意图已排队" },
          });
        }
        expect(body.operation).toEqual({
          name: "remember",
          content: preference,
          scope: "author",
        });
        if (writes === 1) {
          await wait;
          production.stateVersion = "v2";
          return route.fulfill({
            status: 409,
            json: { error: "作品已有更新，请核对原稿。" },
          });
        }
        expect(body.baseVersion).toBe("v2");
        production.memories = [
          { id: "memory", scope: "author", content: preference },
        ];
        production.stateVersion = "v3";
        return route.fulfill({
          json: { status: "done", summary: "已保存偏好。" },
        });
      });
      await page.goto("/creation-conversation.html");
      const panel = page.getByRole("region", { name: "更多设置" });
      const openPreferences = async () => {
        if (width < 768)
          await page.getByRole("button", { name: "收起对话" }).click();
        await page.getByRole("button", { name: "更多设置" }).click();
        await panel.getByText("创作偏好与记忆").click();
      };
      await openPreferences();
      const field = panel.getByLabel("记忆内容");
      await field.fill(preference);
      await panel.getByLabel("记忆范围").selectOption("author");
      const save = panel.getByRole("button", { name: "记住这条偏好" });
      await save.click();
      await expect(
        panel.getByRole("button", { name: "正在保存记忆…" })
      ).toBeDisabled();
      done();
      await expect(panel.getByRole("alert")).toContainText("请核对原稿");
      await expect(field).toHaveValue(preference);
      await save.click();
      await expect(panel.getByText("作者偏好 · " + preference)).toBeVisible();
      await expect(field).toHaveValue("");
      await panel.getByRole("button", { name: /整理本集意图/ }).click();
      const waiting = panel.getByRole("button", { name: "正在整理场次意图…" });
      await expect(waiting).toBeDisabled();
      await page.reload();
      await openPreferences();
      await expect(waiting).toBeDisabled();
      await expect(
        page.getByRole("button", { name: "停止本次整理" })
      ).toBeEnabled();
      expect(
        await page.evaluate(() => document.documentElement.scrollWidth)
      ).toBeLessThanOrEqual(width);
      production.working = "";
      production.activity = "暂无在途任务";
      production.notice = "请核对妹妹推门的停顿";
      production.stateVersion = "v5";
      await expect(panel).toContainText(production.notice, { timeout: 8000 });
      await expect(
        panel.getByRole("button", { name: /整理本集意图/ })
      ).toBeEnabled();
      expect(writes).toBe(3);
    }
  );
