import { randomUUID, createHash } from "node:crypto";
import { createReadStream } from "node:fs";
import path from "node:path";
import type { SvBrowserJob } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { encrypt, decrypt } from "@/lib/encryption";
import {
  canAccessShortVideo,
  shortVideoConfig,
} from "@/lib/short-video/config";
import {
  BROWSER_DRIVER_VERSION,
  browserEnabled,
  browserAutoEnabled,
  mayPublish,
  BrowserVerificationZ,
} from "@/lib/short-video/browser";
import { SvError, invariant } from "@/lib/short-video/errors";
import { stableHash } from "@/lib/short-video/hash";
import { PublicationPayloadZ } from "@/lib/short-video/contracts";
import { automationAllowed } from "../automation-access";
import { readPublication } from "../publications";
import { materializeArtifact, withMediaTemp } from "../artifacts";
import { json, userLock, type Tx } from "../store";
import { saveBrowserFrame, removeBrowserFrame } from "./sessions";
import {
  createCreatorDriver,
  type CreatorDriver,
  type BrowserStorage,
  type BrowserCaption,
} from "./driver";
import {
  clearExpiredVerifications,
  discardVerificationContext,
} from "./verification";
type Factory = (storage?: BrowserStorage) => Promise<CreatorDriver>;
type Held = { driver: CreatorDriver; token: string; sessionId: string };
const held = new Map<string, Held>();
export async function closeBrowserDrivers() {
  const drivers = [...held.values()];
  held.clear();
  await Promise.allSettled(drivers.map((h) => h.driver.close()));
}
const active = ["PENDING", "RUNNING", "SUBMITTED"];
async function fenced<T>(
  job: SvBrowserJob,
  token: string,
  fn: (tx: Tx) => Promise<T>
) {
  return prisma.$transaction(
    async (tx) => {
      await userLock(tx, job.userId);
      const fresh = await tx.svBrowserJob.findFirst({
        where: {
          id: job.id,
          leaseToken: token,
          leaseUntil: { gt: new Date() },
          status: "RUNNING",
          session: { revokedAt: null, account: { disabledAt: null } },
        },
      });
      invariant(
        fresh,
        409,
        "BROWSER_LEASE_LOST",
        "浏览器任务已暂停或转交其他执行器"
      );
      return fn(tx);
    },
    { timeout: 20000 }
  );
}
async function finish(
  job: SvBrowserJob,
  token: string,
  status: string,
  result?: unknown
) {
  await fenced(job, token, (tx) =>
    tx.svBrowserJob.update({
      where: { id: job.id },
      data: {
        status,
        ...(result ? { result: json(result) } : {}),
        leaseToken: null,
        leaseUntil: null,
        nextCheckAt:
          status === "SUBMITTED" ? new Date(Date.now() + 60000) : null,
      },
    })
  );
}
async function saveState(
  job: SvBrowserJob,
  token: string,
  driver: CreatorDriver
) {
  const raw = JSON.stringify(await driver.storage());
  invariant(
    Buffer.byteLength(raw) <= 1048576,
    409,
    "BROWSER_STATE_TOO_LARGE",
    "登录状态超出保存上限，请重新扫码"
  );
  const secret = encrypt(raw);
  await fenced(job, token, async (tx) => {
    const session = await tx.svBrowserSession.findUniqueOrThrow({
      where: { id: job.sessionId },
    });
    await tx.svAccount.update({
      where: { id: session.accountId },
      data: { credentialCiphertext: secret.encrypted, credentialIv: secret.iv },
    });
  });
}
async function publishContext(job: SvBrowserJob, tx: Tx = prisma) {
  const p = await tx.svPublication.findFirst({
    where: { operationKey: job.operationKey!, userId: job.userId },
    include: { artifact: true, account: true, user: true, video: true },
  });
  invariant(
    p &&
      ["SUBMITTING", "PROCESSING", "NEEDS_RECONCILIATION"].includes(p.status) &&
      !p.account.disabledAt &&
      !p.video.archivedAt &&
      !p.artifact.archivedAt &&
      !!p.artifact.verifiedAt &&
      canAccessShortVideo(p.user),
    409,
    "PUBLICATION_CHANGED",
    "发布任务或账号已变化，未提交"
  );
  const session = await tx.svBrowserSession.findUniqueOrThrow({
    where: { id: job.sessionId },
  });
  invariant(
    session.accountId === p.accountId,
    409,
    "BROWSER_ACCOUNT_CHANGED",
    "发布账号不匹配"
  );
  return { publication: p, session };
}
async function canStartPublication(job: SvBrowserJob, tx: Tx = prisma) {
  const ctx = await publishContext(job, tx);
  invariant(
    browserAutoEnabled() &&
      shortVideoConfig().autoSubmit &&
      mayPublish(ctx.session) &&
      (await automationAllowed(ctx.publication.automationId, tx, {
        publicationId: ctx.publication.id,
      })),
    409,
    "BROWSER_PUBLICATION_PAUSED",
    "浏览器发布、每日任务或账号自动发布已暂停"
  );
  invariant(
    ctx.publication.scheduledAt &&
      Date.now() - ctx.publication.scheduledAt.getTime() <=
        shortVideoConfig().latenessSec * 1000,
    409,
    "BROWSER_PUBLISH_WINDOW_MISSED",
    "浏览器排队或上传已错过允许的发布时间窗口；保留成片，不自动补发"
  );
  return ctx;
}
async function hashFile(file: string) {
  const hash = createHash("sha256");
  for await (const part of createReadStream(file)) hash.update(part);
  return hash.digest("hex");
}
async function runVerificationCommand(
  parent: SvBrowserJob,
  token: string,
  driver: CreatorDriver,
  stopping: () => boolean
) {
  const command = await prisma.svBrowserJob.findFirst({
    where: {
      sessionId: parent.sessionId,
      userId: parent.userId,
      kind: "VERIFY",
      status: { in: ["PENDING", "RUNNING"] },
      payload: { path: ["parentId"], equals: parent.id },
    },
    orderBy: { createdAt: "asc" },
  });
  if (!command) return;
  if (command.status === "RUNNING") {
    if (command.leaseUntil && command.leaseUntil > new Date()) return;
    await prisma.svBrowserJob.updateMany({
      where: { id: command.id, status: "RUNNING" },
      data: {
        status: "UNKNOWN",
        payload: { parentId: parent.id },
        leaseToken: null,
        leaseUntil: null,
        errorCode: "BROWSER_VERIFICATION_UNKNOWN",
        errorSummary:
          "原验证操作结果未知，请核对抖音窗口；不会自动重发短信或提交",
      },
    });
    return;
  }
  const payload = command.payload as Record<string, unknown>;
  const secret = payload.secret as
    | { encrypted: string; iv: string }
    | undefined;
  const commandToken = randomUUID();
  let claimed = false;
  try {
    await fenced(parent, token, async (tx) => {
      invariant(
        !stopping(),
        409,
        "BROWSER_VERIFICATION_PAUSED",
        "验证操作已暂停"
      );
      const s = await tx.svBrowserSession.findUniqueOrThrow({
        where: { id: parent.sessionId },
      });
      invariant(
        s.status === "CHALLENGE" && s.loginExpiresAt > new Date(),
        409,
        "BROWSER_VERIFICATION_EXPIRED",
        "验证会话已结束"
      );
      const changed = await tx.svBrowserJob.updateMany({
        where: { id: command.id, status: "PENDING" },
        data: {
          status: "RUNNING",
          leaseToken: commandToken,
          leaseUntil: new Date(Date.now() + 60000),
          submissionStartedAt: new Date(),
          payload: json({ parentId: parent.id, action: payload.action }),
        },
      });
      claimed = changed.count === 1;
    });
    if (!claimed) return;
    // 执行意图先持久化并清除数据库中的临时密文；中断后禁止自动重放。
    const input = BrowserVerificationZ.parse({
      requestId: command.requestId,
      expectedVersion: 1,
      action: payload.action,
      ...(secret ? { code: decrypt(secret.encrypted, secret.iv) } : {}),
    });
    invariant(
      !stopping(),
      409,
      "BROWSER_VERIFICATION_PAUSED",
      "验证操作已暂停"
    );
    await driver.verify({
      action: input.action,
      ...(input.code ? { code: input.code } : {}),
    });
    await finish(command, commandToken, "COMPLETED", {
      verificationActionPerformed: true,
    });
  } catch (error) {
    const beforeInteraction =
      error instanceof SvError &&
      ["BROWSER_VERIFICATION_CHANGED", "INVALID_VERIFICATION_CODE"].includes(
        error.code
      );
    await prisma.svBrowserJob.updateMany({
      where: {
        id: command.id,
        ...(claimed ? { leaseToken: commandToken } : { status: "PENDING" }),
      },
      data: {
        status: claimed && !beforeInteraction ? "UNKNOWN" : "NEEDS_ACTION",
        payload: json({ parentId: parent.id, action: payload.action }),
        leaseToken: null,
        leaseUntil: null,
        errorCode:
          error instanceof SvError
            ? error.code
            : "BROWSER_VERIFICATION_UNCONFIRMED",
        errorSummary:
          beforeInteraction && error instanceof SvError
            ? error.message
            : claimed
              ? "验证操作结果未确认，请核对抖音验证窗口；不会自动重复发送或提交"
              : "验证会话已变化，请重新查看状态",
      },
    });
  }
}
async function runJob(
  job: SvBrowserJob,
  token: string,
  driver: CreatorDriver,
  stopping: () => boolean
) {
  const session = await prisma.svBrowserSession.findUniqueOrThrow({
    where: { id: job.sessionId },
    include: { account: true },
  });
  const body = job.payload as Record<string, unknown>;
  if (["LOGIN", "CHECK"].includes(job.kind)) {
    await runVerificationCommand(job, token, driver, stopping);
    const polled = await driver.pollLogin();
    if (!polled.identity) {
      invariant(
        session.loginExpiresAt > new Date(),
        409,
        "BROWSER_LOGIN_EXPIRED",
        "扫码已超时，请重新生成二维码"
      );
      if (polled.challenge) {
        if (polled.frame) await saveBrowserFrame(session.id, polled.frame);
        await fenced(job, token, async (tx) => {
          await tx.svBrowserSession.update({
            where: { id: session.id },
            data: {
              status: "CHALLENGE",
              frameUpdatedAt: polled.frame ? new Date() : null,
              errorCode: "BROWSER_CHALLENGE",
              errorSummary: polled.frameIssue
                ? "抖音验证窗口图片暂未加载，下方短信验证控件仍可使用；无需重新扫码"
                : "抖音要求额外身份验证，请在下方验证窗口本人完成；无需反复扫码",
            },
          });
          await tx.svBrowserJob.update({
            where: { id: job.id },
            data: {
              result: json({
                ...(polled.frameIssue ? { frameIssue: polled.frameIssue } : {}),
                verification: polled.verification || {
                  smsSelectable: false,
                  canRequestCode: false,
                  canSubmitCode: false,
                },
              }),
            },
          });
        });
        return false;
      }
      if (polled.frame) {
        await saveBrowserFrame(session.id, polled.frame);
        await fenced(job, token, (tx) =>
          tx.svBrowserSession.update({
            where: { id: session.id },
            data: { status: "SCAN_REQUIRED", frameUpdatedAt: new Date() },
          })
        );
      } else {
        await fenced(job, token, (tx) =>
          tx.svBrowserSession.update({
            where: { id: session.id },
            data: {
              status: polled.confirming ? "CONFIRM_IN_APP" : "LOADING_QR",
              frameUpdatedAt: null,
            },
          })
        );
      }
      return false;
    }
    const identity = polled.identity;
    invariant(
      session.account.externalAccountId.startsWith("browser-pending:") ||
        session.account.externalAccountId === identity.id,
      409,
      "BROWSER_ACCOUNT_CHANGED",
      "扫码账号与原账号不一致，请使用原账号重新扫码"
    );
    await saveState(job, token, driver);
    await fenced(job, token, async (tx) => {
      const duplicate = await tx.svAccount.findFirst({
        where: {
          userId: job.userId,
          platform: "DOUYIN",
          externalAccountId: identity.id,
          id: { not: session.accountId },
        },
      });
      invariant(
        !duplicate,
        409,
        "BROWSER_DUPLICATE_ACCOUNT",
        "该抖音号已有绑定，请重新连接原会话"
      );
      await tx.svAccount.update({
        where: { id: session.accountId },
        data: {
          externalAccountId: identity.id,
          displayName: identity.name,
          status: "CONNECTED",
          lastVerifiedAt: new Date(),
          version: { increment: 1 },
        },
      });
      await tx.svBrowserSession.update({
        where: { id: session.id },
        data: {
          status: "CONNECTED",
          frameUpdatedAt: null,
          errorCode: null,
          errorSummary: null,
          version: { increment: 1 },
        },
      });
    });
    await removeBrowserFrame(session.id);
    await finish(job, token, "COMPLETED", { connected: true });
    return true;
  }
  invariant(
    session.account.status === "CONNECTED",
    409,
    "BROWSER_LOGIN_REQUIRED",
    "请先扫码连接抖音号"
  );
  if (job.kind === "PUBLISH" && job.submissionStartedAt) {
    const postId = (job.result as { postId?: string } | null)?.postId;
    invariant(
      postId,
      409,
      "BROWSER_SUBMISSION_UNKNOWN",
      "原发布请求结果未知，不会再次点击发布"
    );
    await publishContext(job);
    const result = await driver.lookup(
      postId,
      session.account.externalAccountId
    );
    await saveState(job, token, driver);
    await finish(
      job,
      token,
      result.status === "published"
        ? "PUBLISHED"
        : result.status === "rejected"
          ? "FAILED"
          : "SUBMITTED",
      result.status === "rejected"
        ? { rejected: true }
        : result.status === "processing"
          ? { postId }
          : result
    );
    return true;
  }
  let artifactId: string;
  let expectedSha: string;
  let caption: BrowserCaption;
  if (job.kind === "PUBLISH") {
    const { publication } = await canStartPublication(job);
    const reviewed = await readPublication(job.userId, publication.id);
    const snapshot = body.snapshot as
      | { artifact?: { sha256?: string }; payload?: unknown }
      | undefined;
    caption = PublicationPayloadZ.parse(snapshot?.payload);
    invariant(
      reviewed.approvedHash === reviewed.reviewHash &&
        stableHash(caption) === stableHash(publication.payload) &&
        publication.artifact.sha256 === snapshot?.artifact?.sha256,
      409,
      "REVIEW_CHANGED",
      "审核摘要或成片已变化，未提交"
    );
    invariant(
      !caption.commercial &&
        !(snapshot?.payload as { coverArtifactId?: string })?.coverArtifactId,
      409,
      "BROWSER_PAYLOAD_UNSUPPORTED",
      "浏览器通道暂不支持商业作品或自定义封面"
    );
    artifactId = publication.artifactId;
    expectedSha = publication.artifact.sha256;
  } else {
    invariant(job.kind === "PROBE");
    artifactId = String(body.artifactId);
    expectedSha = String(body.sha256);
    caption = PublicationPayloadZ.parse({
      title: body.title,
      text: body.text,
      hashtags: body.hashtags,
      aiGenerated: body.aiGenerated,
      commercial: body.commercial,
    });
  }
  await withMediaTemp(async (dir) => {
    const file = path.join(dir, "video.mp4");
    const artifact = await materializeArtifact(job.userId, artifactId, file);
    invariant(
      artifact.kind === "VIDEO" &&
        !!artifact.verifiedAt &&
        !artifact.archivedAt &&
        artifact.sha256 === expectedSha &&
        (await hashFile(file)) === expectedSha,
      409,
      "BROWSER_ARTIFACT_CHANGED",
      "成片文件或凭证已变化，未上传"
    );
    invariant(
      !stopping(),
      409,
      "BROWSER_PUBLICATION_PAUSED",
      "浏览器执行已暂停"
    );
    await driver.prepare(file, caption, session.account.externalAccountId);
    if (job.kind === "PROBE") {
      await fenced(job, token, async () => {
        invariant(!stopping());
      });
      await driver.saveDraft();
      await saveState(job, token, driver);
      await fenced(job, token, (tx) =>
        tx.svBrowserSession.update({
          where: { id: session.id },
          data: {
            validatedAt: new Date(),
            validatedArtifactSha: expectedSha,
            verifiedDriverVersion: BROWSER_DRIVER_VERSION,
            errorCode: null,
            errorSummary: null,
            version: { increment: 1 },
          },
        })
      );
      await finish(job, token, "COMPLETED", {
        savedDraft: true,
        publiclyPosted: false,
      });
    } else {
      const result = await driver.publish(async () => {
        invariant(
          !stopping(),
          409,
          "BROWSER_PUBLICATION_PAUSED",
          "发布前已暂停"
        );
        await fenced(job, token, async (tx) => {
          const { publication } = await canStartPublication(job, tx);
          invariant(
            publication.approvedHash === publication.payloadHash,
            409,
            "REVIEW_CHANGED",
            "发布摘要已失效"
          );
          const changed = await tx.svBrowserJob.updateMany({
            where: { id: job.id, leaseToken: token, submissionStartedAt: null },
            data: { submissionStartedAt: new Date() },
          });
          invariant(
            changed.count === 1,
            409,
            "BROWSER_SUBMISSION_UNKNOWN",
            "原任务已有提交意图，不能重投"
          );
        });
      });
      await saveState(job, token, driver);
      await finish(
        job,
        token,
        result.status === "accepted"
          ? "SUBMITTED"
          : result.status === "rejected"
            ? "FAILED"
            : "UNKNOWN",
        result.status === "accepted"
          ? { postId: result.postId }
          : result.status === "rejected"
            ? { rejected: true }
            : { unknown: true }
      );
    }
  });
  return true;
}
export async function sweepBrowserJobs(
  stopping: () => boolean = () => false,
  factory: Factory = (storage) => createCreatorDriver({ storage })
) {
  await clearExpiredVerifications(!browserEnabled());
  if (!browserEnabled() || stopping()) {
    await closeBrowserDrivers();
    return;
  }
  for (const [id, h] of held) {
    const job = await prisma.svBrowserJob.findFirst({
      where: {
        id,
        status: "RUNNING",
        leaseToken: h.token,
        session: { revokedAt: null, account: { disabledAt: null } },
      },
    });
    if (!job) {
      held.delete(id);
      await h.driver.close().catch(() => {});
      await removeBrowserFrame(h.sessionId);
    }
  }
  const jobs = await prisma.svBrowserJob.findMany({
    where: {
      status: { in: active },
      kind: { not: "VERIFY" },
      OR: [{ nextCheckAt: null }, { nextCheckAt: { lte: new Date() } }],
    },
    orderBy: { createdAt: "asc" },
    take: 10,
    include: { user: true, session: { include: { account: true } } },
  });
  for (const job of jobs) {
    if (stopping()) break;
    if (!canAccessShortVideo(job.user)) continue;
    if (job.session.revokedAt || job.session.account.disabledAt) {
      await prisma.svBrowserJob.updateMany({
        where: { id: job.id, status: { in: active } },
        data: {
          status: job.submissionStartedAt ? "UNKNOWN" : "CANCELLED",
          leaseToken: null,
          leaseUntil: null,
        },
      });
      continue;
    }
    const cached = held.get(job.id);
    if (job.status === "RUNNING" && !cached) {
      if (job.leaseUntil && job.leaseUntil > new Date()) continue;
      const postId = (job.result as { postId?: string } | null)?.postId;
      await prisma.svBrowserJob.updateMany({
        where: { id: job.id, leaseToken: job.leaseToken },
        data: {
          status: job.submissionStartedAt
            ? postId
              ? "SUBMITTED"
              : "UNKNOWN"
            : ["LOGIN", "CHECK"].includes(job.kind)
              ? "PENDING"
              : "NEEDS_ACTION",
          leaseToken: null,
          leaseUntil: null,
          errorCode: "BROWSER_INTERRUPTED",
          errorSummary: "原任务执行中断，保留回执；不会重新点击发布",
        },
      });
      continue;
    }
    // 同一worker只持有一个专用浏览器，扫码待确认时也不启动其他账号上下文。
    if (!cached && held.size) continue;
    if (job.kind === "PUBLISH" && !job.submissionStartedAt) {
      try {
        await canStartPublication(job);
      } catch (error) {
        if (
          error instanceof SvError &&
          [
            "PUBLICATION_CHANGED",
            "BROWSER_PUBLISH_WINDOW_MISSED",
            "BROWSER_ACCOUNT_CHANGED",
          ].includes(error.code)
        ) {
          await prisma.svBrowserJob.updateMany({
            where: {
              id: job.id,
              status: job.status,
              submissionStartedAt: null,
            },
            data: {
              status: "FAILED",
              errorCode: error.code,
              errorSummary: error.message,
            },
          });
        }
        continue;
      }
    }
    const token = cached?.token || randomUUID();
    const claimed = await prisma.svBrowserJob.updateMany({
      where: {
        id: job.id,
        status: job.status,
        ...(cached
          ? { leaseToken: token }
          : {
              OR: [{ leaseUntil: null }, { leaseUntil: { lte: new Date() } }],
            }),
      },
      data: {
        status: "RUNNING",
        leaseToken: token,
        leaseUntil: new Date(Date.now() + 60000),
      },
    });
    if (!claimed.count) continue;
    let driver = cached?.driver;
    let done = true;
    let lost = false;
    let stage = "initialize";
    const heartbeat = setInterval(() => {
      void prisma.svBrowserJob
        .updateMany({
          where: {
            id: job.id,
            leaseToken: token,
            leaseUntil: { gt: new Date() },
            status: "RUNNING",
          },
          data: { leaseUntil: new Date(Date.now() + 60000) },
        })
        .then((r) => {
          if (!r.count) lost = true;
        })
        .catch(() => {
          lost = true;
        });
    }, 15000);
    try {
      if (!driver) {
        if (["LOGIN", "CHECK"].includes(job.kind))
          await discardVerificationContext(job.id, token);
        const account = job.session.account;
        const storage =
          account.credentialCiphertext && account.credentialIv
            ? (JSON.parse(
                decrypt(account.credentialCiphertext, account.credentialIv)
              ) as BrowserStorage)
            : undefined;
        driver = await factory(storage);
        held.set(job.id, { driver, token, sessionId: job.sessionId });
        if (["LOGIN", "CHECK"].includes(job.kind)) {
          stage = "login_page";
          await driver.login();
        }
      }
      stage = ["LOGIN", "CHECK"].includes(job.kind) ? "login_poll" : "job";
      done = await runJob(job, token, driver, () => lost || stopping());
    } catch (error) {
      const code = error instanceof SvError ? error.code : "BROWSER_ERROR";
      if (code !== "BROWSER_LEASE_LOST") {
        const fresh = await prisma.svBrowserJob.findFirst({
          where: { id: job.id, leaseToken: token },
        });
        if (fresh) {
          await prisma.svBrowserJob.updateMany({
            where: { id: job.id, leaseToken: token },
            data: {
              status: fresh.submissionStartedAt ? "UNKNOWN" : "NEEDS_ACTION",
              errorCode: code,
              errorSummary:
                error instanceof SvError
                  ? error.message
                  : "专用浏览器执行受阻；未输出登录资料，请检查会话与任务状态",
              // 仅记录固定枚举，不记录可能含验证码、Cookie或页面内容的异常消息。
              ...(!fresh.submissionStartedAt
                ? {
                    result: json({
                      failure: {
                        stage,
                        kind:
                          error instanceof SvError
                            ? "platform"
                            : error instanceof Error &&
                                error.name === "TimeoutError"
                              ? "timeout"
                              : "unexpected",
                      },
                    }),
                  }
                : {}),
              leaseToken: null,
              leaseUntil: null,
            },
          });
          await prisma.svBrowserSession.updateMany({
            where: { id: job.sessionId, revokedAt: null },
            data: {
              status:
                code === "BROWSER_CHALLENGE"
                  ? "CHALLENGE"
                  : [
                        "BROWSER_LOGIN_REQUIRED",
                        "BROWSER_LOGIN_EXPIRED",
                      ].includes(code)
                    ? "EXPIRED"
                    : code === "BROWSER_ACCOUNT_CHANGED"
                      ? "ACCOUNT_CHANGED"
                      : "ERROR",
              automationAllowedAt: null,
              frameUpdatedAt: null,
              errorCode: code,
              errorSummary:
                error instanceof SvError
                  ? error.message
                  : "浏览器任务需要核对，请刷新账号状态",
              version: { increment: 1 },
            },
          });
        }
      }
    } finally {
      clearInterval(heartbeat);
      if (done || lost || stopping()) {
        held.delete(job.id);
        await driver?.close().catch(() => {});
        await removeBrowserFrame(job.sessionId);
      }
    }
    break;
  }
}
