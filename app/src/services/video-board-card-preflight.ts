import { getUserVideoConfig } from "@/lib/ai-config";
import { prisma } from "@/lib/prisma";
import { getVideoTierCosts } from "@/lib/system-config";
import type { VideoBoardCard } from "@/lib/video-board";
import { continuityBlockers } from "@/lib/video-board-continuity";
import { videoBoardInputCheck } from "@/lib/video-board-generation";
import { compileVideoBoardCardPrompt } from "@/lib/video-board-shot-mentions";
import {
  videoBoardInputBlockers,
  type PreflightCardInput,
} from "@/lib/video-composition-preflight";
import { getVideoModelCapability } from "@/services/ai/video-capabilities";
import { resolveAssetVideoModel } from "@/services/assets/shot-video";
import { estimateVideoCost } from "@/services/generation/video-segmenter";
import { WritingHttpError } from "@/services/screenplay/errors";
import {
  compileMuseV2Card,
  isMuseV2PilotCard,
} from "@/lib/muse-v2-card-adapter";

/** 同次预检或提交只读取一次相同模型和积分档位。密钥只在本次请求内供生成使用。 */
export function createVideoBoardCardPreflight(
  userId: string,
  cards: readonly VideoBoardCard[],
  defaultConfigId?: string
) {
  // 按原顺序保留未选中的前镜作为证据，阻断理由只归属实际受影响的卡。
  const continuity = continuityBlockers(cards);
  const models = new Map<
    string | undefined,
    ReturnType<typeof getUserVideoConfig>
  >();
  let prices: ReturnType<typeof getVideoTierCosts> | undefined;
  function readModel(configId?: string) {
    let model = models.get(configId);
    if (!model) {
      model = getUserVideoConfig(
        userId,
        configId,
        configId ? { db: prisma, exact: true } : undefined
      );
      models.set(configId, model);
    }
    return model;
  }

  return async function inspect(
    card: VideoBoardCard,
    referenceIssues: string[] = []
  ) {
    const input: PreflightCardInput = {
      id: card.id,
      title: card.title,
      version: card.version,
      prompt: card.prompt,
      references: card.references.filter((ref) => ref.type === "image").length,
      hasPredecessor: Boolean(card.predecessorCardId),
      inputIssues: [...referenceIssues],
      continuityIssues: continuity.get(card.id),
      modelIssue: null,
      capabilityIssue: null,
      estimatedCredits: null,
      generation: null,
    };
    const configId = card.videoConfigId ?? defaultConfigId;
    let config: Awaited<ReturnType<typeof getUserVideoConfig>>;
    try {
      config = await readModel(configId);
    } catch {
      input.modelIssue = "无法读取视频模型，请核对模型权限和配置后重试。";
      return { input, prepared: null };
    }
    if (!config) {
      input.modelIssue = "请先配置可用的视频模型。";
      return { input, prepared: null };
    }
    let compiled: ReturnType<typeof compileVideoBoardCardPrompt> | undefined;
    let museV2: ReturnType<typeof compileMuseV2Card> = null;
    try {
      compiled = compileVideoBoardCardPrompt(card, config.protocol);
      input.references =
        compiled.attachments.length +
        (card.muse?.media.filter((r) => r.kind === "video").length ?? 0);
      input.inputIssues.push(
        ...compiled.unresolved.map(
          (mention) => `${mention.alias} 尚未选择具体素材`
        )
      );
    } catch (error) {
      input.inputIssues.push(
        error instanceof Error ? error.message : "请重新核对参考素材"
      );
    }
    if (config.protocol === "muse2api" && isMuseV2PilotCard(card)) {
      museV2 = compileMuseV2Card(card, { preview: true });
      input.museV2 = museV2;
      if (museV2) {
        const failed = museV2.checks.find((check) => check.status === "FAIL");
        const pending = museV2.checks.find(
          (check) => check.status === "PENDING"
        );
        input.capabilityIssue = failed
          ? `Muse V2 质量检查失败，${failed.field}。`
          : pending
            ? `Muse V2 仍有待核对项，${pending.field}。`
            : "本阶段仅展示 Muse V2 预览，确认九镜结果后才允许提交生成。";
        input.inputIssues.push(
          "当前阶段仅允许查看 Muse V2 预览，不会提交真实生成任务。"
        );
      }
    }
    input.inputIssues = [...new Set(input.inputIssues)];

    if (!compiled || (!input.references && !input.hasPredecessor))
      return { input, prepared: null };

    // 普通参考图、起画图和前卡尾帧的可用性由实际通道决定。
    const { hasStart, issue } = videoBoardInputCheck(card, compiled, config);
    if (issue) {
      input.capabilityIssue = issue;
      return { input, prepared: null };
    }
    try {
      resolveAssetVideoModel(
        config,
        card.aspectRatio,
        {
          mode: hasStart ? "image-to-video" : "asset-references",
          references: [],
        },
        "video-board"
      );
    } catch (error) {
      input.capabilityIssue =
        error instanceof Error && "status" in error && error.status === 409
          ? error.message
          : "无法确认此模型的输入能力，请核对模型设置后重试。";
      return { input, prepared: null };
    }

    try {
      prices ??= getVideoTierCosts();
      const cost = estimateVideoCost(
        card.duration,
        getVideoModelCapability(config.protocol ?? "", config.model),
        await prices
      );
      if (!Number.isSafeInteger(cost) || cost < 0)
        throw new Error("积分档位无效");
      input.estimatedCredits = cost * (card.candidateCount ?? 1);
      return { input, prepared: { config, configId, compiled, cost } };
    } catch {
      // 未知报价保留为空，禁止将无法读取的积分档位按零元提交。
      return { input, prepared: null };
    }
  };
}

export function requireVideoBoardCardPreflight(
  result: Awaited<ReturnType<ReturnType<typeof createVideoBoardCardPreflight>>>
) {
  const [issue] = videoBoardInputBlockers(result.input);
  if (issue)
    throw new WritingHttpError(
      `生成前预检未通过，${issue.message} 请${issue.action}后再试。`,
      409
    );
  if (!result.prepared)
    throw new WritingHttpError("生成前预检未完成，请重新核对镜头和模型。", 409);
  return result.prepared;
}
