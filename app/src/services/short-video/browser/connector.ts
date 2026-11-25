import { prisma } from "@/lib/prisma";
import {
  browserAutoEnabled,
  BROWSER_CONNECTOR,
  mayPublish,
  browserCapability,
} from "@/lib/short-video/browser";
import { json, userLock, type Tx } from "../store";
import type {
  ShortVideoConnector,
  PublicationSnapshot,
} from "../connectors/contracts";

export async function browserAccountReady(
  userId: string,
  accountId: string,
  tx: Tx = prisma
) {
  if (!browserAutoEnabled()) return false;
  const s = await tx.svBrowserSession.findFirst({
    where: { userId, accountId },
    include: {
      account: {
        select: { status: true, disabledAt: true, connectorId: true },
      },
    },
  });
  return (
    !!s &&
    mayPublish(s) &&
    s.account.status === "CONNECTED" &&
    !s.account.disabledAt &&
    s.account.connectorId === BROWSER_CONNECTOR
  );
}
export async function canPublishWith(
  connector: ShortVideoConnector | undefined,
  account: {
    userId?: string;
    id: string;
    status: string;
    disabledAt?: Date | null;
    connectorId: string | null;
  },
  userId: string,
  tx: Tx = prisma
) {
  if (
    !connector ||
    account.status !== "CONNECTED" ||
    account.disabledAt ||
    connector.capability.connectorId !== account.connectorId
  )
    return false;
  if (connector.capability.publish === "VERIFIED") return true;
  return (
    connector.capability.connectorId === BROWSER_CONNECTOR &&
    connector.capability.publish === "EXPERIMENTAL" &&
    (await browserAccountReady(userId, account.id, tx))
  );
}
async function enqueuePublication(
  snapshot: PublicationSnapshot,
  operationKey: string,
  userId: string
) {
  return prisma.$transaction(async (tx) => {
    await userLock(tx, userId);
    const old = await tx.svBrowserJob.findUnique({ where: { operationKey } });
    if (old)
      return old.userId === userId
        ? { status: "accepted" as const, submissionId: old.id }
        : { status: "unknown" as const };
    if (!(await browserAccountReady(userId, snapshot.accountId, tx)))
      return {
        status: "known_rejected" as const,
        reasonCode: "BROWSER_LOGIN_OR_VALIDATION_REQUIRED",
      };
    const s = await tx.svBrowserSession.findUniqueOrThrow({
      where: { accountId: snapshot.accountId },
    });
    const job = await tx.svBrowserJob.create({
      data: {
        userId,
        sessionId: s.id,
        kind: "PUBLISH",
        requestId: crypto.randomUUID(),
        operationKey,
        payload: json({ snapshot }),
      },
    });
    return { status: "accepted" as const, submissionId: job.id };
  });
}
export const douyinBrowserConnector: ShortVideoConnector = {
  capability: browserCapability,
  validate: async (snapshot, ctx) => ({
    valid:
      snapshot.platform === "DOUYIN" &&
      snapshot.payload.aiGenerated &&
      !snapshot.payload.commercial &&
      !snapshot.payload.coverArtifactId &&
      (await browserAccountReady(ctx.userId, snapshot.accountId)),
    reason: "浏览器通道只支持已验证会话、AI声明及默认封面；账号失效需重新扫码",
  }),
  submit: (snapshot, key, ctx) => enqueuePublication(snapshot, key, ctx.userId),
  reconcile: async (receipt, ctx) => {
    const job = await prisma.svBrowserJob.findFirst({
      where: {
        userId: ctx.userId,
        operationKey: receipt.operationKey,
        kind: "PUBLISH",
        session: { accountId: ctx.accountId },
      },
    });
    if (!job) return { status: "unknown" };
    const result = job.result as {
      postId?: string;
      url?: string;
      publishedAt?: string;
      rejected?: boolean;
    } | null;
    if (
      job.status === "PUBLISHED" &&
      result?.postId &&
      result.url &&
      result.publishedAt
    )
      return { status: "published", ...result };
    if (job.status === "FAILED" && result?.rejected)
      return { status: "rejected" };
    if (
      ["FAILED", "CANCELLED", "NEEDS_ACTION"].includes(job.status) &&
      !job.submissionStartedAt
    )
      return { status: "not_submitted" };
    if (["UNKNOWN", "NEEDS_ACTION"].includes(job.status))
      return { status: "unknown" };
    return { status: "processing" };
  },
};
