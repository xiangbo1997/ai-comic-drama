import { expect, test } from "@playwright/test";

const settings = "/tts-models.html?provider=settings";
const baseUrl = "https://search.example/v1";
const saved = {
  baseUrl,
  model: "research",
  reasoningEffort: "auto",
  isEnabled: true,
  apiKeyMasked: "test****only",
  updatedAt: "2026-12-30T02:15:00.000Z",
  testStatus: null,
  lastTestedAt: null,
  testMessage: null,
};

test.beforeEach(async ({ page }) => {
  await page.route("**/api/ai-models/providers", (route) =>
    route.fulfill({ json: { categories: { LLM: [] } } })
  );
  await page.route("**/api/ai-models/configs", (route) =>
    route.fulfill({ json: { configs: [] } })
  );
  await page.route("**/api/ai-models/preferences", (route) =>
    route.fulfill({ json: { preference: null } })
  );
});

for (const width of [375, 1440]) {
  test(`${width}px 搜索模型单独保存、切换、测试、停用和删除`, async ({
    page,
  }) => {
    await page.setViewportSize({ width, height: 780 });
    let config:
      | (Omit<typeof saved, "testMessage" | "testStatus"> & {
          testStatus: string | null;
          testMessage: string | null;
        })
      | null = null;
    let tests = 0;
    let saves = 0;
    await page.route("**/api/ai-models/search/models", (route) => {
      expect(route.request().postDataJSON()).toEqual({
        baseUrl,
        apiKey: "fixture-only",
      });
      return route.fulfill({ json: { models: ["research", "mini"] } });
    });
    await page.route("**/api/ai-models/search", (route) => {
      const request = route.request();
      if (request.method() !== "GET") {
        const data = request.postDataJSON();
        expect(data.updatedAt).toBe(config?.updatedAt ?? null);
        if (request.method() === "PUT") {
          expect(data.apiKey).toBe(saves === 0 ? "fixture-only" : undefined);
          const { apiKey: _key, ...fields } = data;
          config = {
            ...saved,
            ...fields,
            updatedAt: new Date(
              Date.parse(saved.updatedAt) + ++saves
            ).toISOString(),
          };
        } else if (request.method() === "POST") {
          expect(Object.keys(data)).toEqual(["updatedAt"]);
          tests++;
          config = {
            ...config!,
            testStatus: tests === 1 ? "FAILED" : "SUCCESS",
            testMessage: tests === 1 ? "搜索暂时限流" : "已返回 2 个来源引用",
          };
        } else if (request.method() === "DELETE") {
          config = null;
        }
      }
      return route.fulfill({ json: { config } });
    });
    await page.goto(settings);
    await page.getByRole("button", { name: "联网搜索", exact: true }).click();
    await expect(page.getByRole("heading", { name: "联网搜索" })).toBeVisible();
    await expect(page.getByText("自己的服务或中转站")).toHaveCount(0);
    const gateway = page.getByLabel("接口地址", { exact: true });
    const key = page.getByLabel("密钥（API Key）");
    const model = page.getByLabel("搜索模型", { exact: true });
    const save = page.getByRole("button", { name: "保存搜索配置" });
    const check = page.getByRole("button", { name: "测试联网搜索" });
    await gateway.fill(baseUrl);
    await key.fill("fixture-only");
    await page.getByRole("button", { name: "获取模型" }).click();
    await page.getByLabel("选择搜索模型").selectOption("mini");
    await page.getByLabel("思考程度").selectOption("low");
    await expect(check).toBeDisabled();
    await save.click();
    await expect(key).toHaveValue("");
    await expect(key).toHaveAttribute("placeholder", saved.apiKeyMasked);
    await check.click();
    await expect(page.getByText("搜索暂时限流")).toBeVisible();
    await expect(model).toHaveValue("mini");
    await model.fill("research");
    await expect(check).toBeDisabled();
    await save.click();
    await check.click();
    await expect(page.getByText("已返回 2 个来源引用")).toBeVisible();
    await page.reload();
    await expect(model).toHaveValue("research");
    await expect(page.getByLabel("思考程度")).toHaveValue("low");
    await expect(page.getByText("已返回 2 个来源引用")).toBeVisible();
    await gateway.fill("https://other.example/v1");
    await expect(page.getByText(/请重新输入密钥/)).toBeVisible();
    await expect(save).toBeDisabled();
    await expect(page.getByRole("button", { name: "获取模型" })).toBeDisabled();
    await gateway.fill(baseUrl);
    await page.getByLabel("启用联网搜索").uncheck();
    await save.click();
    await expect(page.getByText("已停用", { exact: true })).toBeVisible();
    await expect(check).toBeDisabled();
    await page.getByRole("button", { name: "删除搜索配置" }).click();
    await page
      .getByRole("alertdialog")
      .getByRole("button", { name: "确定" })
      .click();
    await expect(gateway).toHaveValue("");
    expect(saves).toBe(3);
    expect(tests).toBe(2);
  });

  test(`${width}px 刷新后继续等待测试，失败后可修改设置`, async ({ page }) => {
    await page.setViewportSize({ width, height: 780 });
    let pending = true;
    await page.route("**/api/ai-models/search", (route) => {
      expect(route.request().method()).toBe("GET");
      return route.fulfill({
        json: {
          config: {
            ...saved,
            testStatus: pending ? "PENDING" : "FAILED",
            testMessage: pending ? null : "模型没有返回来源引用",
          },
        },
      });
    });
    await page.goto(settings + "#search");
    await expect(
      page.getByRole("button", { name: "正在测试搜索" })
    ).toBeDisabled();
    await expect(page.getByLabel("搜索模型", { exact: true })).toBeDisabled();
    pending = false;
    await expect(page.getByText("模型没有返回来源引用")).toBeVisible({
      timeout: 8000,
    });
    await expect(page.getByLabel("搜索模型", { exact: true })).toBeEnabled();
    await expect(
      page.getByRole("button", { name: "测试联网搜索" })
    ).toBeEnabled();
  });
}

test("对话与推理模型弹窗不再配置或测试联网搜索", async ({ page }) => {
  await page.route("**/api/ai-models/configs/tts-config", (route) =>
    route.fulfill({ json: { extraConfig: {} } })
  );
  await page.route("**/api/ai-models/configs/tts-config/test", (route) => {
    expect(route.request().postDataJSON()).toMatchObject({
      modelId: "search-model",
      extraConfig: {},
    });
    expect(route.request().postDataJSON().apiKey).toBeUndefined();
    return route.fulfill({
      json: { success: true, message: "文字模型已连接" },
    });
  });
  await page.goto("/tts-models.html?provider=search");
  await expect(page.getByText("对话与推理模型")).toBeVisible();
  await expect(
    page.getByRole("combobox", { name: /联网搜索能力/ })
  ).toHaveCount(0);
  await page.getByRole("button", { name: "测试连接", exact: true }).click();
  await expect(page.getByText(/文字模型已连接/)).toBeVisible();
});
