import { expect, test } from "@playwright/test";
for (const width of [390, 1440]) {
  test(`即梦配置无密钥保存、授权检查等待与受阻恢复 ${width}`, async ({
    page,
  }) => {
    await page.setViewportSize({ width, height: 1000 });
    let finishTest: () => void = () => {};
    let finishSave: () => void = () => {};
    const testReady = new Promise<void>((resolve) => {
      finishTest = resolve;
    });
    const saveReady = new Promise<void>((resolve) => {
      finishSave = resolve;
    });
    await page.route("**/api/ai-models/test", async (route) => {
      expect(route.request().postDataJSON()).toMatchObject({
        apiProtocol: "jimeng-cli",
        authType: "OAUTH",
        modelId: "Seedance_2.5_flash",
      });
      expect(route.request().postDataJSON()).not.toHaveProperty("apiKey");
      await testReady;
      await route.fulfill({
        status: 403,
        json: { error: "请先由管理员绑定即梦服务器授权账号。" },
      });
    });
    await page.route("**/api/ai-models/configs", async (route) => {
      expect(route.request().postDataJSON()).toMatchObject({
        apiProtocol: "jimeng-cli",
        authType: "OAUTH",
        selectedModel: "Seedance_2.5_flash",
        customBaseUrl: null,
      });
      expect(route.request().postDataJSON()).not.toHaveProperty("apiKey");
      await saveReady;
      await route.fulfill({ json: { success: true, id: "config" } });
    });
    await page.goto("/jimeng-config.html");
    await expect(
      page.getByText("使用服务器已授权的即梦账号，无需填写 API Key。")
    ).toBeVisible();
    await expect(
      page.locator('input[type="password"], input[type="url"]')
    ).toHaveCount(0);
    await expect(
      page.getByRole("combobox", { name: "选择即梦视频模型" }).locator("option")
    ).toHaveCount(2);
    await page
      .getByRole("combobox", { name: "选择即梦视频模型" })
      .selectOption("Seedance_2.5_flash");
    await page.getByRole("button", { name: "检查即梦授权和模型" }).click();
    await expect(
      page.getByRole("button", { name: "正在检查即梦授权…" })
    ).toBeDisabled();
    await expect(
      page.getByRole("button", { name: "保存配置", exact: true })
    ).toBeDisabled();
    finishTest();
    await expect(
      page.getByText("请先由管理员绑定即梦服务器授权账号。", { exact: true })
    ).toBeVisible();
    await expect(
      page.getByRole("combobox", { name: "选择即梦视频模型" })
    ).toHaveValue("Seedance_2.5_flash");
    await page.getByRole("button", { name: "保存配置", exact: true }).click();
    await expect(
      page.getByRole("button", { name: "正在保存配置…" })
    ).toBeDisabled();
    finishSave();
    await expect(page.getByText("配置已保存", { exact: true })).toBeVisible();
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth)
    ).toBeLessThanOrEqual(width);
    await page.screenshot({
      path: `/tmp/jimeng-config-${width}.png`,
      fullPage: true,
    });
  });
}

for (const width of [390, 1440]) {
  test(`新建即梦提供商无需API地址并进入OAuth配置 ${width}`, async ({
    page,
  }) => {
    await page.setViewportSize({ width, height: 1000 });
    let finish: () => void = () => {};
    const ready = new Promise<void>((resolve) => {
      finish = resolve;
    });
    await page.route("**/api/ai-models/providers", async (route) => {
      const body = route.request().postDataJSON();
      expect(body).toMatchObject({
        name: "我的即梦",
        category: "VIDEO",
        apiProtocol: "jimeng-cli",
        baseUrl: null,
      });
      expect(body.models.map((model: { id: string }) => model.id)).toEqual([
        "seedance2.0_fast_vision",
        "Seedance_2.5_flash",
      ]);
      await ready;
      await route.fulfill({ json: { id: "jimeng-provider", success: true } });
    });
    await page.goto("/jimeng-config.html?new=1");
    await page.getByPlaceholder("如：我的中转站").fill("我的即梦");
    await page.getByRole("combobox").selectOption("jimeng-cli");
    await expect(page.locator('input[type="url"]')).toHaveCount(0);
    await expect(page.getByText(/视频画板的参考图模式/)).toBeVisible();
    await page.getByRole("button", { name: "创建提供商", exact: true }).click();
    await expect(
      page.getByRole("button", { name: "正在创建提供商…" })
    ).toBeDisabled();
    finish();
    await expect(
      page.getByRole("button", { name: "检查即梦授权和模型" })
    ).toBeVisible();
    await expect(page.getByText(/视频画板的参考图模式/)).toBeVisible();
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth)
    ).toBeLessThanOrEqual(width);
    await page.screenshot({
      path: `/tmp/jimeng-provider-created-${width}.png`,
      fullPage: true,
    });
  });
}
