/** 2026-12-09 官方 CLI model describe 回读；仅开放已核实的两个视频模型。 */
export const JIMENG_VIDEO_MODELS = {
  "seedance2.0_fast_vision": { maxDuration: 15, maxImages: 9, maxPrompt: 5000 },
  "Seedance_2.5_flash": { maxDuration: 30, maxImages: 10, maxPrompt: 15000 },
} as const;

export const JIMENG_VIDEO_TIMEOUT_MS = 15 * 60_000;

export function jimengCliAccessIssue(userId?: string): string | null {
  const owner =
    process.env.JIMENG_CLI_OWNER_USER_ID?.trim() ||
    process.env.PLATFORM_FALLBACK_USER_ID?.trim();
  if (!owner) return "请先由管理员绑定即梦服务器授权账号。";
  if (!userId || userId !== owner)
    return "当前配置所属账号未获授权使用此服务器的即梦登录态。";
  return null;
}

export function jimengVideoInputIssue(input: {
  model: string;
  duration: number;
  images: number;
  resolution?: string;
}): string | null {
  const model =
    JIMENG_VIDEO_MODELS[input.model as keyof typeof JIMENG_VIDEO_MODELS];
  if (!model)
    return "此即梦模型参数尚未核实，请选择 Seedance 2.0 Fast 或 2.5 Flash。";
  if (!Number.isInteger(input.duration)) return "即梦视频时长必须为整数秒。";
  if (input.duration < 4 || input.duration > model.maxDuration)
    return `此即梦模型支持4–${model.maxDuration}秒，请调整片段时长。`;
  if (input.images > model.maxImages)
    return `此即梦模型最多接收${model.maxImages}张参考图。`;
  if (input.resolution && !["480p", "720p"].includes(input.resolution))
    return "此即梦通道支持480p或720p，请调整分辨率。";
  return null;
}
