import { MUSE_VIDEO_MAX_REFERENCES, museInputIssue } from "./muse2api-settings";
import { CHARACTER_SHEET_INTENT } from "./assets/character-sheet";
import type { VideoBoardCard, VideoBoardReference } from "./video-board";
import { videoBoardDirectionIssue } from "./video-board-direction";
import { minimaxVideoInputIssue } from "./minimax-settings";
import { minimax2apiInputIssue } from "./minimax2api-settings";
import {
  jimengVideoInputIssue,
  JIMENG_VIDEO_MODELS,
} from "./jimeng-cli-settings";
import { museExecutionIssue } from "./muse-task-planner";
import { multiSpeakerTaskIssue } from "./dialogue-contract";

// 同一画板可切换模型。保留用户全部素材，按实际编译结果校验送出的图片。
export const VIDEO_BOARD_MAX_IMAGES = 9;
type VideoBoardModel = { protocol?: string | null; model: string };
function imageLimit({ protocol, model }: VideoBoardModel) {
  if (protocol === "muse2api") return MUSE_VIDEO_MAX_REFERENCES;
  if (protocol === "jimeng-cli")
    return Math.min(
      VIDEO_BOARD_MAX_IMAGES,
      JIMENG_VIDEO_MODELS[model as keyof typeof JIMENG_VIDEO_MODELS]
        ?.maxImages ?? VIDEO_BOARD_MAX_IMAGES
    );
  if (protocol === "minimax2api" && model === "minimax-h3")
    return VIDEO_BOARD_MAX_IMAGES;
  return 1;
}

export function videoBoardInputCheck(
  card: Pick<
    VideoBoardCard,
    | "duration"
    | "muse"
    | "startImageReferenceId"
    | "predecessorCardId"
    | "direction"
    | "generationPlan"
    | "shotSources"
  > & { references?: VideoBoardReference[] },
  compiled: { attachments: VideoBoardReference[]; submissionPrompt?: string },
  config?: VideoBoardModel
) {
  // 自动起画只用于 Muse 拍摄单元。换到其他通道时按该通道自己的起画规则。
  const generatedFrame =
    (!config || config.protocol === "muse2api") &&
    !!card.generationPlan?.shootingUnit &&
    !card.startImageReferenceId &&
    !card.predecessorCardId;
  const hasStart = Boolean(
    generatedFrame || card.startImageReferenceId || card.predecessorCardId
  );
  // 起画图已在编译后的附件中，只有从前卡提取的尾帧会另外占一张。
  const images =
    compiled.attachments.length +
    (card.predecessorCardId || generatedFrame ? 1 : 0);
  const limit = config ? imageLimit(config) : VIDEO_BOARD_MAX_IMAGES;
  const directionIssue = videoBoardDirectionIssue(
    card.direction,
    card.duration,
    card.references ?? compiled.attachments
  );
  if (directionIssue) return { images, limit, hasStart, issue: directionIssue };
  const dialogueIssue = card.direction?.shots
    .map((shot) =>
      multiSpeakerTaskIssue(
        shot.continuityPlan?.dialogueLines ?? [],
        config?.protocol ?? ""
      )
    )
    .find((value) => Boolean(value));
  if (dialogueIssue) return { images, limit, hasStart, issue: dialogueIssue };
  if (config?.protocol === "muse2api" && card.generationPlan) {
    const issue = museExecutionIssue(card, compiled.attachments);
    if (issue) return { images, limit, hasStart, issue };
  }
  const issue =
    card.startImageReferenceId && card.predecessorCardId
      ? "起画图和前卡尾帧只能选一个，请在本卡设置中取消一项。"
      : !config
        ? "请选择可用的视频模型，再生成本卡。"
        : videoBoardGenerationIssue({
            protocol: config.protocol ?? "",
            model: config.model,
            duration: card.duration,
            images,
            hasStart,
            hasVideo: card.muse?.media.some((r) => r.kind === "video"),
            hasCharacterSheet: compiled.attachments.some(
              (reference) => reference.imageLayout === CHARACTER_SHEET_INTENT
            ),
            promptLength: compiled.submissionPrompt?.length,
          });
  return { images, limit, hasStart, issue };
}

export function videoBoardGenerationIssue(input: {
  protocol: string;
  model: string;
  duration: number;
  images: number;
  hasStart: boolean;
  hasCharacterSheet?: boolean;
  hasVideo?: boolean;
  promptLength?: number;
}): string | null {
  if (!input.images && !(input.protocol === "muse2api" && input.hasVideo))
    return "请先选择至少一张已核对的参考图。";
  if (
    input.images > imageLimit(input) &&
    imageLimit(input) > 1 &&
    imageLimit(input) >= VIDEO_BOARD_MAX_IMAGES
  )
    return `本卡最多提交 ${imageLimit(input)} 张图片，请移除 ${input.images - imageLimit(input)} 张图片或拆分卡片。`;
  if (input.protocol === "jimeng-cli") {
    if (input.hasStart)
      return "即梦直出通道只接收普通参考图，请将画面来源改为按参考素材构图。";
    const issue = jimengVideoInputIssue(input);
    if (issue) return issue;
    const limit =
      JIMENG_VIDEO_MODELS[input.model as keyof typeof JIMENG_VIDEO_MODELS]
        .maxPrompt;
    if (input.promptLength && input.promptLength > limit)
      return `正文与图片用途说明合计超出此即梦模型的${limit}字限制，请精简本卡提示词或参考图。`;
    return null;
  }
  if (input.protocol === "minimax2api") return minimax2apiInputIssue(input);
  if (input.protocol === "minimax" && input.hasStart && input.images === 1)
    return minimaxVideoInputIssue(input);
  if (input.protocol === "muse2api")
    return museInputIssue(input.duration, input.images);
  if (input.hasCharacterSheet)
    return "此通道只接收起画图。请选择支持角色参考的即梦直出、Muse 或 MiniMax H3 通道。";
  if (input.images > 1)
    return "此通道当前仅支持单张起画图，请换 Muse 或明确移除其他图片引用。";
  if (!input.hasStart)
    return "请将一张参考图设为起画图，或选择 Muse 多图模式。";
  if (
    /seedance/i.test(input.model) &&
    (input.duration < 4 || input.duration > 10)
  )
    return "当前 Seedance 起画图模式支持4–10秒。";
  if (input.duration > 15) return "当前起画图通道最多支持15秒，请拆分卡片。";
  return null;
}
export function videoBoardFailureStatus(
  message: string,
  submitted: boolean
): "FAILED" | "UNKNOWN" {
  if (/任务已结束（(?:failed|error|canceled|cancelled)）/u.test(message))
    return "FAILED";
  if (submitted) return "UNKNOWN";
  if (
    /HTTP (400|401|402|403|404|413|422|429)\b|任务已结束（(?:failed|error|canceled|cancelled)）|不足|未通过|无权|已撤|不支持|不存在|请先|请选择|无法读取/u.test(
      message
    )
  )
    return "FAILED";
  if (
    submitted ||
    /结果需核对|未取得任务|任务 ID|超时|timeout|network|fetch failed|连接/u.test(
      message
    )
  )
    return "UNKNOWN";
  return "FAILED";
}
