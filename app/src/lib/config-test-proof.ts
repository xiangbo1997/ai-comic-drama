import { createHmac, timingSafeEqual } from "node:crypto";

/**
 * 连接测试通过后的短时凭证。
 *
 * 用户通常先测试再保存。保存时如果把测试结果清掉，就得再测一次，
 * 图片模型还会多产生一次调用。凭证绑定账号和全部连接参数，
 * 改动任意一项都会失效，客户端不能自己声称测试通过。
 */
export type TestedConfig = {
  userId: string;
  providerId: string;
  apiKey: string;
  baseUrl: string | null | undefined;
  apiProtocol: string | null | undefined;
  model: string | null | undefined;
  extraConfig: Record<string, unknown> | null | undefined;
};

const VALID_MS = 30 * 60_000;

function sign(config: TestedConfig, expiresAt: number) {
  const secret = process.env.NEXTAUTH_SECRET;
  if (!secret) return null;
  return createHmac("sha256", secret)
    .update(
      JSON.stringify([
        "ai-config-test-v1",
        expiresAt,
        config.userId,
        config.providerId,
        config.apiKey,
        (config.baseUrl ?? "").trim().replace(/\/+$/u, ""),
        config.apiProtocol ?? "",
        config.model ?? "",
        Object.entries(config.extraConfig ?? {})
          .filter(([, value]) => value !== undefined && value !== "")
          .sort(([a], [b]) => (a < b ? -1 : 1)),
      ])
    )
    .digest();
}

export function issueTestProof(config: TestedConfig, now = Date.now()) {
  const expiresAt = now + VALID_MS;
  const digest = sign(config, expiresAt);
  return digest ? `${expiresAt}.${digest.toString("hex")}` : undefined;
}

export function verifyTestProof(
  proof: unknown,
  config: TestedConfig,
  now = Date.now()
) {
  if (typeof proof !== "string") return false;
  const match = /^(\d{13})\.([0-9a-f]{64})$/u.exec(proof);
  if (!match || Number(match[1]) < now) return false;
  const digest = sign(config, Number(match[1]));
  return !!digest && timingSafeEqual(digest, Buffer.from(match[2], "hex"));
}
