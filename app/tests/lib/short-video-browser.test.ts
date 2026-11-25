import { describe, expect, it } from "vitest";
import {
  BrowserStartZ,
  BrowserActionZ,
  BrowserProbeZ,
  parseIdentity,
  parseIdentityResponse,
  parseSubmission,
  safeCreatorUrl,
  mayPublish,
  BROWSER_DRIVER_VERSION,
  BrowserVerificationZ,
} from "@/lib/short-video/browser";
describe("个人号浏览器发布边界", () => {
  it("身份验证只接受本人选择短信和短数字验证码，不接受密码、地址或远程点击", () => {
    const base = {
      requestId: "af49935e-d29c-4ca9-b180-bcc402b0d0fd",
      expectedVersion: 1,
    };
    expect(
      BrowserVerificationZ.safeParse({ ...base, action: "start_sms" }).success
    ).toBe(true);
    expect(
      BrowserVerificationZ.safeParse({ ...base, action: "request_sms" }).success
    ).toBe(true);
    expect(
      BrowserVerificationZ.safeParse({
        ...base,
        action: "submit_sms",
        code: "12345",
      }).success
    ).toBe(true);
    for (const patch of [
      { action: "submit_sms" },
      { action: "submit_sms", code: "abc123" },
      { action: "start_sms", code: "12345" },
      { action: "password", code: "secret" },
      { action: "start_sms", url: "https://example.test" },
      { action: "click", x: 10, y: 10 },
    ])
      expect(
        BrowserVerificationZ.safeParse({ ...base, ...patch }).success
      ).toBe(false);
  });
  it("只接受本人同意的绑定与明确的草稿验证，不接受凭据/地址注入", () => {
    const requestId = "af49935e-d29c-4ca9-b180-bcc402b0d0fd";
    expect(
      BrowserStartZ.safeParse({
        requestId,
        displayName: "我的抖音",
        consent: true,
      }).success
    ).toBe(true);
    for (const patch of [
      { consent: false },
      { cookie: "secret" },
      { url: "http://localhost" },
    ])
      expect(
        BrowserStartZ.safeParse({
          requestId,
          displayName: "我",
          consent: true,
          ...patch,
        }).success
      ).toBe(false);
    expect(
      BrowserProbeZ.safeParse({
        requestId,
        expectedVersion: 1,
        artifactId: "mine",
        consentSaveDraft: false,
      }).success
    ).toBe(false);
    expect(
      BrowserActionZ.safeParse({
        requestId,
        expectedVersion: 1,
        action: "enable_auto",
        acceptBrowserPublishing: false,
      }).success
    ).toBe(false);
  });
  it("仅允许创作者域导航，拒绝相似域、明文HTTP和URL凭据", () => {
    expect(
      safeCreatorUrl("https://creator.douyin.com/creator-micro/home")
    ).toBe(true);
    for (const url of [
      "http://creator.douyin.com",
      "https://creator.douyin.com.evil.test",
      "https://x@creator.douyin.com",
      "file:///etc/passwd",
      "http://127.0.0.1",
      "https://example.test",
    ])
      expect(safeCreatorUrl(url)).toBe(false);
  });
  it("登录必须有明确用户ID，昵称不作为账号身份凭证", () => {
    expect(
      parseIdentity({ data: { user: { uid: "123456", nickname: "猫咪" } } })
    ).toEqual({ id: "123456", name: "猫咪" });
    expect(parseIdentity({ data: { nickname: "猫咪" } })).toBeNull();
    expect(
      parseIdentity({ data: { uid: "../escape", nickname: "猫咪" } })
    ).toBeNull();
  });
  it("识别当前创作者身份结构，保留JSON中长整数ID且拒绝失败回执", () => {
    expect(
      parseIdentityResponse(
        '{"status_code":0,"uid":7291234567890123456,"user_profile":{"nick_name":"测试创作者"}}'
      )
    ).toEqual({ id: "7291234567890123456", name: "测试创作者" });
    expect(
      parseIdentityResponse(
        '{"status_code":0,"data":{"user":{"user_id":7291234567890123457,"nickname":"测试"}}}'
      )
    ).toEqual({ id: "7291234567890123457", name: "测试" });
    expect(parseIdentityResponse("not-json")).toBeNull();
    expect(parseIdentityResponse(" ".repeat(1048577))).toBeNull();
    expect(
      parseIdentity({ uid: 7291234567890123456, nickname: "失真" })
    ).toBeNull();
    expect(
      parseIdentityResponse(
        '{"status_code":8,"uid":"123456","nickname":"旧账号"}'
      )
    ).toBeNull();
    expect(
      parseIdentityResponse(
        '{"data":{"error_code":1,"uid":"123456","nickname":"旧账号"}}'
      )
    ).toBeNull();
  });
  it("创建响应仅表明受理，不能冒充公开成功", () => {
    expect(
      parseSubmission({
        status_code: 0,
        data: { aweme: { aweme_id: "1234567" } },
      })
    ).toEqual({ status: "accepted", postId: "1234567" });
    expect(parseSubmission({ status_code: 7, status_msg: "rejected" })).toEqual(
      { status: "rejected" }
    );
    expect(parseSubmission({ status_code: 0 })).toEqual({ status: "unknown" });
  });
  it("仅已连接且当前驱动通过草稿验证、用户已启用的会话可自动提交", () => {
    const session = {
      status: "CONNECTED",
      verifiedDriverVersion: BROWSER_DRIVER_VERSION,
      validatedAt: new Date(),
      automationAllowedAt: new Date(),
      revokedAt: null,
    };
    expect(mayPublish(session)).toBe(true);
    for (const patch of [
      { status: "CHALLENGE" },
      { verifiedDriverVersion: "old" },
      { validatedAt: null },
      { automationAllowedAt: null },
      { revokedAt: new Date() },
    ])
      expect(mayPublish({ ...session, ...patch })).toBe(false);
  });
});
