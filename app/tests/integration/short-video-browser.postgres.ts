import {
  afterAll,
  afterEach,
  beforeAll,
  describe,
  expect,
  it,
  vi,
} from "vitest";
import { randomUUID, createHash } from "node:crypto";
import { mkdir, rm, writeFile, stat } from "node:fs/promises";
import { prisma } from "@/lib/prisma";
import { decrypt } from "@/lib/encryption";
import {
  startBrowserSession,
  controlBrowserSession,
  probeBrowserUpload,
  readBrowserSession,
  readBrowserFrame,
  listBrowserSessions,
} from "@/services/short-video/browser/sessions";
import {
  sweepBrowserJobs,
  closeBrowserDrivers,
} from "@/services/short-video/browser/worker";
import { douyinBrowserConnector } from "@/services/short-video/browser/connector";
import { browserCapability } from "@/lib/short-video/browser";
import { disconnectAccount } from "@/services/short-video/accounts";
import {
  createPublication,
  controlPublication,
  sweepPublications,
  readPublication,
} from "@/services/short-video/publications";
import type { CreatorDriver } from "@/services/short-video/browser/driver";
import { requestBrowserVerification } from "@/services/short-video/browser/verification";
const auth = vi.hoisted(() => ({ value: vi.fn() }));
vi.mock("@/lib/auth", () => ({ auth: auth.value }));
vi.mock("@/lib/rate-limit", () => ({
  rateLimiters: { default: async () => ({ success: true }) },
  rateLimitHeaders: () => ({}),
}));
vi.hoisted(() => {
  process.env.LOG_LEVEL = "error";
  process.env.LOCAL_STORAGE_DIR = `/tmp/comic-browser-pg-${process.pid}`;
  process.env.SHORT_VIDEO_BROWSER_FRAME_DIR = `/tmp/comic-browser-pg-${process.pid}/frames`;
  delete process.env.R2_ACCESS_KEY_ID;
  delete process.env.R2_SECRET_ACCESS_KEY;
  delete process.env.R2_ENDPOINT;
});
import { GET, POST } from "@/app/api/short-videos/[...path]/route";
import { NextRequest } from "next/server";
const uid = `browser-${randomUUID()}`;
const other = `${uid}-other`;
let artifactId: string;
let videoId: string;
let factory: ReturnType<typeof vi.fn<() => Promise<CreatorDriver>>>;
let driver: CreatorDriver;
const data = Buffer.from("isolated-test-video");
beforeAll(async () => {
  process.env.ENCRYPTION_KEY = "0".repeat(64);
  process.env.SHORT_VIDEO_ENABLED = "true";
  process.env.SHORT_VIDEO_BROWSER_ENABLED = "true";
  process.env.SHORT_VIDEO_BROWSER_PUBLISH_ENABLED = "true";
  process.env.SHORT_VIDEO_AUTO_SUBMIT_ENABLED = "true";
  await mkdir(process.env.LOCAL_STORAGE_DIR!, { recursive: true });
  await writeFile(`${process.env.LOCAL_STORAGE_DIR}/video.mp4`, data);
  for (const id of [uid, other])
    await prisma.user.create({
      data: { id, email: `${id}@example.test`, role: "ADMIN" },
    });
  const v = await prisma.svVideo.create({
    data: { userId: uid, title: "测试原创", brief: "测试" },
  });
  videoId = v.id;
  const a = await prisma.svArtifact.create({
    data: {
      userId: uid,
      videoId,
      kind: "VIDEO",
      version: 1,
      storageBackend: "LOCAL",
      storageKey: "video.mp4",
      mimeType: "video/mp4",
      bytes: BigInt(data.length),
      sha256: createHash("sha256").update(data).digest("hex"),
      verifiedAt: new Date(),
    },
  });
  artifactId = a.id;
  await prisma.svVideo.update({
    where: { id: videoId },
    data: { currentArtifactId: artifactId },
  });
});
afterEach(async () => {
  await closeBrowserDrivers();
  await prisma.svPublication.updateMany({
    where: { userId: uid },
    data: { status: "CANCELLED" },
  });
  await prisma.svBrowserJob.updateMany({
    where: { userId: uid, status: { in: ["PENDING", "RUNNING", "SUBMITTED"] } },
    data: { status: "CANCELLED" },
  });
  const rows = await prisma.svBrowserSession.findMany({
    where: { userId: uid, revokedAt: null },
  });
  for (const s of rows)
    await controlBrowserSession(uid, s.id, {
      requestId: randomUUID(),
      expectedVersion: s.version,
      action: "revoke",
    });
});
afterAll(async () => {
  await prisma.svPublicationEvent.deleteMany({ where: { userId: uid } });
  await prisma.svPublication.deleteMany({ where: { userId: uid } });
  await prisma.svBrowserJob.deleteMany({ where: { userId: uid } });
  await prisma.svBrowserSession.deleteMany({ where: { userId: uid } });
  await prisma.svAccount.deleteMany({ where: { userId: uid } });
  await prisma.svRequestReceipt.deleteMany({
    where: { userId: { in: [uid, other] } },
  });
  await prisma.svVideo.updateMany({
    where: { userId: uid },
    data: { currentArtifactId: null },
  });
  await prisma.svArtifact.deleteMany({ where: { userId: uid } });
  await prisma.svVideo.deleteMany({ where: { userId: uid } });
  await prisma.user.deleteMany({ where: { id: { in: [uid, other] } } });
  await prisma.$disconnect();
  await rm(process.env.LOCAL_STORAGE_DIR!, { recursive: true, force: true });
});
function mockDriver(accountId = String(Date.now())) {
  driver = {
    login: vi.fn().mockResolvedValue(undefined),
    verify: vi.fn().mockResolvedValue(undefined),
    pollLogin: vi.fn().mockResolvedValue({
      identity: { id: accountId, name: "本人测试号" },
      frame: null,
      challenge: false,
    }),
    prepare: vi.fn().mockResolvedValue(undefined),
    saveDraft: vi.fn().mockResolvedValue(undefined),
    publish: vi.fn().mockImplementation(async (callback) => {
      await callback();
      return { status: "accepted", postId: "123456789" };
    }),
    lookup: vi.fn().mockResolvedValue({
      status: "published",
      postId: "123456789",
      url: "https://www.douyin.com/video/123456789",
      publishedAt: new Date(Date.now() - 10000).toISOString(),
    }),
    storage: vi.fn().mockResolvedValue({
      cookies: [
        {
          name: "secret-session",
          value: "private-cookie-value",
          domain: ".douyin.com",
          path: "/",
          expires: -1,
          httpOnly: true,
          secure: true,
          sameSite: "Lax",
        },
      ],
      origins: [],
    }),
    close: vi.fn().mockResolvedValue(undefined),
  };
  factory = vi.fn().mockResolvedValue(driver);
}
async function start() {
  return startBrowserSession(uid, {
    requestId: randomUUID(),
    displayName: "我的账号",
    consent: true,
  });
}
async function connect() {
  const s = await start();
  mockDriver();
  await sweepBrowserJobs(() => false, factory);
  return readBrowserSession(uid, s.id);
}
async function verified() {
  let s = await connect();
  await probeBrowserUpload(uid, s.id, {
    requestId: randomUUID(),
    expectedVersion: s.version,
    artifactId,
    consentSaveDraft: true,
  });
  await sweepBrowserJobs(() => false, factory);
  s = await readBrowserSession(uid, s.id);
  return controlBrowserSession(uid, s.id, {
    requestId: randomUUID(),
    expectedVersion: s.version,
    action: "enable_auto",
    acceptBrowserPublishing: true,
  });
}
async function publication(accountId: string) {
  let p = await createPublication(uid, {
    requestId: randomUUID(),
    videoId,
    accountId,
    artifactId,
    mode: "AUTO",
    payload: {
      title: "测试原创",
      text: "原创",
      hashtags: [],
      aiGenerated: true,
      commercial: false,
    },
  });
  p = await controlPublication(uid, p.id, {
    requestId: randomUUID(),
    expectedVersion: p.version,
    action: "approve",
    approvedHash: p.reviewHash,
  });
  p = await controlPublication(uid, p.id, {
    requestId: randomUUID(),
    expectedVersion: p.version,
    action: "schedule",
    approvedHash: p.reviewHash,
    scheduledAt: new Date(Date.now() + 120000).toISOString(),
  });
  await prisma.svPublication.update({
    where: { id: p.id },
    data: { scheduledAt: new Date(Date.now() - 1000) },
  });
  await sweepPublications(randomUUID());
  return readPublication(uid, p.id);
}
describe("个人号浏览器持久队列与权限", () => {
  it("2046验证保留当前浏览器，短信输入加密且显式提交只执行一次", async () => {
    const s = await start();
    mockDriver();
    vi.mocked(driver.pollLogin).mockResolvedValue({
      identity: null,
      frame: Buffer.from("private-verification-panel"),
      challenge: true,
      verification: {
        smsSelectable: true,
        canRequestCode: false,
        canSubmitCode: true,
      },
    });
    await sweepBrowserJobs(() => false, factory);
    const current = await readBrowserSession(uid, s.id);
    expect(current.status).toBe("CHALLENGE");
    expect(current.verification?.canSubmitCode).toBe(true);
    expect(driver.close).not.toHaveBeenCalled();
    await expect(
      requestBrowserVerification(other, s.id, {
        requestId: randomUUID(),
        expectedVersion: current.version,
        action: "start_sms",
      })
    ).rejects.toMatchObject({ code: "NOT_FOUND" });
    const input = {
      requestId: randomUUID(),
      expectedVersion: current.version,
      action: "submit_sms",
      code: "81937",
    };
    await requestBrowserVerification(uid, s.id, input);
    await requestBrowserVerification(uid, s.id, input);
    const pending = await prisma.svBrowserJob.findMany({
      where: { sessionId: s.id, kind: "VERIFY" },
    });
    expect(pending).toHaveLength(1);
    expect(JSON.stringify(pending)).not.toContain("81937");
    expect(
      JSON.stringify(
        await prisma.svRequestReceipt.findMany({ where: { userId: uid } })
      )
    ).not.toContain("81937");
    expect(JSON.stringify(await readBrowserSession(uid, s.id))).not.toMatch(
      /secret|ciphertext|81937/
    );
    await sweepBrowserJobs(() => false, factory);
    expect(driver.verify).toHaveBeenCalledExactlyOnceWith({
      action: "submit_sms",
      code: "81937",
    });
    await sweepBrowserJobs(() => false, factory);
    expect(driver.verify).toHaveBeenCalledTimes(1);
    expect(factory).toHaveBeenCalledTimes(1);
    const done = await prisma.svBrowserJob.findUniqueOrThrow({
      where: { id: pending[0].id },
    });
    expect(JSON.stringify(done.payload)).not.toMatch(/encrypted|81937/);
    vi.mocked(driver.pollLogin).mockResolvedValue({
      identity: { id: String(Date.now()), name: "测试本人" },
      frame: null,
      challenge: false,
    });
    await sweepBrowserJobs(() => false, factory);
    expect((await readBrowserSession(uid, s.id)).status).toBe("CONNECTED");
  });
  it("验证截图超时仍保留同一浏览器和短信操作；错误诊断不含异常消息", async () => {
    const s = await start();
    mockDriver();
    vi.mocked(driver.pollLogin).mockResolvedValue({
      identity: null,
      frame: null,
      challenge: true,
      frameIssue: "timeout",
      verification: {
        smsSelectable: true,
        canRequestCode: false,
        canSubmitCode: false,
      },
    });
    await sweepBrowserJobs(() => false, factory);
    const current = await readBrowserSession(uid, s.id);
    expect(current.status).toBe("CHALLENGE");
    expect(current.frameAvailable).toBe(false);
    expect(current.verification?.smsSelectable).toBe(true);
    expect(driver.close).not.toHaveBeenCalled();
    await requestBrowserVerification(uid, s.id, {
      requestId: randomUUID(),
      expectedVersion: current.version,
      action: "start_sms",
    });
    await sweepBrowserJobs(() => false, factory);
    expect(driver.verify).toHaveBeenCalledExactlyOnceWith({
      action: "start_sms",
    });
    expect(factory).toHaveBeenCalledTimes(1);
    const unsafeError = new Error(
      "secret-session private-cookie-value OTP12345"
    );
    unsafeError.name = "TimeoutError";
    vi.mocked(driver.pollLogin).mockRejectedValueOnce(unsafeError);
    await sweepBrowserJobs(() => false, factory);
    const job = await prisma.svBrowserJob.findFirstOrThrow({
      where: { sessionId: s.id, kind: "LOGIN" },
    });
    expect(job.result).toEqual({
      failure: { stage: "login_poll", kind: "timeout" },
    });
    expect(JSON.stringify(job.result) + job.errorSummary).not.toMatch(
      /private-cookie|OTP12345/
    );
  });
  it("短信请求限频、撤销清理临时验证码，结果未知时不自动重发", async () => {
    const s = await start();
    mockDriver();
    vi.mocked(driver.pollLogin).mockResolvedValue({
      identity: null,
      frame: null,
      challenge: true,
      verification: {
        smsSelectable: true,
        canRequestCode: true,
        canSubmitCode: true,
      },
    });
    await sweepBrowserJobs(() => false, factory);
    const input = { expectedVersion: s.version, action: "request_sms" };
    await requestBrowserVerification(uid, s.id, {
      requestId: randomUUID(),
      ...input,
    });
    await sweepBrowserJobs(() => false, factory);
    await expect(
      requestBrowserVerification(uid, s.id, {
        requestId: randomUUID(),
        ...input,
      })
    ).rejects.toMatchObject({ code: "BROWSER_SMS_RATE_LIMITED" });
    vi.mocked(driver.verify).mockRejectedValueOnce(
      new Error("do not log secret code")
    );
    await requestBrowserVerification(uid, s.id, {
      requestId: randomUUID(),
      expectedVersion: s.version,
      action: "start_sms",
    });
    await sweepBrowserJobs(() => false, factory);
    await sweepBrowserJobs(() => false, factory);
    expect(driver.verify).toHaveBeenCalledTimes(2);
    await expect(
      requestBrowserVerification(uid, s.id, {
        requestId: randomUUID(),
        ...input,
      })
    ).rejects.toMatchObject({ code: "BROWSER_VERIFICATION_BUSY" });
    const unknown = await prisma.svBrowserJob.findFirstOrThrow({
      where: { sessionId: s.id, kind: "VERIFY", status: "UNKNOWN" },
    });
    expect(unknown.errorSummary).not.toContain("secret code");
    await controlBrowserSession(uid, s.id, {
      requestId: randomUUID(),
      expectedVersion: s.version,
      action: "revoke",
    });
    expect(
      (
        await prisma.svBrowserJob.findUniqueOrThrow({
          where: { id: unknown.id },
        })
      ).status
    ).toBe("CANCELLED");
  });
  it("会话过期或撤销时清理尚未执行的验证码密文，不触发验证动作", async () => {
    for (const action of ["expire", "revoke"]) {
      const s = await start();
      mockDriver();
      vi.mocked(driver.pollLogin).mockResolvedValue({
        identity: null,
        frame: null,
        challenge: true,
        verification: {
          smsSelectable: false,
          canRequestCode: false,
          canSubmitCode: true,
        },
      });
      await sweepBrowserJobs(() => false, factory);
      await requestBrowserVerification(uid, s.id, {
        requestId: randomUUID(),
        expectedVersion: s.version,
        action: "submit_sms",
        code: "71926",
      });
      const pending = await prisma.svBrowserJob.findFirstOrThrow({
        where: { sessionId: s.id, kind: "VERIFY", status: "PENDING" },
      });
      expect(JSON.stringify(pending.payload)).toContain("encrypted");
      if (action === "expire")
        await prisma.svBrowserSession.update({
          where: { id: s.id },
          data: { loginExpiresAt: new Date(0) },
        });
      else
        await controlBrowserSession(uid, s.id, {
          requestId: randomUUID(),
          expectedVersion: s.version,
          action: "revoke",
        });
      await sweepBrowserJobs(() => false, factory);
      const cleared = await prisma.svBrowserJob.findUniqueOrThrow({
        where: { id: pending.id },
      });
      expect(cleared.status).toBe("CANCELLED");
      expect(JSON.stringify(cleared.payload)).not.toMatch(/encrypted|71926/);
      expect(driver.verify).not.toHaveBeenCalled();
    }
  });
  it("浏览器中断后不把旧验证码提交到新浏览器", async () => {
    const s = await start();
    mockDriver();
    vi.mocked(driver.pollLogin).mockResolvedValue({
      identity: null,
      frame: null,
      challenge: true,
      verification: {
        smsSelectable: false,
        canRequestCode: false,
        canSubmitCode: true,
      },
    });
    await sweepBrowserJobs(() => false, factory);
    await requestBrowserVerification(uid, s.id, {
      requestId: randomUUID(),
      expectedVersion: s.version,
      action: "submit_sms",
      code: "63815",
    });
    await closeBrowserDrivers();
    await prisma.svBrowserJob.updateMany({
      where: { sessionId: s.id, kind: "LOGIN" },
      data: { leaseUntil: new Date(0) },
    });
    await sweepBrowserJobs(() => false, factory);
    await sweepBrowserJobs(() => false, factory);
    const old = await prisma.svBrowserJob.findFirstOrThrow({
      where: { sessionId: s.id, kind: "VERIFY" },
    });
    expect(old.status).toBe("CANCELLED");
    expect(JSON.stringify(old.payload)).not.toMatch(/encrypted|63815/);
    expect(driver.verify).not.toHaveBeenCalled();
    expect(factory).toHaveBeenCalledTimes(2);
  });
  it("仅个人会话可读、写；创建幂等且DTO不泄露加密登录态", async () => {
    const input = { requestId: randomUUID(), displayName: "我", consent: true };
    const s = await startBrowserSession(uid, input);
    expect((await startBrowserSession(uid, input)).id).toBe(s.id);
    await expect(readBrowserSession(other, s.id)).rejects.toMatchObject({
      code: "NOT_FOUND",
    });
    await expect(
      controlBrowserSession(other, s.id, {
        requestId: randomUUID(),
        expectedVersion: 1,
        action: "revoke",
      })
    ).rejects.toMatchObject({ code: "NOT_FOUND" });
    expect(JSON.stringify(s)).not.toMatch(
      /leaseToken|credentialCiphertext|private-cookie/
    );
    expect(browserCapability.publish).toBe("EXPERIMENTAL");
    expect((await listBrowserSessions(other)).items).toEqual([]);
  });
  it("扫码截图私有、过期不可读；接收身份后清理图片并AES加密保存状态", async () => {
    const s = await start();
    mockDriver();
    vi.mocked(driver.pollLogin)
      .mockResolvedValueOnce({
        identity: null,
        frame: Buffer.from("png-frame"),
        challenge: false,
      })
      .mockResolvedValueOnce({
        identity: null,
        frame: null,
        challenge: false,
        confirming: true,
      });
    await sweepBrowserJobs(() => false, factory);
    expect((await readBrowserFrame(uid, s.id)).toString()).toBe("png-frame");
    await expect(readBrowserFrame(other, s.id)).rejects.toMatchObject({
      code: "NOT_FOUND",
    });
    expect(
      (await stat(`${process.env.SHORT_VIDEO_BROWSER_FRAME_DIR}/${s.id}.png`))
        .mode & 0o777
    ).toBe(0o600);
    await sweepBrowserJobs(() => false, factory);
    expect((await readBrowserSession(uid, s.id)).status).toBe("CONFIRM_IN_APP");
    await expect(readBrowserFrame(uid, s.id)).rejects.toMatchObject({
      code: "FRAME_UNAVAILABLE",
    });
    expect(
      (await prisma.svAccount.findUniqueOrThrow({ where: { id: s.accountId } }))
        .credentialCiphertext
    ).toBeNull();
    await sweepBrowserJobs(() => false, factory);
    const fresh = await readBrowserSession(uid, s.id);
    expect(fresh.status).toBe("CONNECTED");
    await expect(readBrowserFrame(uid, s.id)).rejects.toMatchObject({
      code: "FRAME_UNAVAILABLE",
    });
    const account = await prisma.svAccount.findUniqueOrThrow({
      where: { id: fresh.accountId },
    });
    expect(account.credentialCiphertext).not.toContain("private-cookie-value");
    expect(
      decrypt(account.credentialCiphertext!, account.credentialIv!)
    ).toContain("private-cookie-value");
    expect(JSON.stringify(fresh)).not.toContain("private-cookie-value");
  });
  it("扫码时检查登录复用当前浏览器，保留二维码、截止时间及回执并完成连接", async () => {
    const s = await start();
    mockDriver();
    vi.mocked(driver.pollLogin).mockResolvedValueOnce({
      identity: null,
      frame: Buffer.from("current-login-qr"),
      challenge: false,
    });
    await sweepBrowserJobs(() => false, factory);
    const before = await prisma.svBrowserSession.findUniqueOrThrow({
      where: { id: s.id },
    });
    const job = await prisma.svBrowserJob.findFirstOrThrow({
      where: { sessionId: s.id },
    });
    const input = {
      requestId: randomUUID(),
      expectedVersion: before.version,
      action: "check",
    };
    await controlBrowserSession(uid, s.id, input);
    await controlBrowserSession(uid, s.id, input);
    const after = await prisma.svBrowserSession.findUniqueOrThrow({
      where: { id: s.id },
    });
    expect(after).toEqual(before);
    expect(
      await prisma.svBrowserJob.count({ where: { sessionId: s.id } })
    ).toBe(1);
    expect(
      (await prisma.svBrowserJob.findUniqueOrThrow({ where: { id: job.id } }))
        .status
    ).toBe("RUNNING");
    expect((await readBrowserFrame(uid, s.id)).toString()).toBe(
      "current-login-qr"
    );
    await sweepBrowserJobs(() => false, factory);
    expect(factory).toHaveBeenCalledTimes(1);
    expect(driver.login).toHaveBeenCalledTimes(1);
    expect((await readBrowserSession(uid, s.id)).status).toBe("CONNECTED");
    expect(
      (await prisma.svAccount.findUniqueOrThrow({ where: { id: s.accountId } }))
        .credentialCiphertext
    ).toBeTruthy();
  });
  it("草稿验证只上传自己的已验证成片；启用需单独同意并通过当前驱动验证", async () => {
    let s = await connect();
    await expect(
      controlBrowserSession(uid, s.id, {
        requestId: randomUUID(),
        expectedVersion: s.version,
        action: "enable_auto",
        acceptBrowserPublishing: true,
      })
    ).rejects.toMatchObject({ code: "BROWSER_NOT_VALIDATED" });
    await expect(
      probeBrowserUpload(other, s.id, {
        requestId: randomUUID(),
        expectedVersion: s.version,
        artifactId,
        consentSaveDraft: true,
      })
    ).rejects.toMatchObject({ code: "NOT_FOUND" });
    await probeBrowserUpload(uid, s.id, {
      requestId: randomUUID(),
      expectedVersion: s.version,
      artifactId,
      consentSaveDraft: true,
    });
    await sweepBrowserJobs(() => false, factory);
    s = await readBrowserSession(uid, s.id);
    expect(s.validatedAt).toBeTruthy();
    expect(driver.saveDraft).toHaveBeenCalledTimes(1);
    expect(driver.publish).not.toHaveBeenCalled();
    s = await controlBrowserSession(uid, s.id, {
      requestId: randomUUID(),
      expectedVersion: s.version,
      action: "enable_auto",
      acceptBrowserPublishing: true,
    });
    expect(s.automationAllowedAt).toBeTruthy();
  });
  it("正式发布仅一次点击，受理后核对原作品，收到公开回执才变为PUBLISHED", async () => {
    const s = await verified();
    const p = await publication(s.accountId);
    expect(p.status).toBe("PROCESSING");
    await sweepBrowserJobs(() => false, factory);
    const job = await prisma.svBrowserJob.findFirstOrThrow({
      where: { operationKey: p.operationKey },
    });
    expect(job.submissionStartedAt).toBeTruthy();
    expect(job.status).toBe("SUBMITTED");
    await prisma.svBrowserJob.update({
      where: { id: job.id },
      data: { nextCheckAt: new Date(0) },
    });
    await sweepBrowserJobs(() => false, factory);
    await sweepBrowserJobs(() => false, factory);
    await prisma.svPublication.update({
      where: { id: p.id },
      data: { nextCheckAt: new Date(0), leaseUntil: null },
    });
    await sweepPublications(randomUUID());
    expect((await readPublication(uid, p.id)).status).toBe("PUBLISHED");
    expect(driver.publish).toHaveBeenCalledTimes(1);
    expect(driver.lookup).toHaveBeenCalledTimes(1);
  });
  it("未知提交保留原意图，重启和重复扫描不再点击发布", async () => {
    const s = await verified();
    const p = await publication(s.accountId);
    vi.mocked(driver.publish).mockImplementationOnce(async (cb) => {
      await cb();
      throw new Error("connection lost");
    });
    await sweepBrowserJobs(() => false, factory);
    await closeBrowserDrivers();
    await sweepBrowserJobs(() => false, factory);
    const job = await prisma.svBrowserJob.findFirstOrThrow({
      where: { operationKey: p.operationKey },
    });
    expect(job.status).toBe("UNKNOWN");
    expect(job.submissionStartedAt).toBeTruthy();
    expect(driver.publish).toHaveBeenCalledTimes(1);
    expect(
      await douyinBrowserConnector.reconcile!(
        { operationKey: p.operationKey, submissionId: job.id },
        { userId: uid, accountId: s.accountId }
      )
    ).toEqual({ status: "unknown" });
  });
  it("发布前暂停阻断点击，撤销清除密钥且旧任务不能继续", async () => {
    const s = await verified();
    const p = await publication(s.accountId);
    vi.mocked(driver.prepare).mockImplementationOnce(async () => {
      await prisma.svBrowserSession.update({
        where: { id: s.id },
        data: { automationAllowedAt: null },
      });
    });
    await sweepBrowserJobs(() => false, factory);
    expect(driver.publish).toHaveBeenCalledTimes(1);
    expect(
      (
        await prisma.svBrowserJob.findFirstOrThrow({
          where: { operationKey: p.operationKey },
        })
      ).submissionStartedAt
    ).toBeNull();
    const fresh = await readBrowserSession(uid, s.id);
    await controlBrowserSession(uid, s.id, {
      requestId: randomUUID(),
      expectedVersion: fresh.version,
      action: "revoke",
    });
    const account = await prisma.svAccount.findUniqueOrThrow({
      where: { id: s.accountId },
    });
    expect(account.credentialCiphertext).toBeNull();
    await sweepBrowserJobs(() => false, factory);
    expect((await readBrowserSession(uid, s.id)).status).toBe("REVOKED");
  });
  it("过期任务提交意图未知时只核对；账号断开同时撤销浏览器授权", async () => {
    const s = await verified();
    const p = await publication(s.accountId);
    await prisma.svBrowserJob.updateMany({
      where: { operationKey: p.operationKey },
      data: {
        status: "RUNNING",
        submissionStartedAt: new Date(),
        leaseUntil: new Date(0),
        leaseToken: "dead-worker",
      },
    });
    await sweepBrowserJobs(() => false, factory);
    expect(driver.publish).not.toHaveBeenCalled();
    expect(
      (
        await prisma.svBrowserJob.findFirstOrThrow({
          where: { operationKey: p.operationKey },
        })
      ).status
    ).toBe("UNKNOWN");
    const account = await prisma.svAccount.findUniqueOrThrow({
      where: { id: s.accountId },
    });
    await disconnectAccount(uid, account.id, {
      requestId: randomUUID(),
      expectedVersion: account.version,
    });
    expect((await readBrowserSession(uid, s.id)).revokedAt).toBeTruthy();
  });
  it("API拒绝匿名/跨站与跨用户二维码读取，图片响应no-store且不返回令牌", async () => {
    const s = await start();
    mockDriver();
    vi.mocked(driver.pollLogin).mockResolvedValue({
      identity: null,
      frame: Buffer.from("png-frame"),
      challenge: false,
    });
    await sweepBrowserJobs(() => false, factory);
    const ctx = {
      params: Promise.resolve({ path: ["browser-sessions", s.id, "frame"] }),
    };
    auth.value.mockResolvedValue(null);
    expect(
      (
        await GET(
          new NextRequest(
            `http://localhost/api/short-videos/browser-sessions/${s.id}/frame`
          ),
          ctx
        )
      ).status
    ).toBe(401);
    auth.value.mockResolvedValue({ user: { id: other } });
    expect(
      (
        await GET(
          new NextRequest(
            `http://localhost/api/short-videos/browser-sessions/${s.id}/frame`
          ),
          ctx
        )
      ).status
    ).toBe(404);
    auth.value.mockResolvedValue({ user: { id: uid } });
    const r = await GET(
      new NextRequest(
        `http://localhost/api/short-videos/browser-sessions/${s.id}/frame`
      ),
      ctx
    );
    expect(r.status).toBe(200);
    expect(r.headers.get("cache-control")).toContain("no-store");
    const post = await POST(
      new NextRequest("http://localhost/api/short-videos/browser-sessions", {
        method: "POST",
        headers: {
          origin: "https://evil.test",
          "content-type": "application/json",
        },
        body: JSON.stringify({
          requestId: randomUUID(),
          consent: true,
          displayName: "我",
        }),
      }),
      { params: Promise.resolve({ path: ["browser-sessions"] }) }
    );
    expect(post.status).toBe(403);
  });
  it("刷新登录使旧二维码任务失效；禁用自动发布和重新连接都保留原账号ID", async () => {
    let s = await verified();
    const accountId = s.accountId;
    s = await controlBrowserSession(uid, s.id, {
      requestId: randomUUID(),
      expectedVersion: s.version,
      action: "disable_auto",
    });
    expect(s.automationAllowedAt).toBeNull();
    s = await controlBrowserSession(uid, s.id, {
      requestId: randomUUID(),
      expectedVersion: s.version,
      action: "check",
    });
    await sweepBrowserJobs(() => false, factory);
    s = await readBrowserSession(uid, s.id);
    expect(s.status).toBe("CONNECTED");
    expect(s.validatedAt).toBeNull();
    s = await controlBrowserSession(uid, s.id, {
      requestId: randomUUID(),
      expectedVersion: s.version,
      action: "revoke",
    });
    s = await controlBrowserSession(uid, s.id, {
      requestId: randomUUID(),
      expectedVersion: s.version,
      action: "refresh_login",
    });
    await sweepBrowserJobs(() => false, factory);
    expect((await readBrowserSession(uid, s.id)).accountId).toBe(accountId);
    expect((await readBrowserSession(uid, s.id)).status).toBe("CONNECTED");
  });
  it("验证码、扫码超时和重新扫错号均暂停且不保存新账号凭据", async () => {
    let s = await start();
    mockDriver();
    vi.mocked(driver.pollLogin).mockResolvedValueOnce({
      identity: null,
      frame: null,
      challenge: true,
    });
    await sweepBrowserJobs(() => false, factory);
    s = await readBrowserSession(uid, s.id);
    expect(s.status).toBe("CHALLENGE");
    s = await controlBrowserSession(uid, s.id, {
      requestId: randomUUID(),
      expectedVersion: s.version,
      action: "refresh_login",
    });
    await prisma.svBrowserSession.update({
      where: { id: s.id },
      data: { loginExpiresAt: new Date(0) },
    });
    vi.mocked(driver.pollLogin).mockResolvedValueOnce({
      identity: null,
      frame: null,
      challenge: false,
    });
    await sweepBrowserJobs(() => false, factory);
    s = await readBrowserSession(uid, s.id);
    expect(s.status).toBe("EXPIRED");
    s = await controlBrowserSession(uid, s.id, {
      requestId: randomUUID(),
      expectedVersion: s.version,
      action: "refresh_login",
    });
    await sweepBrowserJobs(() => false, factory);
    s = await readBrowserSession(uid, s.id);
    const original = s.account.externalAccountId;
    s = await controlBrowserSession(uid, s.id, {
      requestId: randomUUID(),
      expectedVersion: s.version,
      action: "refresh_login",
    });
    vi.mocked(driver.pollLogin).mockResolvedValueOnce({
      identity: { id: "987654321", name: "其他人" },
      frame: null,
      challenge: false,
    });
    await sweepBrowserJobs(() => false, factory);
    s = await readBrowserSession(uid, s.id);
    expect(s.status).toBe("ACCOUNT_CHANGED");
    expect(s.account.externalAccountId).toBe(original);
    expect(s.automationAllowedAt).toBeNull();
  });
  it("功能关闭时停止持有的二维码浏览器；正在上传时不能刷新登录", async () => {
    let s = await connect();
    await probeBrowserUpload(uid, s.id, {
      requestId: randomUUID(),
      expectedVersion: s.version,
      artifactId,
      consentSaveDraft: true,
    });
    s = await readBrowserSession(uid, s.id);
    await expect(
      controlBrowserSession(uid, s.id, {
        requestId: randomUUID(),
        expectedVersion: s.version,
        action: "refresh_login",
      })
    ).rejects.toMatchObject({ code: "BROWSER_BUSY" });
    await sweepBrowserJobs(() => false, factory);
    process.env.SHORT_VIDEO_BROWSER_ENABLED = "false";
    expect(await listBrowserSessions(uid)).toMatchObject({
      enabled: false,
      items: [],
    });
    await expect(start()).rejects.toMatchObject({ code: "BROWSER_DISABLED" });
    await sweepBrowserJobs(() => false, factory);
    process.env.SHORT_VIDEO_BROWSER_ENABLED = "true";
  });
  it("晚于允许窗口的排队任务不再上传或发布，重复入队读取同一收据", async () => {
    const s = await verified();
    const p = await publication(s.accountId);
    const snapshot = {
      platform: "DOUYIN" as const,
      accountId: s.accountId,
      payload: p.payload as never,
      artifact: {
        storageKey: "video.mp4",
        sha256: "irrelevant",
        mimeType: "video/mp4",
        bytes: "1",
        durationMs: null,
        width: null,
        height: null,
      },
    };
    const one = await douyinBrowserConnector.submit!(snapshot, p.operationKey, {
      userId: uid,
      accountId: s.accountId,
    });
    const two = await douyinBrowserConnector.submit!(snapshot, p.operationKey, {
      userId: uid,
      accountId: s.accountId,
    });
    expect(one).toEqual(two);
    await prisma.svPublication.update({
      where: { id: p.id },
      data: { scheduledAt: new Date(Date.now() - 86400000) },
    });
    vi.mocked(driver.prepare).mockClear();
    await sweepBrowserJobs(() => false, factory);
    expect(driver.prepare).not.toHaveBeenCalled();
    expect(driver.publish).not.toHaveBeenCalled();
    expect(
      (
        await prisma.svBrowserJob.findFirstOrThrow({
          where: { operationKey: p.operationKey },
        })
      ).errorCode
    ).toBe("BROWSER_PUBLISH_WINDOW_MISSED");
    expect(
      await douyinBrowserConnector.reconcile!(
        { operationKey: p.operationKey, submissionId: null },
        { userId: uid, accountId: s.accountId }
      )
    ).toEqual({ status: "not_submitted" });
  });
});
