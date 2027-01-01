/**
 * 冒烟 E2E：覆盖「落地页 → 登录/注册 → 独立工作区」关键路径。
 *
 * 原则：
 * - 每条用例自包含（自己注册专属账号），无跨用例状态依赖
 * - 断言用户可见文案/角色，不绑内部实现细节
 * - 只验证"路径可达 + 关键引导存在"，不触发真实 AI 生成（无 Key 也能跑）
 */

import { test, expect, type Page } from "@playwright/test";

/** 注册一个一次性账号并等待自动登录跳转完成 */
async function registerFreshUser(page: Page): Promise<string> {
  const email = `e2e-${Date.now()}-${Math.floor(Math.random() * 1e6)}@test.local`;
  await page.getByRole("button", { name: "注册", exact: true }).first().click();
  await page.getByPlaceholder("example@studio.com").fill(email);
  await page.getByPlaceholder("设置密码（至少6位）").fill("e2e-password-123");
  // 页面上有两个"注册"按钮（Tab 切换 + 表单提交），用 type=submit 精确定位
  await page.locator('form button[type="submit"]').click();
  return email;
}

/** 页面脚本就绪前填的字会被清掉，所以填到提交按钮可用为止。 */
async function fillWhenReady(
  page: Page,
  label: string,
  value: string,
  submit: string
) {
  await expect(async () => {
    await page.getByLabel(label).fill("");
    await page.getByLabel(label).fill(value);
    await expect(page.getByRole("button", { name: submit })).toBeEnabled({
      timeout: 1_000,
    });
  }).toPass({ timeout: 30_000 });
}

test("首页说一句故事就能开始，注册后内容还在", async ({ page }) => {
  // 首次访问时登录校验码可能被同时进行的请求换掉，注册后仍要能自动登录。
  await page.route(
    "**/api/auth/csrf",
    (route) => route.fulfill({ json: { csrfToken: "stale" } }),
    { times: 1 }
  );
  await page.goto("/");
  await expect(
    page.getByRole("heading", { name: "说一个故事， 做成一集漫剧" })
  ).toBeVisible();
  await expect(
    page
      .getByRole("navigation", { name: "一集漫剧分五步完成" })
      .getByRole("link")
  ).toHaveCount(5);
  await fillWhenReady(page, "故事想法", "女儿回老家卖房", "开始创作");
  // 作者写过的内容不会被题材样例覆盖。
  await page.getByRole("button", { name: /^古装/ }).click();
  await expect(page.getByLabel("故事想法")).toHaveValue("女儿回老家卖房");
  await page.getByRole("button", { name: "开始创作" }).click();
  await expect(page).toHaveURL(/\/login\?mode=register/);
  await page
    .getByPlaceholder("example@studio.com")
    .fill(`e2e-${Date.now()}@test.local`);
  await page.getByPlaceholder("设置密码（至少6位）").fill("e2e-password-123");
  await page.locator('form button[type="submit"]').click();
  await expect(
    page.getByRole("button", { name: "先接入文字模型" })
  ).toBeEnabled({ timeout: 30_000 });
  await expect(page.getByLabel("故事想法")).toHaveValue("女儿回老家卖房");
  await expect(page.getByRole("region", { name: "最近的作品" })).toHaveCount(0);
  // 合在一条里，避免多注册一次触发每分钟的登录限流。
  await page.goto("/screenplays");
  await expect(page.getByRole("heading", { name: "剧本撰写" })).toBeVisible();
  await expect(page.getByLabel("导入剧本文件")).toBeAttached();
});

test("登录页渲染：双 Tab、表单字段与条款链接可达", async ({ page }) => {
  await page.goto("/login");
  await expect(
    page.getByRole("button", { name: "登录", exact: true }).first()
  ).toBeVisible();
  await expect(
    page.getByRole("button", { name: "注册", exact: true }).first()
  ).toBeVisible();
  await expect(page.getByPlaceholder("example@studio.com")).toBeVisible();

  // 条款/隐私是真实页面而非死链（ux 整改验证）
  await page.getByRole("link", { name: "服务条款" }).click();
  await expect(page).toHaveURL(/\/terms/);
  await expect(page.getByRole("heading", { name: "服务条款" })).toBeVisible();
});

test("未登录访问受保护页被踢到登录页并携带 callbackUrl", async ({ page }) => {
  await page.goto("/projects");
  await expect(page).toHaveURL(/\/login\?callbackUrl=/);
});

test("登录后直达创作页，首屏与浏览器网络状态一致", async ({ page }) => {
  await page.goto("/login");
  await registerFreshUser(page);
  await expect(page).not.toHaveURL(/\/login/, { timeout: 30_000 });
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  for (const width of [390, 1366]) {
    await page.setViewportSize({ width, height: 844 });
    const loaded = page.waitForResponse(
      (r) =>
        r.url().includes("/api/creation-agent/conversation") &&
        r.request().method() === "GET"
    );
    await page.goto("/creation-agent");
    expect((await loaded).status()).toBe(200);
    await expect(page.getByLabel("输入制作指令")).toBeVisible();
    await expect(page.getByText("网络已断开", { exact: false })).toBeHidden();
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth)
    ).toBeLessThanOrEqual(width);
    expect(errors).toEqual([]);
  }
});

test("登录尊重 callbackUrl：深链登录后回到原页面", async ({ page }) => {
  // 未登录访问 /credits → 被踢到 /login?callbackUrl=/credits →
  // 注册（同样走 redirectTarget）→ 应落回 /credits 而非默认工作区
  await page.goto("/credits");
  await expect(page).toHaveURL(/\/login\?callbackUrl=%2Fcredits/);
  await registerFreshUser(page);

  await expect(page).toHaveURL(/\/credits/, { timeout: 30_000 });
  await expect(page.getByText("当前积分")).toBeVisible();
  // 积分明细区块存在（ux 整改验证）
  await expect(page.getByText("积分明细")).toBeVisible();
});

test("视频生成和剪辑各自创建作品", async ({ page }) => {
  await page.goto("/login");
  await registerFreshUser(page);
  await expect(page).not.toHaveURL(/\/login/, { timeout: 30_000 });

  await page.goto("/video-generation");
  await fillWhenReady(page, "视频画板名称", "分镜生成试片", "创建视频画板");
  await page.getByRole("button", { name: "创建视频画板" }).click();
  await expect(page).toHaveURL(/\/video-generation\//);

  await page.goto("/video-edit");
  await expect(page.getByText("分镜生成试片")).toHaveCount(0);
  await fillWhenReady(page, "剪辑时间线名称", "剪辑试片", "创建剪辑时间线");
  await page.getByRole("button", { name: "创建剪辑时间线" }).click();
  await expect(page).toHaveURL(/\/video-edit\//);
});
