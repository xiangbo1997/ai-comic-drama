import { createHmac } from "node:crypto";
import { encrypt } from "@/lib/encryption";
import {
  BrowserVerificationZ,
  BrowserVerificationViewZ,
  browserEnabled,
} from "@/lib/short-video/browser";
import { invariant } from "@/lib/short-video/errors";
import { prisma } from "@/lib/prisma";
import { json, receipt } from "../store";
import { ownedBrowserSession, readBrowserSession } from "./sessions";

export async function requestBrowserVerification(
  userId: string,
  id: string,
  raw: unknown
) {
  const input = BrowserVerificationZ.parse(raw);
  invariant(browserEnabled(), 409, "BROWSER_DISABLED", "个人号接入已关闭");
  const { code, ...safe } = input;
  // 短验证码不能以普通哈希写入回执；带服务端密钥的摘要避免离线穷举。
  const key = process.env.ENCRYPTION_KEY;
  invariant(
    key && /^[0-9a-f]{64}$/i.test(key),
    503,
    "BROWSER_KEY_UNAVAILABLE",
    "验证服务未就绪"
  );
  const codeHash = code
    ? createHmac("sha256", Buffer.from(key, "hex"))
        .update(`${userId}:${id}:${code}`)
        .digest("hex")
    : null;
  await receipt(
    userId,
    `browser:${id}:verification`,
    { ...safe, codeHash },
    async (tx) => {
      const s = await ownedBrowserSession(userId, id, tx);
      invariant(
        s.version === input.expectedVersion,
        409,
        "VERSION_CONFLICT",
        "会话已变化，请重新查看状态"
      );
      invariant(
        !s.revokedAt &&
          s.status === "CHALLENGE" &&
          s.loginExpiresAt > new Date(),
        409,
        "BROWSER_VERIFICATION_EXPIRED",
        "验证会话已结束，请先查看登录状态"
      );
      const parent = await tx.svBrowserJob.findFirst({
        where: {
          sessionId: id,
          userId,
          kind: { in: ["LOGIN", "CHECK"] },
          status: "RUNNING",
          leaseUntil: { gt: new Date() },
        },
        orderBy: { createdAt: "desc" },
      });
      invariant(
        parent,
        409,
        "BROWSER_LOGIN_REQUIRED",
        "原登录浏览器已结束，请重新连接"
      );
      const view = BrowserVerificationViewZ.safeParse(
        (parent.result as Record<string, unknown> | null)?.verification
      );
      invariant(
        view.success &&
          (input.action === "start_sms"
            ? view.data.smsSelectable
            : input.action === "request_sms"
              ? view.data.canRequestCode
              : view.data.canSubmitCode),
        409,
        "BROWSER_VERIFICATION_CHANGED",
        "抖音验证步骤已变化，请等待页面更新"
      );
      const children = {
        sessionId: id,
        kind: "VERIFY",
        AND: [{ payload: { path: ["parentId"], equals: parent.id } }],
      };
      invariant(
        !(await tx.svBrowserJob.findFirst({
          where: {
            ...children,
            status: { in: ["PENDING", "RUNNING", "UNKNOWN"] },
          },
        })),
        409,
        "BROWSER_VERIFICATION_BUSY",
        "上一次验证操作仍在处理或结果未知，请先核对原结果"
      );
      if (input.action !== "submit_sms")
        invariant(
          !(await tx.svBrowserJob.findFirst({
            where: {
              ...children,
              createdAt: { gt: new Date(Date.now() - 60000) },
              AND: [
                ...children.AND,
                { payload: { path: ["action"], equals: input.action } },
              ],
            },
          })),
          429,
          "BROWSER_SMS_RATE_LIMITED",
          "请稍候一分钟再请求短信验证"
        );
      else
        invariant(
          (await tx.svBrowserJob.count({
            where: {
              ...children,
              createdAt: { gt: new Date(Date.now() - 60000) },
              AND: [
                ...children.AND,
                { payload: { path: ["action"], equals: "submit_sms" } },
              ],
            },
          })) < 5,
          429,
          "BROWSER_CODE_RATE_LIMITED",
          "验证码尝试过于频繁，请稍后再试"
        );
      await tx.svBrowserJob.create({
        data: {
          userId,
          sessionId: id,
          kind: "VERIFY",
          requestId: input.requestId,
          payload: json({
            parentId: parent.id,
            action: input.action,
            ...(code ? { secret: encrypt(code) } : {}),
          }),
        },
      });
      return { id };
    }
  );
  return readBrowserSession(userId, id);
}

export async function clearExpiredVerifications(all = false) {
  await prisma.svBrowserJob.updateMany({
    where: {
      kind: "VERIFY",
      status: { in: ["PENDING", "RUNNING"] },
      ...(all
        ? {}
        : {
            session: {
              OR: [
                { revokedAt: { not: null } },
                { loginExpiresAt: { lte: new Date() } },
                {
                  status: {
                    in: [
                      "CONNECTED",
                      "ERROR",
                      "EXPIRED",
                      "REVOKED",
                      "ACCOUNT_CHANGED",
                    ],
                  },
                },
              ],
            },
          }),
    },
    data: {
      status: "CANCELLED",
      payload: {},
      leaseToken: null,
      leaseUntil: null,
    },
  });
}
export async function discardVerificationContext(
  parentId: string,
  token: string
) {
  if (
    !(await prisma.svBrowserJob.findFirst({
      where: {
        id: parentId,
        status: "RUNNING",
        leaseToken: token,
        leaseUntil: { gt: new Date() },
      },
      select: { id: true },
    }))
  )
    return;
  const where = {
    kind: "VERIFY",
    payload: { path: ["parentId"], equals: parentId },
  };
  await prisma.svBrowserJob.updateMany({
    where: { ...where, status: "RUNNING" },
    data: {
      status: "UNKNOWN",
      payload: { parentId },
      leaseToken: null,
      leaseUntil: null,
      errorCode: "BROWSER_VERIFICATION_UNKNOWN",
      errorSummary: "原浏览器已中断，验证结果未知，不会自动重发或提交",
    },
  });
  await prisma.svBrowserJob.updateMany({
    where: { ...where, status: "PENDING" },
    data: {
      status: "CANCELLED",
      payload: {},
      leaseToken: null,
      leaseUntil: null,
    },
  });
}
