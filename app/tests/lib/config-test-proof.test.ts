import { afterEach, beforeEach, expect, it, vi } from "vitest";
import {
  issueTestProof,
  verifyTestProof,
  type TestedConfig,
} from "@/lib/config-test-proof";

const config: TestedConfig = {
  userId: "u",
  providerId: "p",
  apiKey: "key",
  baseUrl: "https://gateway.example/v1",
  apiProtocol: "openai",
  model: "m",
  extraConfig: null,
};
beforeEach(() => vi.stubEnv("NEXTAUTH_SECRET", "test"));
afterEach(() => vi.unstubAllEnvs());

it("保存内容和测试内容一致时沿用结果，任何一项变化都失效", () => {
  const proof = issueTestProof(config);
  expect(verifyTestProof(proof, config)).toBe(true);
  expect(
    verifyTestProof(proof, {
      ...config,
      baseUrl: config.baseUrl + "/",
      extraConfig: { appId: "" },
    })
  ).toBe(true);
  for (const change of [
    { userId: "other" },
    { providerId: "other" },
    { apiKey: "other" },
    { baseUrl: "https://other.example/v1" },
    { apiProtocol: "grok" },
    { model: "other" },
    { extraConfig: { appId: "1" } },
  ])
    expect(verifyTestProof(proof, { ...config, ...change })).toBe(false);
});

it("过期、伪造和缺少签名密钥时不通过", () => {
  const proof = issueTestProof(config, 1_800_000_000_000)!;
  expect(verifyTestProof(proof, config, 1_800_000_000_000)).toBe(true);
  expect(verifyTestProof(proof, config, 1_800_003_600_000)).toBe(false);
  expect(
    verifyTestProof(`${Date.now() + 9999}.${"0".repeat(64)}`, config)
  ).toBe(false);
  expect(verifyTestProof(true, config)).toBe(false);
  vi.stubEnv("NEXTAUTH_SECRET", "");
  expect(issueTestProof(config)).toBeUndefined();
});
