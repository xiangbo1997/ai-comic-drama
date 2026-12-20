import { safeFetch } from "@/lib/url-guard";
import { asyncVideoApiBase } from "@/lib/async-video-settings";
import type { TestResult } from "./connectivity-test-types";

/** 视频设置测试仅检查原 Key 的模型登记，不能把视频模型送到聊天接口。 */
export async function testAsyncVideoModelListing(
  apiKey: string,
  baseUrl: string,
  modelId?: string | null,
  acceptedModelIds?: readonly string[]
): Promise<TestResult> {
  const response = await safeFetch(`${asyncVideoApiBase(baseUrl)}/models`, {
    method: "GET",
    headers: { Authorization: `Bearer ${apiKey}` },
    redirect: "error",
    signal: AbortSignal.timeout(20_000),
  });
  if (!response.ok) {
    await response.body?.cancel();
    return {
      success: false,
      errorType: [401, 403].includes(response.status) ? "auth" : "network",
      message: `视频模型列表检查失败（HTTP ${response.status}）；未提交付费视频任务`,
      suggestion: "请检查视频分组 API Key、模型权限和 Base URL",
    };
  }
  let body: unknown;
  try {
    body = await response.json();
  } catch {
    return {
      success: false,
      errorType: "config",
      message: "视频模型列表未返回有效 JSON；未提交付费视频任务",
    };
  }
  const record =
    body && typeof body === "object" ? (body as Record<string, unknown>) : {};
  const models = record.data ?? record.models;
  if (!Array.isArray(models))
    return {
      success: false,
      errorType: "config",
      message: "视频模型列表格式不正确；未提交付费视频任务",
    };
  const ids = models.flatMap((model) =>
    typeof model === "string"
      ? [model]
      : model && typeof model.id === "string"
        ? [model.id]
        : []
  );
  const expected = acceptedModelIds?.length
    ? acceptedModelIds
    : modelId
      ? [modelId]
      : [];
  if (expected.length && !expected.some((id) => ids.includes(id)))
    return {
      success: false,
      errorType: "model",
      message: `视频模型列表未登记「${modelId || expected.join(" / ")}」；未提交付费视频任务`,
      suggestion: "请刷新原 Key 可调用的模型并核对完整模型名",
    };
  return {
    success: true,
    message: `${modelId ? `视频模型「${modelId}」已登记，` : ""}鉴权及列表连接成功；未验证生成权限、余额或成片，未提交付费视频任务`,
  };
}
