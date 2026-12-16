import { minimax2apiInputIssue } from "./minimax2api-settings";
import {
  jimengVideoInputIssue,
  JIMENG_VIDEO_MODELS,
} from "./jimeng-cli-settings";

export function videoBoardGenerationIssue(input: {
  protocol: string;
  model: string;
  duration: number;
  images: number;
  hasStart: boolean;
  hasCharacterSheet?: boolean;
  promptLength?: number;
}): string | null {
  if (!input.images) return "请先选择至少一张已核对的参考图。";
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
  if (input.protocol === "muse2api") {
    if (input.images > 10) return "Muse 最多接收10张图片，起画图也计入。";
    if (input.duration < 1 || input.duration > 10)
      return "当前 Muse 单次生成目标时长为1–10秒，请调整整卡时长。";
    return null;
  }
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
