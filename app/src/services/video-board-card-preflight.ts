import { quoteStartFrame } from "./director-first-frame";
import { prepareDirectorCard } from "@/lib/director-preparation";
import {
  compileMuseTaskPrompt,
  museShotLines,
  museUnitMaxSeconds,
  museUnitPromptLimit,
  planMuseGeneration,
} from "@/lib/muse-task-planner";
import {
  compilePilotExecution,
  type MusePilotEvidence,
} from "@/lib/muse-v2-execution";
import { readMusePilotEvidence } from "./muse-v2-pilot-evidence";
import { getUserVideoConfig } from "@/lib/ai-config";
import { prisma } from "@/lib/prisma";
import { getVideoTierCosts } from "@/lib/system-config";
import type { VideoBoardCard } from "@/lib/video-board";
import {
  continuityBlockers,
  continuityGates,
  type ContinuityGate,
} from "@/lib/video-board-continuity";
import { shotWordingNotes } from "@/lib/shot-wording";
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
import { isMuseV2PilotCard } from "@/lib/muse-v2-card-adapter";

/** 同次预检或提交只读取一次相同模型和积分档位。密钥只在本次请求内供生成使用。 */
export function createVideoBoardCardPreflight(
  userId: string,
  cards: readonly VideoBoardCard[],
  defaultConfigId?: string,
  projectId?: string,
  selectedCards: readonly VideoBoardCard[] = cards,
  acceptPending = false
) {
  // 按原顺序保留未选中的前镜作为证据，阻断理由只归属实际受影响的卡。
  let evidence: ReturnType<typeof readMusePilotEvidence> | undefined;
  const continuity = continuityBlockers(cards, true, acceptPending);
  const accepted = acceptPending
    ? continuityGates(cards)
    : new Map<string, ContinuityGate>();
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
    original: VideoBoardCard,
    referenceIssues: string[] = []
  ) {
    const { card, changes } = prepareDirectorCard(original);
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
    let pilotEvidence: MusePilotEvidence | undefined;
    let seconds = card.duration;
    try {
      if (
        changes.length &&
        original.generationPlan &&
        config.protocol === "muse2api"
      ) {
        // 先确认旧正文确实由原编排产生，禁止替换人工改过的提示词。
        compileVideoBoardCardPrompt(original, config.protocol);
        card.generationPlan = planMuseGeneration(card);
        if (card.generationPlan?.tasks.length !== 1)
          throw Error("需要重新核对分段。");
        if (!card.promptEdited)
          card.prompt = compileMuseTaskPrompt(
            card,
            card.generationPlan.tasks[0]
          );
      }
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
    // 逐镜对白和定妆复核以导演稿为依据。没有导演稿，或作者已确认依据不足时，按卡片正文生成。
    const verifyPlan =
      card.direction?.shots.some((shot) => shot.continuityPlan) &&
      !accepted.get(card.id)?.pending.length;
    if (
      config.protocol === "muse2api" &&
      isMuseV2PilotCard(card) &&
      verifyPlan
    ) {
      try {
        const verified = projectId
          ? await (evidence ??= readMusePilotEvidence(
              userId,
              projectId,
              selectedCards
            ))
          : undefined;
        if (
          !verified ||
          card.shotSources?.some(
            (s) => !verified.scriptDialogueByShot[s.shotId]
          )
        ) {
          input.inputIssues.push("未能核实本镜对应的剧本版本和原始对白。");
        } else if (compiled) {
          const attached = new Set(compiled.attachments.map((r) => r.mediaId));
          pilotEvidence = {
            scriptDialogueByShot: Object.fromEntries(
              card.shotSources!.map((s) => [
                s.shotId,
                verified.scriptDialogueByShot[s.shotId],
              ])
            ),
            sheetMediaIds: [...verified.verifiedSheetMediaIds]
              .filter((id) => attached.has(id))
              .sort(),
          };
          const execution = compilePilotExecution(
            card,
            compiled,
            pilotEvidence
          );
          const museV2 = execution.result;
          input.museV2 = museV2;
          seconds = execution.seconds ?? card.duration;
          if (execution.submissionPrompt)
            compiled.submissionPrompt = execution.submissionPrompt;
          if (!museV2?.formalEligible) {
            const issue =
              museV2?.checks.find((c) => c.status === "FAIL") ??
              museV2?.checks.find((c) => c.status === "PENDING");
            input.inputIssues.push(
              issue?.reason ?? "导演分镜或关键素材不完整，无法完成 Muse 复核。"
            );
          }
        }
      } catch {
        input.inputIssues.push(
          "剧本或定妆图版本未能核实，请在对话中重新报价。"
        );
      }
    }
    input.inputIssues = [...new Set(input.inputIssues)];
    if (compiled) {
      const shots = card.direction?.shots ?? [];
      const notes = shotWordingNotes(compiled.submissionPrompt, {
        shots: shots.length,
        seconds,
        spoken: shots.some((shot) => museShotLines(shot, "").length > 0),
      });
      if (notes.length) input.wordingNotes = notes;
    }

    if (!compiled || (!input.references && !input.hasPredecessor))
      return { input, prepared: null };

    // 普通参考图、起画图和前卡尾帧的可用性由实际通道决定。
    if (pilotEvidence) input.museRequestSeconds = seconds;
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

    if (
      config.protocol === "muse2api" &&
      card.predecessorCardId &&
      cards.find((c) => c.id === card.predecessorCardId)?.predecessorCardId
    ) {
      input.capabilityIssue =
        "连续接戏最多使用一次尾帧。请换机位，用定妆和场景图重新起画。";
      return { input, prepared: null };
    }
    if (card.generationPlan?.shootingUnit && config.protocol === "muse2api") {
      if (
        seconds > museUnitMaxSeconds(card) ||
        seconds < 4 ||
        compiled.submissionPrompt.length > museUnitPromptLimit(card)
      ) {
        input.capabilityIssue = `这一段要在 4 到 ${museUnitMaxSeconds(card)} 秒之间，文字不超过 ${museUnitPromptLimit(card)} 字。`;
        return { input, prepared: null };
      }
      if (!card.startImageReferenceId && !card.predecessorCardId) {
        try {
          input.framePlan = await quoteStartFrame(
            userId,
            card,
            compiled.attachments
          );
        } catch {
          input.capabilityIssue =
            "无法核定起画图，请检查图像模型、参考图容量和单候选设置，或选择已确认的起画图。";
          return { input, prepared: null };
        }
      }
    }
    try {
      prices ??= getVideoTierCosts();
      const cost =
        (input.framePlan?.cost ?? 0) +
        estimateVideoCost(
          seconds,
          getVideoModelCapability(config.protocol ?? "", config.model),
          await prices
        );
      if (!Number.isSafeInteger(cost) || cost < 0)
        throw new Error("积分档位无效");
      input.estimatedCredits = cost * (card.candidateCount ?? 1);
      return {
        input,
        prepared: {
          card,
          framePlan: input.framePlan,
          changes,
          config,
          configId,
          compiled,
          cost,
          pilotEvidence,
          seconds,
        },
      };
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
  if (issue) throw new WritingHttpError(`还不能拍。${issue.message}`, 409);
  if (!result.prepared)
    throw new WritingHttpError("开拍前的检查没做完，请刷新页面再试一次。", 409);
  return result.prepared;
}
