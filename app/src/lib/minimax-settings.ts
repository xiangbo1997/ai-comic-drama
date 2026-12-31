/** MiniMax 官方视频接口的模型范围；自建网关见 minimax2api-settings。 */
const range = (from: number, to: number) =>
  Array.from({ length: to - from + 1 }, (_, index) => from + index);

export const MINIMAX_VIDEO_MODELS: Record<
  string,
  {
    api: "v1" | "v2";
    durations: readonly number[];
    lastFrame: boolean;
  }
> = {
  "MiniMax-Hailuo-2.3": { api: "v1", durations: [6, 10], lastFrame: false },
  "MiniMax-Hailuo-2.3-Fast": {
    api: "v1",
    durations: [6, 10],
    lastFrame: false,
  },
  "MiniMax-Hailuo-02": { api: "v1", durations: [6, 10], lastFrame: true },
  "MiniMax-H3": { api: "v2", durations: range(4, 15), lastFrame: true },
  "MiniMax-H3-Highspeed": {
    api: "v2",
    durations: range(4, 15),
    lastFrame: true,
  },
};
export const MINIMAX_DEFAULT_MODEL = "MiniMax-Hailuo-2.3";
export const LUMA_DURATIONS = [5, 9] as const;
/** 官方视频排队加生成可能超过默认的 5 分钟。 */
export const NATIVE_VIDEO_TIMEOUT_MS = 900_000;

export function minimaxVideoInputIssue(input: {
  model: string;
  duration: number;
}): string | null {
  const model = MINIMAX_VIDEO_MODELS[input.model];
  if (!model)
    return "请在模型设置中选择 MiniMax 的 Hailuo 2.3、Hailuo 02 或 H3 模型。";
  if (input.duration > model.durations[model.durations.length - 1])
    return `当前 MiniMax 模型单次最多支持 ${model.durations.at(-1)} 秒，请拆分卡片。`;
  return null;
}
