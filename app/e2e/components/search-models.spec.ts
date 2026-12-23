import { expect, test } from "@playwright/test";
for (const width of [375, 1440]) {
  test(`${width}px 单独选择搜索模型，保留主模型并回显已保存的设置`, async ({
    page,
  }) => {
    await page.setViewportSize({ width, height: 740 });
    let extraConfig = {
      webSearchTransport: "responses",
      webSearchModel: "",
      webSearchReasoningEffort: "high",
    };
    let tests = 0;
    await page.route("**/api/ai-models/configs/tts-config", (route) => {
      if (route.request().method() === "PUT") {
        const data = route.request().postDataJSON();
        expect(data.selectedModel).toBe("search-model");
        extraConfig = data.extraConfig;
        return route.fulfill({ json: { success: true } });
      }
      return route.fulfill({ json: { extraConfig } });
    });
    await page.route("**/api/ai-models/models", (route) =>
      route.fulfill({
        json: { source: "remote", models: [{ id: "mini", name: "轻量模型" }] },
      })
    );
    await page.route("**/api/ai-models/configs/tts-config/test", (route) => {
      expect(route.request().postDataJSON()).toMatchObject({
        modelId: "search-model",
        extraConfig: {
          webSearchModel: "mini",
          webSearchReasoningEffort: "low",
        },
      });
      tests++;
      return route.fulfill({
        json: {
          success: tests > 1,
          message: tests === 1 ? "搜索暂时限流" : "联网搜索实测通过",
        },
      });
    });
    await page.goto("/tts-models.html?provider=search");
    const selector = page.getByRole("button", { name: /^搜索模型，/ });
    await expect(selector).toContainText("跟随主模型");
    await page
      .getByRole("button", { name: "刷新", exact: true })
      .last()
      .click();
    await expect(page.getByText("已从 API 获取")).toBeVisible();
    await selector.click();
    await page.getByRole("button", { name: "轻量模型" }).click();
    const effort = page.getByRole("combobox", { name: "搜索推理强度" });
    await effort.selectOption("low");
    const check = page.getByRole("button", { name: "测试", exact: true });
    await check.click();
    await expect(page.getByText(/搜索暂时限流/)).toBeVisible();
    await expect(selector).toContainText("轻量模型");
    await check.click();
    await expect(page.getByText(/联网搜索实测通过/)).toBeVisible();
    await page.getByRole("button", { name: "保存配置", exact: true }).click();
    await expect.poll(() => extraConfig.webSearchModel).toBe("mini");
    await page.reload();
    await expect(selector).toContainText("mini");
    await expect(effort).toHaveValue("low");
    await selector.click();
    await page.getByRole("button", { name: "跟随主模型", exact: true }).click();
    await expect(selector).toContainText("跟随主模型");
    expect(tests).toBe(2);
  });
}

test("shared LLM settings save and test search capability using the same saved credentials", async ({
  page,
}) => {
  let tested = false;
  let saved = false;
  await page.route("**/api/ai-models/configs/tts-config", (route) => {
    if (route.request().method() === "PUT") {
      saved = true;
      expect(
        route.request().postDataJSON().extraConfig.webSearchTransport
      ).toBe("responses");
      return route.fulfill({ json: { success: true } });
    }
    return route.fulfill({ json: { extraConfig: {} } });
  });
  await page.route("**/api/ai-models/configs/tts-config/test", (route) => {
    tested = true;
    expect(route.request().postDataJSON()).toMatchObject({
      modelId: "search-model",
      extraConfig: { webSearchTransport: "responses" },
    });
    expect(route.request().postDataJSON().apiKey).toBeUndefined();
    return route.fulfill({
      json: {
        success: true,
        message: "联网搜索实测通过：2次搜索工具调用，1个来源引用。",
      },
    });
  });
  await page.goto("/tts-models.html?provider=search");
  await page
    .getByRole("combobox", { name: /联网搜索能力/ })
    .selectOption("responses");
  await expect(
    page.getByText("https://search.example/v1/responses", { exact: true })
  ).toBeVisible();
  await page.getByRole("button", { name: "测试", exact: true }).click();
  await expect(page.getByText(/联网搜索实测通过/)).toBeVisible();
  await page.getByRole("button", { name: "保存配置", exact: true }).click();
  await expect.poll(() => saved).toBe(true);
  expect(tested).toBe(true);
});
