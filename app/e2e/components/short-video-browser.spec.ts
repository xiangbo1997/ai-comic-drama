import { expect, test, type Page } from "@playwright/test";
async function setup(page: Page, enabled = true, verification = false) {
  const writes: Record<string, unknown>[] = [];
  let s: Record<string, unknown> | null = null;
  await page.route("**/api/short-videos/**", async (route) => {
    const request = route.request();
    const p = new URL(request.url()).pathname.split("/api/short-videos/")[1];
    if (p.startsWith("videos"))
      return route.fulfill({
        json: {
          items: [{ id: "v1", title: "原创小剧场", currentArtifactId: "a1" }],
        },
      });
    if (p.endsWith("/frame"))
      return route.fulfill({
        contentType: "image/png",
        body: Buffer.from(
          "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAusB9Wl6ZWQAAAAASUVORK5CYII=",
          "base64"
        ),
      });
    if (request.method() !== "GET") {
      const body = request.postDataJSON();
      writes.push(body);
      if (p === "browser-sessions")
        s = {
          id: "session1",
          status: verification ? "CHALLENGE" : "SCAN_REQUIRED",
          version: 1,
          account: { id: "account1", displayName: "我的抖音" },
          jobs: [],
          frameAvailable: true,
          frameUpdatedAt: "2026-11-24T12:00:00Z",
          validatedAt: null,
          revokedAt: null,
          automationAllowedAt: null,
          autoPublishingAvailable: true,
          verification: verification
            ? {
                smsSelectable: true,
                canRequestCode: false,
                canSubmitCode: false,
              }
            : null,
        };
      if (s && p.endsWith("/verification")) {
        if (body.action === "start_sms")
          s.verification = {
            smsSelectable: false,
            canRequestCode: true,
            canSubmitCode: true,
          };
        if (body.action === "submit_sms") {
          s.status = "CONNECTED";
          s.frameAvailable = false;
          s.verification = null;
        }
      }
      if (s && p.endsWith("/actions")) {
        s.version = Number(s.version) + 1;
        if (body.action === "check") {
          s.status = "CONNECTED";
          s.frameAvailable = false;
        }
        if (body.action === "enable_auto")
          s.automationAllowedAt = "2026-11-24T12:00:00Z";
        if (body.action === "disable_auto") s.automationAllowedAt = null;
        if (body.action === "revoke") {
          s.status = "REVOKED";
          s.revokedAt = "2026-11-24T12:00:00Z";
          s.automationAllowedAt = null;
        }
      }
      if (s && p.endsWith("/probe")) {
        s.validatedAt = "2026-11-24T12:00:00Z";
        s.version = Number(s.version) + 1;
      }
      return route.fulfill({ json: s });
    }
    return route.fulfill({ json: { enabled, items: s ? [s] : [] } });
  });
  return writes;
}
test("扫码、本人草稿同意和自动发布同意分别生效，撤销清理状态", async ({
  page,
}) => {
  const writes = await setup(page);
  await page.goto("/short-video-browser.html");
  const start = page.getByRole("button", { name: "生成绑定二维码" });
  await expect(start).toBeDisabled();
  await page
    .getByLabel("我同意扫码连接自己的抖音号，并在服务器加密保存登录状态")
    .check();
  await start.click();
  await expect(page.getByAltText("抖音本人扫码绑定二维码")).toBeVisible();
  await expect(
    page.getByRole("button", { name: "上传并保存草稿验证" })
  ).toBeDisabled();
  await page.getByRole("button", { name: "检查登录" }).click();
  await expect(page.getByAltText("抖音本人扫码绑定二维码")).toHaveCount(0);
  await page
    .getByLabel("我同意上传所选视频并保存草稿，此步骤不公开发布")
    .check();
  await page.getByRole("button", { name: "上传并保存草稿验证" }).click();
  await expect(
    page.getByRole("button", { name: "启用账号自动发布" })
  ).toBeDisabled();
  await page
    .getByLabel(
      "草稿验证后，我同意按已审核计划通过浏览器公开发布，并在失效时重新扫码"
    )
    .check();
  await page.getByRole("button", { name: "启用账号自动发布" }).click();
  await expect(
    page.getByRole("button", { name: "暂停账号自动发布" })
  ).toBeVisible();
  await page.getByRole("button", { name: "撤销绑定" }).click();
  await expect(page.getByRole("button", { name: "重新连接" })).toBeVisible();
  expect(writes[0]).toMatchObject({ consent: true });
  expect(writes[2]).toMatchObject({ artifactId: "a1", consentSaveDraft: true });
  expect(writes[3]).toMatchObject({
    acceptBrowserPublishing: true,
    action: "enable_auto",
  });
  expect(JSON.stringify(writes)).not.toMatch(/cookie|password|storageState/);
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= window.innerWidth
    )
  ).toBe(true);
});
test("管理员未启用时不生成扫码会话", async ({ page }) => {
  const writes = await setup(page, false);
  await page.goto("/short-video-browser.html");
  await expect(
    page.getByText("个人号浏览器接入尚未启用，请管理员完成部署。")
  ).toBeVisible();
  await page
    .getByLabel("我同意扫码连接自己的抖音号，并在服务器加密保存登录状态")
    .check();
  await expect(
    page.getByRole("button", { name: "生成绑定二维码" })
  ).toBeDisabled();
  expect(writes).toHaveLength(0);
});
test("2046展示验证窗口，由本人选择短信和输入验证码，页面加载不自动发送", async ({
  page,
}) => {
  const writes = await setup(page, true, true);
  await page.goto("/short-video-browser.html");
  await page
    .getByLabel("我同意扫码连接自己的抖音号，并在服务器加密保存登录状态")
    .check();
  await page.getByRole("button", { name: "生成绑定二维码" }).click();
  await expect(page.getByAltText("抖音身份验证窗口")).toBeVisible();
  expect(writes).toHaveLength(1);
  await page
    .getByRole("button", { name: "接收短信验证码", exact: true })
    .click();
  await expect(page.getByLabel("抖音短信验证码")).toBeVisible();
  expect(writes[1]).toMatchObject({ action: "start_sms" });
  await expect(
    page.getByRole("button", { name: "提交短信验证" })
  ).toBeDisabled();
  await page.getByLabel("抖音短信验证码").fill("12345");
  await expect(page.getByLabel("抖音短信验证码")).toHaveAttribute(
    "type",
    "password"
  );
  await page.getByRole("button", { name: "提交短信验证" }).click();
  expect(writes[2]).toMatchObject({ action: "submit_sms", code: "12345" });
  await expect(page.getByAltText("抖音身份验证窗口")).toHaveCount(0);
  await expect(
    page.getByRole("heading", { name: "我的抖音 · 已连接" })
  ).toBeVisible();
});
