import { expect, test } from "@playwright/test";
import type { CreationConversation } from "../../src/lib/creation-conversation";

for (const width of [375, 1440]) {
  test(`导演整集委托 ${width} 绑定复核选项，刷新保留进度且不提交视频`, async ({
    page,
  }) => {
    await page.setViewportSize({ width, height: 812 });
    const label = "委托创作 Agent 逐镜复核，通过后采用整集分镜";
    const turnId = "55a4166b-9e1b-427b-a463-0586089633fe",
      optionId = "73a11a3a-b6dd-42ec-93b7-5aa23064f576";
    const data: CreationConversation = {
      projects: [],
      nodes: [],
      run: null,
      turns: [
        {
          id: turnId,
          status: "ready",
          message: "核对候选",
          receipt: {
            text: "整集候选待复核。",
            questions: [
              {
                question: "第 1 集 · 77 镜 · 核对后选择",
                options: [
                  "采用候选分镜",
                  "放弃这份候选",
                  { label, optionId, resolution: "director_review" },
                ],
              },
            ],
          },
        },
      ],
    };
    const posts: unknown[] = [];
    await page.route("**/api/creation-agent/conversation**", (route) => {
      const req = route.request();
      if (req.method() === "POST") {
        const body = req.postDataJSON();
        posts.push(body);
        data.turns.push({
          id: body.requestId,
          status: "processing",
          message: body.message,
          choiceReply: body.choiceReply,
        });
        return route.fulfill({ status: 202, json: { id: "ok" } });
      }
      return route.fulfill({ json: data });
    });
    await page.goto("/creation-conversation.html?project=projectA");
    const panel = page.getByRole("region", { name: "Agent 对话" });
    await panel.getByRole("radio", { name: label }).check();
    const send = panel.getByRole("button", { name: label, exact: true });
    await expect(send).toBeEnabled();
    expect(posts).toHaveLength(0);
    await send.click();
    const busy = panel.getByRole("button", { name: "正在" + label + "…" });
    await expect(busy).toBeDisabled();
    await page.reload();
    await expect(busy).toBeDisabled();
    expect(posts).toHaveLength(1);
    expect(posts[0]).toMatchObject({
      choiceReply: { turnId, answers: [2], optionId },
    });
    expect(posts[0]).not.toHaveProperty("quoteTurnId");
    expect(posts[0]).not.toHaveProperty("control");
    expect(await panel.evaluate((e) => e.scrollWidth <= e.clientWidth)).toBe(
      true
    );
    data.turns[1] = {
      ...data.turns[1],
      status: "ready",
      receipt: { text: "已保留原稿及修订候选。" },
    };
    await page.reload();
    await expect(panel.getByText("已保留原稿及修订候选。")).toBeVisible();
    await expect(panel.getByRole("radio")).toHaveCount(0);
  });
}
