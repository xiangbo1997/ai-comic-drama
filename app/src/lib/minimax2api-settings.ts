/** 本机Minimax2API网关目录范围；与官方MiniMax协议分开。 */
export const MINIMAX2API_MODELS = [
  "minimax-h3-max",
  "minimax-h3",
  "minimax-hailuo-2-3",
] as const;
export const MINIMAX2API_TIMEOUT_MS = 1_800_000;
export function minimax2apiInputIssue(input: {
  model: string;
  duration?: number;
  images: number;
  hasStart: boolean;
}): string | null {
  if (!(MINIMAX2API_MODELS as readonly string[]).includes(input.model))
    return "MiniMax2API请选择 H3 Max、H3 或 Hailuo 2.3 模型。";
  if (
    input.model === "minimax-hailuo-2-3" &&
    input.duration !== undefined &&
    ![6, 10].includes(input.duration)
  )
    return "Hailuo 2.3支持6或10秒，1080P仅支持6秒。";
  if (
    input.duration !== undefined &&
    (!Number.isInteger(input.duration) ||
      input.duration < 5 ||
      input.duration > 15)
  )
    return "MiniMax2API 单次支持5–15整数秒，请调整本卡时长。";
  if (
    ["minimax-h3-max", "minimax-hailuo-2-3"].includes(input.model) &&
    input.images &&
    (!input.hasStart || input.images > 1)
  )
    return "H3 Max与Hailuo 2.3仅支持单张起画图；普通参考图请改用 H3，首尾帧请使用逐镜入口。";
  if (input.images > 10)
    return "当前 MiniMax2API 集成最多接收10张图片，请减少参考图。";
  return null;
}
