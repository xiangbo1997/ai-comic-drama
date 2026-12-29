import { expect, test } from "@playwright/test";
import type { CreationConversation } from "../../src/lib/creation-conversation";

for (const width of [375, 1440])
  test(
    width + "px 需求确认绑定原稿，等待、刷新、受阻、终审始终按后台状态显示",
    async ({ page }) => {
      await page.setViewportSize({ width, height: 812 });
      const action = {
        action: "confirm_brief" as const,
        runId: "project",
        workspaceId: "draft",
        version: 1,
        revisionId: "idea-1",
      };
      const data: CreationConversation = {
        run: null,
        nodes: [],
        projects: [],
        turns: [
          {
            id: "latest",
            message: "请写完整",
            status: "ready",
            receipt: { text: "需求已保存，尚未动笔。" },
          },
        ],
        writingNotice: {
          title: "《旧表》· 故事需求第 1 版",
          text: "确认后在原工作区自动写到终审。",
          request: action,
        },
      };
      let posts = 0;
      let finish!: () => void;
      const waiting = new Promise<void>((resolve) => {
        finish = resolve;
      });
      await page.route(
        "**/api/creation-agent/conversation**",
        async (route) => {
          const req = route.request();
          if (req.method() === "POST") {
            posts++;
            expect(req.postDataJSON().writingRequest).toEqual(action);
            await waiting;
            data.turns.push({
              id: req.postDataJSON().requestId,
              message: req.postDataJSON().message,
              status: "ready",
              receipt: { text: "正在审核故事需求" },
            });
            data.writingNotice = {
              title: "正在审核故事需求",
              text: "文字调用已用 1/25 次。可以关掉页面。",
              running: true,
            };
            return route.fulfill({ json: { ok: true } });
          }
          return route.fulfill({ json: data });
        }
      );
      await page.goto("/creation-conversation.html");
      const card = page.getByRole("region", { name: "剧本进度与选择" });
      const approve = card.getByRole("button", { name: "按这版写到终审" });
      await expect(approve).toBeInViewport();
      await approve.click();
      await expect(
        card.getByRole("button", { name: "正在确认需求并启动写作…" })
      ).toBeDisabled();
      finish();
      await expect(
        card.getByRole("button", { name: "正在审核故事需求…" })
      ).toBeDisabled();
      await page.reload();
      await expect(card).toContainText("1/25");
      data.writingNotice = {
        title: "故事需求待核对",
        text: "上次调用结果未知，请先核对原任务。",
      };
      await page.reload();
      await expect(card).toContainText("请先核对原任务");
      await expect(approve).toHaveCount(0);
      data.writingNotice = {
        title: "单集剧本已通过全剧终审",
        text: "请重点读场1-1。",
      };
      await page.reload();
      await expect(card).toContainText("请重点读场1-1");
      expect(posts).toBe(1);
    }
  );

for (const width of [375, 1440])
  test(
    width + "px 未定规模的选题先填集数、时长，失败后保留所填规格",
    async ({ page }) => {
      await page.setViewportSize({ width, height: 812 });
      const id = "4adf4df6-c4cb-4402-af79-cbcd1e95321f";
      let attempts = 0;
      await page.route(
        "**/api/creation-agent/conversation**",
        async (route) => {
          if (route.request().method() === "POST") {
            const body = route.request().postDataJSON();
            expect(body.topicAction).toEqual({
              action: "create",
              turnId: id,
              episodeCount: 3,
              seconds: 180,
            });
            attempts++;
            return route.fulfill({
              status: 409,
              json: { error: "工作区暂不可用，请稍后重试。" },
            });
          }
          return route.fulfill({
            json: {
              nodes: [],
              projects: [],
              run: null,
              turns: [
                {
                  id,
                  status: "ready",
                  message: "沿用这个方向",
                  receipt: {
                    text: "确认规模后再创建草稿。",
                    topic: {
                      platforms: ["wechat_channels"],
                      canCreate: true,
                      selected: 0,
                      report: {
                        keywords: "重逢",
                        platforms: [],
                        directions: [
                          {
                            title: "旧表",
                            premise: "姐妹重逢",
                            opening: "表停了",
                            progression: "再拨一次",
                            rationale: "动机明确",
                            sourceIds: [],
                          },
                        ],
                      },
                    },
                  },
                },
              ],
            },
          });
        }
      );
      await page.goto("/creation-conversation.html?project=new-fixture");
      const card = page.getByRole("region", { name: "选题搜索 Agent" });
      await expect(
        card.getByRole("button", { name: /创建写作草稿/ })
      ).toHaveCount(0);
      const count = card.getByRole("spinbutton", { name: /集数/ });
      const seconds = card.getByRole("spinbutton", { name: /每集秒数/ });
      await count.fill("3");
      await seconds.fill("9");
      await expect(
        card.getByRole("button", { name: /创建写作草稿/ })
      ).toHaveCount(0);
      await seconds.fill("180");
      await card
        .getByRole("button", { name: "按 3 集 · 每集约 180 秒创建写作草稿" })
        .click();
      await expect(
        page.getByText("工作区暂不可用，请稍后重试。").first()
      ).toBeVisible();
      await expect(count).toHaveValue("3");
      await expect(seconds).toHaveValue("180");
      expect(attempts).toBe(1);
    }
  );
