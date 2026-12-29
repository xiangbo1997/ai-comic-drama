import type { QualityReview } from "./video-quality";
import { reviewBlocked } from "./video-quality";

// 只接受可定位、完成技术检测且无相反人工决定的证据。模型原文永不拼入重拍指令。
export function machineAction(
  review: Pick<QualityReview, "report" | "decision" | "status">,
  round = 1
) {
  const { report, decision } = review;
  if (review.status !== "completed" || !report || decision) return;
  const visual = report.directorReview;
  if (
    !visual?.checks ||
    visual.atMs == null ||
    !report.sampledAtMs?.includes(visual.atMs) ||
    !visual.referenceHashes?.length
  )
    return;
  if (
    visual.status === "passed" &&
    (!visual.intent || visual.intent === "passed") &&
    (visual.speech === "not_required" ||
      (visual.speaker === "matched" &&
        !!visual.mouthEvidence?.length &&
        visual.mouthEvidence.every(
          (e) => e.status === "matched" && report.sampledAtMs?.includes(e.atMs)
        ))) &&
    !reviewBlocked(report) &&
    ["matched", "not_required"].includes(visual.speech ?? "") &&
    visual.atMs === visual.checks.atMs &&
    [
      "identity",
      "people",
      "room",
      "costume",
      "props",
      "action",
      "continuity",
      "lipSync",
    ].every((key) => visual.checks![key as keyof typeof visual.checks] === true)
  )
    return { kind: "approve" as const };
  const tips: Record<string, string> = {
    identity: "保持定妆图中的脸型、年龄和发型",
    people: "仅保留计划出镜人物",
    room: "保持定位图的床位、门窗与空间关系",
    costume: "服装和发型沿用角色参考图",
    props: "关键物按入镜位置和持有人摆放",
    action: "固定机位，按原顺序清晰完成主要动作",
    continuity: "保持前段末帧的站位与视线方向",
    intent: "让关键动作完整留在画面中，落点自然停留",
  };
  const fixes = Object.entries(visual.checks).flatMap(([key, value]) =>
    value === false && tips[key] ? [tips[key]] : []
  );
  if (
    report.findings.some((f) =>
      ["BLACK", "FREEZE", "DURATION_SHORT", "DURATION_LONG"].includes(f.code)
    )
  )
    fixes.push("保持受光和自然动作，在本段时长内完成表演");
  if (!fixes.length || report.plan?.shots.length !== 1) return;
  return {
    kind: "repair" as const,
    guidance:
      "定向重拍：" +
      (round === 2 && visual.checks.action === false && fixes.length === 1
        ? "用单人近景展示关键动作的起点和落点，保持机位稳定"
        : fixes[0]) +
      "。保持原台词和剧情。",
  };
}
