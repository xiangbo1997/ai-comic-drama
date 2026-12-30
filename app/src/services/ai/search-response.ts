import { isAllowlistedInternalUrl, safeFetch } from "@/lib/url-guard";

/** 只有本地定义的错误文案可以写入配置页。 */
export class SearchResponseError extends Error {}

export async function readSearchResponse(
  response: Response,
  limit = 2_097_152
) {
  if (!response.body)
    throw new SearchResponseError("联网搜索响应为空，请检查搜索接口。");
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > limit) {
        await reader.cancel();
        throw new SearchResponseError("联网搜索响应过大，请缩小搜索范围。");
      }
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }
  return Buffer.concat(chunks).toString("utf8");
}

export async function searchHttpFailure(response: Response): Promise<never> {
  await response.body?.cancel().catch(() => {});
  const code = response.status;
  if (code === 429) {
    const retry = response.headers.get("retry-after")?.trim();
    const hint =
      retry && /^\d{1,7}$/u.test(retry)
        ? `，Retry-After ${Number(retry)} 秒`
        : "";
    throw new SearchResponseError(
      `联网搜索被上游限流（HTTP 429）${hint}，请稍后重试。`
    );
  }
  const advice =
    code === 401 || code === 403
      ? "请检查搜索密钥和权限。"
      : "请检查网关地址和模型 ID 后重试。";
  throw new SearchResponseError(`联网搜索请求失败（HTTP ${code}），${advice}`);
}

// chatgpt2api 的 Responses 在已完成的搜索回执中可能省略 annotations。
// 仅在有工具回执时核对正文中的公开网页，不附带网关凭据，不跟随跳转。
export async function checkGatewayLinks(answer: string) {
  const links = [
    ...new Set(answer.match(/https:\/\/[^\s<>"'\]）)，。；、]+/giu) ?? []),
  ].slice(0, 5);
  const sources = await Promise.all(
    links.map(async (raw) => {
      try {
        if (raw.length > 2048) return null;
        const url = new URL(raw.replace(/[.,;:]+$/u, ""));
        if (
          url.username ||
          url.password ||
          url.port ||
          url.protocol !== "https:" ||
          !/^[a-z0-9.-]+\.[a-z]{2,}$/iu.test(url.hostname) ||
          isAllowlistedInternalUrl(url.href)
        )
          return null;
        const response = await safeFetch(url.href, {
          signal: AbortSignal.timeout(6000),
          headers: { Accept: "text/html" },
        });
        if (
          !response.ok ||
          !/^text\/html\b/i.test(response.headers.get("content-type") || "")
        ) {
          await response.body?.cancel();
          return null;
        }
        const html = await readSearchResponse(response, 750_000);
        const title = html
          .match(/<title\b[^>]*>([^<]{1,500})<\/title>/iu)?.[1]
          .trim();
        if (
          !title ||
          /access denied|just a moment|not found|验证码|访问受限/iu.test(title)
        )
          return null;
        return { url: url.href, title };
      } catch {
        return null;
      }
    })
  );
  return sources.filter((s) => s !== null);
}
