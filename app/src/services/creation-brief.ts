import { z } from "zod";
import { CreationBriefZ } from "@/lib/creation-agent";
import { WritingSettingsZ } from "@/lib/screenplay/contracts";

// 已写完的剧本沿用剧本工作区规格，不改变新建创作任务的集数和时长限制。
export const ScreenplayRunBriefZ = CreationBriefZ.extend({
  episodeCount: z.number().int().min(1).max(100),
  seconds: z.number().int().min(10).max(600),
});

// 只整理模型返回的草稿。手动提交、任务入库和回读仍用原有的严格校验。
export function parseModelBrief(
  candidate: Record<string, unknown>,
  finishedSingle = false
) {
  const schema = finishedSingle
    ? ScreenplayRunBriefZ.extend({ episodeCount: z.literal(1).default(1) })
    : CreationBriefZ;
  const draft = schema.safeParse(candidate);
  if (draft.success) return draft;
  const issues = draft.error.issues;
  if (
    issues.length !== 1 ||
    issues[0].code !== "too_big" ||
    issues[0].path[0] !== "style" ||
    typeof candidate.style !== "string" ||
    typeof candidate.requirements !== "string"
  )
    return {
      success: false as const,
      message:
        "主 Agent 未能整理出有效的创作要求。请核对集数、时长和故事设定后重试。",
    };

  const detail = candidate.style.trim();
  const original = candidate.requirements.trim();
  const requirements = original.includes(detail)
    ? original
    : original + "\n\n风格说明：" + detail;
  // 剧本工作区的要求和风格名比建稿接口短，避免交接时丢掉追加的说明。
  const prefix = detail.slice(0, 50).replace(/[\uD800-\uDBFF]$/u, "");
  const style = prefix.split(/[，,。；;\n]/u, 1)[0].trim() || prefix;
  if (WritingSettingsZ.shape.requirements.safeParse(requirements).success) {
    const updated = schema.safeParse({
      ...candidate,
      style,
      requirements,
    });
    if (updated.success) return updated;
  }
  return {
    success: false as const,
    message: "完整风格说明无法写入创作要求。请精简风格说明后重试。",
  };
}

export function legacyStyleFailure(text?: string) {
  if (!text?.startsWith("[")) return false;
  try {
    const issues = JSON.parse(text);
    return (
      Array.isArray(issues) &&
      issues.length === 1 &&
      issues[0]?.code === "too_big" &&
      issues[0].maximum === 100 &&
      Array.isArray(issues[0].path) &&
      issues[0].path.length === 1 &&
      issues[0].path[0] === "style"
    );
  } catch {
    return false;
  }
}
