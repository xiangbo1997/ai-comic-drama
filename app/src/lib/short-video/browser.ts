import { z } from "zod";
import { RequestZ, VersionZ } from "./contracts";
export const BROWSER_CONNECTOR = "douyin-browser-v1";
export const BROWSER_DRIVER_VERSION = "douyin-web-20261124-v1";
export const browserEnabled = () =>
  process.env.SHORT_VIDEO_BROWSER_ENABLED === "true";
export const browserAutoEnabled = () =>
  browserEnabled() &&
  process.env.SHORT_VIDEO_BROWSER_PUBLISH_ENABLED === "true";
export const browserCapability = {
  platform: "DOUYIN" as const,
  connectorId: BROWSER_CONNECTOR,
  discovery: "MANUAL" as const,
  publish: "EXPERIMENTAL" as const,
  metrics: "MANUAL" as const,
  mode: "BROWSER" as const,
  supportsSubmissionLookup: true,
  supportsIdempotencyKey: false,
  verifiedAt: null,
  reason:
    "浏览器发布通道：需本人扫码、上传草稿验证和单独启用；尚未完成真实账号投稿验收，不代表官方API授权",
};
export const BrowserStartZ = RequestZ.extend({
  displayName: z.string().trim().min(1).max(100),
  consent: z.literal(true),
}).strict();
export const BrowserActionZ = VersionZ.extend({
  action: z.enum([
    "refresh_login",
    "check",
    "revoke",
    "enable_auto",
    "disable_auto",
  ]),
  acceptBrowserPublishing: z.boolean().optional(),
})
  .strict()
  .superRefine((v, ctx) => {
    if (v.action === "enable_auto" && !v.acceptBrowserPublishing)
      ctx.addIssue({ code: "custom", message: "请明确同意使用浏览器自动发布" });
  });
export const BrowserProbeZ = VersionZ.extend({
  artifactId: z.string().min(1).max(100),
  consentSaveDraft: z.literal(true),
}).strict();
export const BrowserVerificationViewZ = z
  .object({
    smsSelectable: z.boolean(),
    canRequestCode: z.boolean(),
    canSubmitCode: z.boolean(),
  })
  .strict();
export type BrowserVerificationView = z.infer<typeof BrowserVerificationViewZ>;
export const BrowserVerificationZ = VersionZ.extend({
  action: z.enum(["start_sms", "request_sms", "submit_sms"]),
  code: z
    .string()
    .regex(/^\d{4,8}$/, "请输入4至8位短信验证码")
    .optional(),
})
  .strict()
  .superRefine((v, ctx) => {
    if ((v.action === "submit_sms") !== !!v.code)
      ctx.addIssue({
        code: "custom",
        message: "仅提交短信验证时填写验证码",
        path: ["code"],
      });
  });
export type BrowserVerificationAction = Pick<
  z.infer<typeof BrowserVerificationZ>,
  "action" | "code"
>;
export function safeCreatorUrl(raw: string) {
  try {
    const u = new URL(raw);
    return (
      u.protocol === "https:" &&
      !u.username &&
      !u.password &&
      !u.port &&
      (u.hostname === "douyin.com" || u.hostname.endsWith(".douyin.com"))
    );
  } catch {
    return false;
  }
}
export type BrowserIdentity = { id: string; name: string };
const identityZ = z.object({
  uid: z.union([z.string(), z.number()]).optional(),
  user_id: z.union([z.string(), z.number()]).optional(),
  nickname: z.string().optional(),
  nick_name: z.string().optional(),
  user_profile: z.object({ nick_name: z.string().optional() }).optional(),
});
export function parseIdentityResponse(text: string): BrowserIdentity | null {
  if (Buffer.byteLength(text) > 1048576) return null;
  try {
    // Node22保留数字原文，避免64位账号ID先经JS浮点解析后失真。
    return parseIdentity(
      JSON.parse(text, (key, value, context?: { source?: string }) =>
        ["uid", "user_id"].includes(key) && typeof value === "number"
          ? (context?.source ?? value)
          : value
      )
    );
  } catch {
    return null;
  }
}
export function parseIdentity(raw: unknown): BrowserIdentity | null {
  if (!raw || typeof raw !== "object") return null;
  const outer = raw as Record<string, unknown>;
  const data = (
    outer.data && typeof outer.data === "object" ? outer.data : outer
  ) as Record<string, unknown>;
  if (
    [
      outer.status_code,
      outer.error_code,
      data.status_code,
      data.error_code,
    ].some((code) => code !== undefined && code !== 0)
  )
    return null;
  const parsed = identityZ.safeParse(data.user ?? data.user_info ?? data);
  if (!parsed.success) return null;
  const id = String(parsed.data.uid ?? parsed.data.user_id ?? "");
  if (
    [parsed.data.uid, parsed.data.user_id].some(
      (v) => typeof v === "number" && !Number.isSafeInteger(v)
    )
  )
    return null;
  const name =
    parsed.data.nickname ||
    parsed.data.nick_name ||
    parsed.data.user_profile?.nick_name;
  return /^\d{3,40}$/.test(id) && name
    ? { id, name: name.slice(0, 100) }
    : null;
}
export type BrowserSubmission =
  | { status: "accepted"; postId: string }
  | { status: "rejected" | "unknown" };
export function parseSubmission(raw: unknown): BrowserSubmission {
  if (!raw || typeof raw !== "object") return { status: "unknown" };
  const r = raw as Record<string, unknown>;
  const code = r.status_code ?? r.code;
  if (typeof code === "number" && code !== 0) return { status: "rejected" };
  const data = r.data as Record<string, unknown> | undefined;
  const aweme = (data?.aweme || data) as Record<string, unknown> | undefined;
  const id = String(aweme?.aweme_id ?? aweme?.item_id ?? "");
  return code === 0 && /^\d{5,40}$/.test(id)
    ? { status: "accepted", postId: id }
    : { status: "unknown" };
}
export function mayPublish(s: {
  status: string;
  verifiedDriverVersion: string | null;
  validatedAt: Date | string | null;
  automationAllowedAt: Date | string | null;
  revokedAt: Date | string | null;
}) {
  return (
    s.status === "CONNECTED" &&
    s.verifiedDriverVersion === BROWSER_DRIVER_VERSION &&
    !!s.validatedAt &&
    !!s.automationAllowedAt &&
    !s.revokedAt
  );
}
