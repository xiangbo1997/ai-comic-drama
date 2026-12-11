import type { SvAutomationItem } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import type { AutomationConfig } from "@/lib/short-video/automation";
import { invariant, SvError } from "@/lib/short-video/errors";
import { ownedAccount } from "./accounts";
import { createPublication } from "./publications";
import { ownedVideo } from "./store";
import { operationId } from "./automation-helpers";

export async function ensureAutomationPublication(
  userId: string,
  item: Pick<
    SvAutomationItem,
    "id" | "videoId" | "publicationId" | "automationId"
  >,
  config: AutomationConfig,
  script: {
    title: string;
    caption?: string;
    suggestedCaption?: string;
    hashtags: string[];
  }
) {
  if (config.deliveryMode === "PACKAGE") return;
  if (item.publicationId) {
    const publication = await prisma.svPublication.findFirst({
      where: { id: item.publicationId, userId },
    });
    invariant(
      publication,
      409,
      "PUBLICATION_MISSING",
      "原发布记录缺失，请核对，不会重新投稿"
    );
    await prisma.svAutomationItem.update({
      where: { id: item.id },
      data: {
        status:
          publication.status === "PUBLISHED" ? "PUBLISHED" : "AWAITING_REVIEW",
      },
    });
    return;
  }
  try {
    const publication = await prepareWorkflowPublication(
      userId,
      item.videoId!,
      config,
      script,
      item.id
    );
    // 仅创建草稿，不伪造本人批准。发布中心审核绑定当前成片摘要后才能排期。
    await prisma.$transaction(async (tx) => {
      await tx.svPublication.update({
        where: { id: publication.id },
        data: { automationId: item.automationId },
      });
      await tx.svAutomationItem.update({
        where: { id: item.id },
        data: {
          publicationId: publication.id,
          status: "AWAITING_REVIEW",
          errorCode: null,
          errorSummary: null,
        },
      });
    });
  } catch (error) {
    if (!(error instanceof SvError) || error.code !== "CONNECTOR_BLOCKED")
      throw error;
    await prisma.svAutomationItem.update({
      where: { id: item.id },
      data: {
        status: "WAITING_CONNECTION",
        errorCode: error.code,
        errorSummary:
          "目标平台自动发布通道尚未核验或账号未授权；请前往账号连接，或下载发布包人工发布",
      },
    });
  }
}

export async function prepareWorkflowPublication(
  userId: string,
  videoId: string,
  config: AutomationConfig,
  script: {
    title: string;
    caption?: string;
    suggestedCaption?: string;
    hashtags: string[];
  },
  owner: string
) {
  const account = await ownedAccount(userId, config.accountId!);
  invariant(
    account.platform === config.targetPlatform && !account.disabledAt,
    409,
    "PUBLICATION_ACCOUNT_CHANGED",
    "目标平台账号已变化或断开，请重新选择发布账号"
  );
  const video = await ownedVideo(userId, videoId);
  invariant(
    video.currentArtifactId && !video.archivedAt,
    409,
    "ARTIFACT_MISSING",
    "缺少当前已核对成片"
  );
  const cover = await prisma.svArtifact.findFirst({
    where: {
      userId,
      videoId: video.id,
      kind: "COVER",
      archivedAt: null,
      verifiedAt: { not: null },
    },
    orderBy: { version: "desc" },
  });
  return createPublication(userId, {
    requestId: operationId(owner, "publication"),
    videoId: video.id,
    accountId: account.id,
    artifactId: video.currentArtifactId,
    mode: config.deliveryMode === "AUTO" ? "AUTO" : "MANUAL",
    payload: {
      title: script.title.slice(0, 80),
      text: script.caption || script.suggestedCaption || "",
      hashtags: script.hashtags,
      coverArtifactId:
        config.deliveryMode === "AUTO" ? null : cover?.id || null,
      aiGenerated: true,
      commercial: false,
      platformFields: {},
    },
  });
}
