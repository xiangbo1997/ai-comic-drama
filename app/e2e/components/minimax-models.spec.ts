import { expect, test } from "@playwright/test";
for (const width of [390, 1366]) {
  test(`MiniMax模型保存等待与失败后保留输入 ${width}`, async ({ page }) => {
    await page.setViewportSize({ width, height: 900 });
    let finish: (() => void) | undefined;
    await page.route("**/api/ai-models/configs", async (route) => {
      await new Promise<void>((resolve) => {
        finish = resolve;
      });
      await route.fulfill({
        status: 500,
        json: { error: "暂时无法保存，请重试" },
      });
    });
    await page.goto("/minimax-models.html");
    await page.getByText(/^高级：/).click();
    await expect(page.getByRole("combobox")).toHaveValue("minimax2api");
    await page
      .getByPlaceholder("输入 API Key", { exact: true })
      .fill("fixture-minimax-key");
    await page.getByPlaceholder(/输入 视频分辨率/).fill("768P");
    const request = page.waitForRequest(
      (r) => r.url().endsWith("/api/ai-models/configs") && r.method() === "POST"
    );
    await page.getByRole("button", { name: /保存/ }).click();
    const sent = (await request).postDataJSON();
    expect(sent).toMatchObject({
      apiProtocol: "minimax2api",
      selectedModel: "minimax-h3-max",
      extraConfig: { resolution: "768P" },
    });
    await expect(
      page.getByRole("button", { name: /正在保存配置/ })
    ).toBeDisabled();
    finish!();
    await expect(page.getByText("暂时无法保存，请重试").last()).toBeVisible();
    await expect(
      page.getByPlaceholder("输入 API Key", { exact: true })
    ).toHaveValue("fixture-minimax-key");
    await expect(page.getByPlaceholder(/输入 视频分辨率/)).toHaveValue("768P");
    expect(
      await page.evaluate(
        () => document.documentElement.scrollWidth <= window.innerWidth
      )
    ).toBe(true);
  });
  test(`MiniMax目录连接等待显示实际范围 ${width}`, async ({ page }) => {
    await page.setViewportSize({ width, height: 900 });
    let finish: (() => void) | undefined;
    await page.route("**/api/ai-models/test", async (route) => {
      await new Promise<void>((resolve) => {
        finish = resolve;
      });
      await route.fulfill({
        json: {
          success: true,
          message:
            "鉴权及列表连接成功；未验证生成权限、余额或成片，未提交付费视频任务",
        },
      });
    });
    await page.goto("/minimax-models.html");
    await page
      .getByPlaceholder("输入 API Key", { exact: true })
      .fill("fixture-minimax-key");
    const requested = page.waitForRequest((r) =>
      r.url().endsWith("/api/ai-models/test")
    );
    await page.getByRole("button", { name: "测试连接", exact: true }).click();
    await requested;
    await expect(
      page.getByRole("button", { name: /正在测试连接/ })
    ).toBeDisabled();
    finish!();
    await expect(
      page.getByText(/未验证生成权限、余额或成片/).last()
    ).toBeVisible();
  });
}
