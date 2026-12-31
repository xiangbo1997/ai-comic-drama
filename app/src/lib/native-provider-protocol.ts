/**
 * 只能用自家接口的预置服务商 → 协议。
 *
 * 设置页曾把这些服务商默认存成 "openai"，生成时会按 OpenAI 格式请求它们的
 * 官方地址并失败。没有填自定义地址时，官方地址只认自家协议，可以安全纠正；
 * 填了自定义地址的可能是兼容 OpenAI 的中转，保留用户选择。
 */
const NATIVE_PROTOCOLS: Record<string, string> = {
  volcengine: "volcengine",
  elevenlabs: "elevenlabs",
  "fish-audio": "fish-audio",
  runway: "runway",
  luma: "luma",
  minimax: "minimax",
  kling: "kling",
  fal: "fal",
  replicate: "replicate",
};

export const nativeProviderProtocol = (slug?: string | null) =>
  slug ? NATIVE_PROTOCOLS[slug] : undefined;

export function resolveProviderProtocol(config: {
  apiProtocol?: string | null;
  customBaseUrl?: string | null;
  provider: { slug?: string | null; apiProtocol?: string | null };
}): string {
  const native = nativeProviderProtocol(config.provider.slug);
  const stored = config.apiProtocol || config.provider.apiProtocol || "";
  if (native && (!stored || (stored === "openai" && !config.customBaseUrl)))
    return native;
  return stored;
}
