import type { Page } from "@playwright/test";

export const storyCard = {
  title: "拿回老店",
  protagonist: "林秀兰，被赶出老店的母亲。",
  goal: "拿回老店。",
  obstacle: "儿子已经把店卖了。",
  ending: "她重新开门。",
};

/** 导演故事卡的本地假数据。要在用例自己的接口假数据之后调用。 */
export async function mockStoryCard(page: Page) {
  const asked: Record<string, unknown>[] = [];
  const started: Record<string, unknown>[] = [];
  await page.route("**/api/screenplays/story-cards**", (route) => {
    if (route.request().method() === "POST")
      asked.push(route.request().postDataJSON());
    return route.fulfill({
      json: {
        status: "completed",
        result: { kind: "card", cards: [storyCard] },
      },
    });
  });
  await page.route("**/api/ai-models/configs", (route) =>
    route.fulfill({
      json: {
        configs: [
          {
            id: "llm-1",
            providerId: "provider-1",
            selectedModel: "model-1",
            isDefault: true,
            provider: {
              id: "provider-1",
              name: "测试模型",
              slug: "test",
              category: "LLM",
              models: [{ id: "model-1", name: "测试模型" }],
            },
            isEnabled: true,
            testStatus: "SUCCESS",
          },
        ],
      },
    })
  );
  await page.route("**/api/screenplays/*/start", (route) => {
    started.push(route.request().postDataJSON());
    return route.fulfill({ json: {} });
  });
  return { asked, started };
}

/** 从“说故事”走到“开始写剧本”。 */
export async function startFromStory(page: Page) {
  await page.getByRole("button", { name: "让导演写故事卡" }).click();
  await page
    .getByRole("button", { name: `就写《${storyCard.title}》` })
    .click();
  await page.getByRole("button", { name: "开始写剧本" }).click();
}

/** 打开“更多要求”和里面的一组。 */
export async function openMore(page: Page, ...sections: string[]) {
  await page.locator("summary", { hasText: "更多要求" }).first().click();
  for (const name of sections)
    await page.locator("summary").getByText(name, { exact: true }).click();
}
