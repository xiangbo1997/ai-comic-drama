import type { Capability, ShortVideoConnector } from "./contracts";
import { browserEnabled, browserCapability } from "@/lib/short-video/browser";
// 能力展示不触发数据库或浏览器初始化，默认关闭时保持原人工流程。
const douyinBrowserConnector: ShortVideoConnector = {
  capability: browserCapability,
  validate: async (...args) =>
    (await import("../browser/connector")).douyinBrowserConnector.validate!(
      ...args
    ),
  submit: async (...args) =>
    (await import("../browser/connector")).douyinBrowserConnector.submit!(
      ...args
    ),
  reconcile: async (...args) =>
    (await import("../browser/connector")).douyinBrowserConnector.reconcile!(
      ...args
    ),
};
// 浏览器通道明确标注EXPERIMENTAL；逐账号草稿验证与本人启用，不冒充官方VERIFIED。
export const productionConnectors: readonly ShortVideoConnector[] = [
  douyinBrowserConnector,
];
export function capabilities(): Capability[] {
  return (["DOUYIN", "KUAISHOU", "XIAOHONGSHU"] as const).map(
    (platform) =>
      productionConnectors.find(
        (c) =>
          c.capability.platform === platform &&
          (c.capability.mode !== "BROWSER" || browserEnabled())
      )?.capability ?? {
        platform,
        connectorId: `${platform.toLowerCase()}-manual`,
        discovery: "MANUAL",
        publish: "MANUAL",
        metrics: "MANUAL",
        mode: "MANUAL",
        supportsSubmissionLookup: false,
        supportsIdempotencyKey: false,
        verifiedAt: null,
        reason:
          "BLOCKED：尚无已核验的应用权限、授权账号和真实接入证据；可手动导入与人工发布",
      }
  );
}
