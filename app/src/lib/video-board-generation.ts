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
    | "promptEdited"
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
      ? "开场画面和“接着上一段拍”只能选一个，请在“怎么拍”里去掉一个。"
      : !config
        ? "请先选一个视频模型，还没有的话去模型配置里加。"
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
    return "请先放上至少一张人物或场景的图。";
  if (
    input.images > imageLimit(input) &&
    imageLimit(input) > 1 &&
    imageLimit(input) >= VIDEO_BOARD_MAX_IMAGES
  )
    return `这一段最多发 ${imageLimit(input)} 张图，请去掉 ${input.images - imageLimit(input)} 张。`;
  if (input.protocol === "jimeng-cli") {
    if (input.hasStart)
      return "即梦只照参考图来构图，不收开场画面。请在“怎么拍”里把开场画面改回不指定。";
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
    return "这个视频模型只收开场画面，用不了人物拼图。请换支持多张参考图的模型，比如即梦、Muse 或 MiniMax H3。";
  if (input.images > 1)
    return "这个视频模型一次只收一张图。请只留一张，或者换支持多张参考图的模型。";
  if (!input.hasStart)
    return "请在“怎么拍”里选一张图当开场画面，或者换支持多张参考图的模型。";
  if (
    /seedance/i.test(input.model) &&
    (input.duration < 4 || input.duration > 10)
  )
    return "这个视频模型一段只能拍 4 到 10 秒，请改一下时长。";
  if (input.duration > 15)
    return "这个视频模型一段最多拍 15 秒，请把这一段改短。";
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
