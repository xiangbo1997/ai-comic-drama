import { fetchWithError } from "./base";

type SubmitInit = Parameters<typeof fetchWithError>[1];

/**
 * 官方视频接口的提交。错误写成“HTTP 状态码”，供画板判断能否安全重试；
 * 5xx 时上游可能已经受理，标明结果需核对。上游可能原样带回提交内容，
 * 图片数据不能进入日志和页面。
 */
export async function submitNativeVideo(
  url: string,
  init: SubmitInit,
  provider: string
): Promise<Response> {
  try {
    return await fetchWithError(
      url,
      init,
      `${provider} 视频提交失败，HTTP`,
      "submit"
    );
  } catch (error) {
    if (error instanceof Error)
      error.message = error.message
        .replace(/data:image\/[^"\s]+/g, "[图片]")
        .replace(/HTTP: (\d{3})/, (_, status: string) =>
          status.startsWith("5")
            ? `HTTP ${status}，结果需核对`
            : `HTTP ${status}`
        )
        .slice(0, 300);
    throw error;
  }
}
