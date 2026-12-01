/** 两个已知入口共用异步视频协议；其他网关必须显式选择，避免按模型名猜错协议。 */
export function usesAsyncVideoApi(config?: {
  baseUrl?: string | null;
  extraConfig?: Record<string, string> | null;
}): boolean {
  if (config?.extraConfig?.videoApiMode === "async-generations") return true;
  try {
    return ["vapi.chuangxiangai.asia", "cn-vapi.chuangxiangai.asia"].includes(
      new URL(config?.baseUrl || "").hostname.toLowerCase()
    );
  } catch {
    return false;
  }
}

export function asyncVideoApiBase(baseUrl: string): string {
  const url = new URL(baseUrl);
  if (url.username || url.password || url.search || url.hash) {
    throw new Error("视频 Base URL 不能包含用户名、密码、查询参数或片段");
  }
  const base = baseUrl.replace(/\/+$/, "");
  return /\/v1$/i.test(base) ? base : `${base}/v1`;
}

export const ASYNC_VIDEO_TIMEOUT_MS = 900_000;
