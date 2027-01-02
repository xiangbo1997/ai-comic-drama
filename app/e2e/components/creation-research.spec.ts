import { expect, test } from "@playwright/test";
import type { CreationConversation } from "../../src/lib/creation-conversation";
import type { TopicCard } from "../../src/lib/creation-research";

for (const width of [375, 1440]) {
  test(width + "px 选题研究 · 自填、等待刷新、恢复和建稿", async ({ page }) => {
    await page.setViewportSize({ width, height: 812 });
    const card: TopicCard = {
      platforms: ["wechat_channels"],
      seconds: 180,
      agent: "视频号·中老年女频家庭伦理",
      canCreate: true,
    };
    const data: CreationConversation = {
      projects: [],
      nodes: [],
      run: null,
      turns: [
        {
          id: "ask",
          status: "ready",
          message: "做三分钟视频号短剧",
          receipt: {
            text: "先定一个故事。",
            acceptsRequest: true,
            topic: card,
            questions: [{ question: "核心矛盾？", options: ["卖房", "搬家"] }],
          },
        },
      ],
    };
    const posts: string[] = [];
    const user = "先搜一下再决定吧";
    await page.route("**/api/creation-agent/conversation**", (route) => {
      if (route.request().method() === "POST") {
        const body = route.request().postDataJSON();
        posts.push(body.topicAction?.action ?? "custom");
        if (body.choiceReply) {
          expect(body.choiceReply).toEqual({
            turnId: "ask",
            answers: [user],
            asMessage: true,
          });
          if (posts.length === 1)
            return route.fulfill({
              status: 409,
              json: { error: "连接中断，请重试" },
            });
        }
        const id = body.requestId;
        data.turns.push({
          id,
          status: "processing",
          message: body.message,
          activity: "正在整理原创方向…",
          choiceReply: body.choiceReply,
          topicAction: body.topicAction,
        });
        return route.fulfill({ status: 202, json: { id } });
      }
      return route.fulfill({ json: data });
    });
    const button = (name: string) =>
      page.getByRole("button", { name, exact: true });
    const finish = async (text: string, topic?: TopicCard) => {
      Object.assign(data.turns.at(-1)!, {
        status: "ready",
        receipt: { text, topic },
      });
      await page.reload();
    };
    await page.goto("/creation-conversation.html?project=new-fixture");
    await expect(button("搜索微信视频号选题")).toBeEnabled();
    await page.getByRole("radio", { name: /自己填写/ }).check();
    const field = page.getByRole("textbox", { name: "核心矛盾？" });
    await field.fill(user);
    await button("发送给导演").click();
    await expect(page.getByText("连接中断，请重试").first()).toBeVisible();
    await expect(field).toHaveValue(user);
    await button("发送给导演").click();
    await expect(button("导演正在处理要求…")).toBeDisabled();
    await page.reload();
    await expect(button("导演正在处理要求…")).toBeDisabled();
    const evidence: NonNullable<TopicCard["evidence"]> = {
      keywords: "家庭伦理",
      platforms: [
        {
          platform: "wechat_channels",
          status: "found",
          sources: [
            {
              id: "s1",
              url: "https://example.org/a",
              title: "真实报道",
              snippet: "",
              kind: "news",
            },
          ],
        },
      ],
    };
    await finish("已查资料，未生成建议", { ...card, evidence, failed: true });
    await button("沿用已查资料，重新生成建议").click();
    await expect(button("正在重新生成建议…")).toBeDisabled();
    await page.reload();
    await expect(button("正在重新生成建议…")).toBeDisabled();
    const report = {
      ...evidence,
      directions: [
        {
          title: "换班",
          premise: "医院照护",
          opening: "谁来照护母亲",
          progression: "小姑接班",
          rationale: "回收承诺",
          sourceIds: ["s1"],
        },
        {
          title: "《分家饭》",
          premise: "一桌菜没人动",
          opening: "碗碎了",
          progression: "母亲离席",
          rationale: "当面冲突",
          sourceIds: [],
        },
      ],
    };
    await finish("首推换班", { ...card, report });
    await expect(page.getByText("首推《换班》")).toBeVisible();
    // 旧卡片里自带书名号的片名不再叠两层。
    await expect(page.getByText("方向 2《分家饭》")).toBeVisible();
    await expect(
      page.getByRole("link", { name: "参考报道 · 真实报道" })
    ).toHaveAttribute("href", "https://example.org/a");
    await button("采用方向 1 到故事需求").click();
    await expect(button("正在采用方向 1…")).toBeDisabled();
    await finish("已采用", { ...card, report, selected: 0 });
    // 采用后只留片名和开写按钮，内容和其他方向收起来。
    const adopted = page.getByRole("region", { name: "选题搜索 Agent" }).last();
    await expect(adopted.getByText("已采用《换班》")).toBeVisible();
    await expect(adopted.getByText("医院照护")).toBeHidden();
    await expect(adopted.getByText("一桌菜没人动")).toBeHidden();
    await adopted.getByText("其他 1 个方向").click();
    await expect(adopted.getByText("一桌菜没人动")).toBeVisible();
    await adopted.getByText("其他 1 个方向").click();
    await button("按 1 集 · 每集约 180 秒创建写作草稿").click();
    await expect(button("正在创建写作草稿…")).toBeDisabled();
    await finish("已创建写作草稿");
    await expect(
      page.getByText("已创建写作草稿", { exact: true })
    ).toBeVisible();
    expect(posts).toEqual(["custom", "custom", "recommend", "adopt", "create"]);
    expect(
      await page.evaluate(() => document.body.scrollWidth <= window.innerWidth)
    ).toBe(true);
  });
}
