import type { QualityReview } from "./video-quality";
import type { VideoBoardCard } from "./video-board";

/** 逐镜人工核对项。它们记录实测结果，不会覆盖导演预期状态。 */
export const shotChecks = [
  { key: "identity", title: "人物身份" },
  { key: "face", title: "脸型是否稳定" },
  { key: "costume", title: "服装造型" },
  { key: "location", title: "场景与光线" },
  { key: "position", title: "站位、视线与轴线" },
  { key: "acting", title: "表演与动作" },
  { key: "hands", title: "手部与交接" },
  { key: "prop", title: "道具状态" },
  { key: "dialogue", title: "台词完整或应无对白" },
  { key: "speaker", title: "说话人归属" },
  { key: "sound", title: "声音质量" },
  { key: "lipSync", title: "口型同步" },
  { key: "continuity", title: "前后连戏" },
] as const;

export type ShotCheckKey = (typeof shotChecks)[number]["key"];
export type ShotCheck = { key: ShotCheckKey; pass: boolean };
export type ObservedShot = {
  shotId: string;
  startMs: number;
  endMs: number;
  stateBefore: string;
  stateAfter: string;
  checks: ShotCheck[];
};
export type QualityPlanShot = {
  shotId: string;
  startMs: number;
  endMs: number;
  sourceStartMs?: number;
  sourceEndMs?: number;
};
export type QualityPlan = {
  version: 1;
  cardId: string;
  cardVersion: number;
  durationMs: number;
  shots: QualityPlanShot[];
};

/** 将导演计划转为相对片内时间，实测边界始终由人工/媒体证据另行填写。 */
export function qualityPlan(
  card: Pick<
    VideoBoardCard,
    "id" | "version" | "duration" | "direction" | "shotSources"
  >
): QualityPlan {
  const directed = card.direction?.shots ?? [];
  let cursor = 0;
  const shots = directed.map((shot, index) => {
    const startMs = cursor;
    const endMs = startMs + Math.max(0, Math.round((shot.seconds ?? 0) * 1000));
    cursor = endMs;
    const source = card.shotSources?.[index];
    return {
      shotId: source?.shotId ?? `shot-${index + 1}`,
      startMs,
      endMs,
      sourceStartMs: source?.startMs,
      sourceEndMs: source?.endMs,
    };
  });
  return {
    version: 1,
    cardId: card.id,
    cardVersion: card.version ?? 1,
    durationMs: Math.max(0, Math.round(card.duration * 1000)),
    shots,
  };
}

export function shotEvidenceError(
  plan: QualityPlan,
  observed: ObservedShot[] | undefined,
  actualDurationMs: number | null
) {
  if (!observed || observed.length !== plan.shots.length)
    return "请逐镜填写实测起止状态";
  if (
    actualDurationMs == null ||
    !Number.isSafeInteger(actualDurationMs) ||
    actualDurationMs <= 0
  )
    return "实际时长待核对，不能确认逐镜结果";
  if (new Set(observed.map((shot) => shot.shotId)).size !== observed.length)
    return "实测镜号重复，请按导演镜号分别记录";
  let previousEnd = 0;
  for (const [index, shot] of observed.entries()) {
    const expected = plan.shots[index];
    if (shot.shotId !== expected?.shotId) return "实测镜号与导演计划不一致";
    if (
      !Number.isSafeInteger(shot.startMs) ||
      !Number.isSafeInteger(shot.endMs) ||
      shot.startMs < 0 ||
      shot.endMs <= shot.startMs ||
      shot.endMs > actualDurationMs
    )
      return `镜头 ${shot.shotId} 的实测边界无效`;
    if (shot.startMs !== previousEnd)
      return `镜头 ${shot.shotId} 请从 ${previousEnd / 1000} 秒开始，实测范围不能重叠或遗漏`;
    if (!shot.stateBefore.trim() || !shot.stateAfter.trim())
      return `镜头 ${shot.shotId} 缺少实测起止状态`;
    if (
      shot.checks.length !== shotChecks.length ||
      shotChecks.some(
        (check) =>
          !shot.checks.some(
            (item) => item.key === check.key && typeof item.pass === "boolean"
          )
      )
    )
      return `镜头 ${shot.shotId} 尚未完成逐项核对`;
    previousEnd = shot.endMs;
  }
  if (previousEnd !== actualDurationMs)
    return `请核对片尾，实测结束时间应为 ${actualDurationMs / 1000} 秒`;
  return null;
}

