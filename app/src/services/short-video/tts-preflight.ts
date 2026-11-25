import { getUserTTSConfig } from "@/lib/ai-config";
import { SvError } from "@/lib/short-video/errors";
import { safeFetch } from "@/lib/url-guard";

const unavailable = () =>
  new SvError(
    409,
    "TTS_PREFLIGHT_UNAVAILABLE",
    "暂时无法核验语音模型列表，请检查语音配置及网关；未提交语音合成"
  );

export async function assertTtsReady(
  userId: string,
  configId: string
): Promise<void> {
  const config = await getUserTTSConfig(userId, configId).catch(() => {
    throw unavailable();
  });
  if (!config) throw unavailable();
  // 部分OpenAI兼容语音服务不列出模型；本轮只拦截Grok已确认的名称失配。
  if (config.protocol !== "grok") return;
  let ids: string[];
  try {
    const response = await safeFetch(
      `${config.baseUrl.replace(/\/+$/, "")}/models`,
      {
        method: "GET",
        headers: { Authorization: `Bearer ${config.apiKey}` },
        signal: AbortSignal.timeout(10_000),
      }
    );
    if (!response.ok) throw unavailable();
    const body: unknown = await response.json();
    if (!body || typeof body !== "object") throw unavailable();
    const record = body as Record<string, unknown>;
    const models = record.data ?? record.models;
    if (!Array.isArray(models)) throw unavailable();
    ids = models.flatMap((model) =>
      typeof model === "string"
        ? [model]
        : model && typeof model === "object" && typeof model.id === "string"
          ? [model.id]
          : []
    );
  } catch {
    // 不返回上游正文、密钥或网络异常原文，也不自动重试收费请求。
    throw unavailable();
  }
  if (!ids.includes(config.model)) {
    const candidate = `Console/${config.model}`;
    throw new SvError(
      409,
      "TTS_MODEL_UNAVAILABLE",
      ids.includes(candidate)
        ? `语音模型名称未匹配；网关列有「${candidate}」，请核对权限并重新选择，不会自动替换或提交语音合成`
        : "网关未列出所选语音模型，请核对模型名称及访问权限；未提交语音合成"
    );
  }
}
