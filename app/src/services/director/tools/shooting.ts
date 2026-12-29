import { getUserVideoConfig, type AIServiceConfig } from "@/lib/ai-config";
import { assetHash } from "@/lib/assets/contracts";
import { prisma } from "@/lib/prisma";
import {
  isMuseVideoModel,
  MUSE_MAX_SECONDS,
  MUSE_MIN_SECONDS,
  MUSE_VIDEO_MAX_REFERENCES,
  museVideoModelForRequest,
} from "@/lib/muse2api-settings";
import { auditConfig } from "../../director-audit-config";
import { readReviewStorage } from "../reviewers/storage";
import { calibrationSummary, readCalibration } from "../reviewers/calibration";
import { WritingHttpError } from "../../screenplay/errors";

export function videoConfigIdentity(config: AIServiceConfig) {
  return assetHash({
    baseUrl: config.baseUrl ?? "",
    apiKey: config.apiKey,
    authType: config.authType,
    extraConfig: config.extraConfig,
    protocol: config.protocol,
    model: config.model,
  });
}

// 区分平台适配器接受的参数与上游实测能力。只读既有订单，不为探测发起付费生成。
export function museCapabilities(
  config: Pick<AIServiceConfig, "model" | "protocol">,
  completed: number
) {
  if (config.protocol !== "muse2api") return null;
  const supported = !config.model.trim() || isMuseVideoModel(config.model);
  return {
    requestedModel: supported ? museVideoModelForRequest(config.model) : null,
    supported,
    completed,
    referenceLimit: MUSE_VIDEO_MAX_REFERENCES,
    minSeconds: MUSE_MIN_SECONDS,
    maxSeconds: MUSE_MAX_SECONDS,
    lookupById: true,
    listRecent: false,
    previousVideo: false,
    fallback: "换机位优先，连续动作最多衔接一次尾帧",
    unverified: [
      "上一条视频续接",
      "声音样本一致性",
      "起画与其它参考同时生效",
      "中文对白与口型",
    ],
  };
}

export async function getShootingCapabilities(
  userId: string,
  projectId: string
) {
  const project = await prisma.project.findFirst({
    where: { id: projectId, userId },
    select: { id: true },
  });
  if (!project) throw new WritingHttpError("作品不存在", 404);
  const [storage, config, audit] = await Promise.all([
    readReviewStorage(),
    getUserVideoConfig(userId),
    process.env.DIRECTOR_AUDIT === "1" ? auditConfig(userId) : undefined,
  ]);
  const identity = config && videoConfigIdentity(config);
  const calibration =
    storage.quality && identity && audit
      ? await readCalibration(prisma, userId, audit.hash, identity)
      : calibrationSummary([]);
  const [evidence] =
    config?.protocol === "muse2api" && identity
      ? await prisma.$queryRaw<{ completed: number }[]>`
      SELECT count(*)::int AS completed FROM "VideoBoardGeneration" g JOIN "VideoBoardCandidate" c ON c."groupId"=g.id
      WHERE g."userId"=${userId} AND g."projectId"=${projectId} AND g.snapshot->>'configIdentity'=${identity}
        AND c.status='COMPLETED' AND c."upstreamTaskId" IS NOT NULL AND c."contentHash" IS NOT NULL`
      : [];
  return {
    ...storage,
    identity,
    model: config?.model ?? null,
    protocol: config?.protocol ?? null,
    audit: !!audit && storage.quality,
    calibration,
    muse: config ? museCapabilities(config, evidence?.completed ?? 0) : null,
  };
}