export type QualityRoute = "pending" | "pass" | "dub" | "split" | "repair";
const audioKeys = new Set([
  "dialogue",
  "speaker",
  "sound",
  "lipSync",
  "MISSING_AUDIO",
  "SILENT_AUDIO",
  "TRUE_PEAK",
  "LOW_LOUDNESS",
  "SILENCE",
  "DIALOGUE_WINDOW_SILENT",
  "PICTURE_AUDIO_PRESENT",
]);
export function audioIssue(key: string) {
  return audioKeys.has(key);
}
type Assessment = { route: QualityRoute; shotIds: string[] };

// 原片内的实测时段决定问题归属。仅对人工否决和技术阻断分流，警告供审片人判断。
function assess(review: QualityReview): Assessment {
  const { report, decision } = review;
  const pending: Assessment = { route: "pending", shotIds: [] };
  if (!report || review.status !== "completed") return pending;
  const planned = !!report.plan?.shots.length;
  const shots = decision?.shots ?? [];
  if (
    planned &&
    (!decision ||
      !report.plan ||
      shotEvidenceError(report.plan, shots, Math.round(report.duration * 1000)))
  )
    return pending;
  if (
    planned &&
    (report.metrics?.decodeStatus !== "passed" ||
      report.metrics.visualCheck !== "sampled")
  )
    return pending;
  const invalid = (decision?.checks ?? []).filter((c) => !c.pass);
  const findings = (report.findings ?? []).filter(
    (f) => f.severity === "P0" || f.severity === "P1"
  );
  const visual = invalid.some((c) => !audioIssue(c.key));
  const intervals = findings.filter((f) => !audioIssue(f.code));
  // 逐镜证据优先，只有整片判断时才用人工记录时码定位。
  const localized = shots.some((s) =>
    s.checks.some((c) => !c.pass && !audioIssue(c.key))
  );
  const ids = shots
    .filter(
      (s) =>
        s.checks.some((c) => !c.pass && !audioIssue(c.key)) ||
        intervals.some((f) => f.startMs < s.endMs && f.endMs > s.startMs) ||
        (visual &&
          !localized &&
          decision &&
          decision.atMs >= s.startMs &&
          decision.atMs < s.endMs)
    )
    .map((s) => s.shotId);
  if (ids.length || visual || intervals.length) {
    if (planned && !ids.length) return pending;
    return { route: shots.length > 1 ? "split" : "repair", shotIds: ids };
  }
  if (
    report.issues?.some(
      (issue) => !findings.some((f) => f.description === issue)
    )
  )
    return pending;
  if (
    invalid.length ||
    findings.length ||
    shots.some((s) => s.checks.some((c) => !c.pass)) ||
    report.metrics?.dialogueCheck === "missing_or_silent"
  )
    return { route: "dub", shotIds: [] };
  if (decision?.approved) return { route: "pass", shotIds: [] };
  // 仅兼容历史无分镜计划的技术修复。带导演计划的片段必须先逐镜核对。
  if (
    !planned &&
    !decision &&
    report.findings?.some(
      (f) => !audioIssue(f.code) && f.needsRegeneration !== false
    )
  )
    return { route: "repair", shotIds: [] };
  return pending;
}
export function routeQuality(review: QualityReview): QualityRoute {
  return assess(review).route;
}
export function repairShotIds(review: QualityReview): string[] {
  return assess(review).shotIds;
}
