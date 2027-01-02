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
  const count = report.plan?.shots.length ?? 0;
  const tips: Record<string, string> = {
    identity: "保持定妆图中的脸型、年龄和发型",
    people: "仅保留计划出镜人物",
    room: "保持定位图的床位、门窗与空间关系",
    costume: "服装和发型沿用角色参考图",
    props: "关键物按入镜位置和持有人摆放",
    action:
      count > 1
        ? "按镜头顺序逐镜清晰完成动作，不漏镜"
        : "固定机位，按原顺序清晰完成主要动作",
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
  if (!fixes.length || !count) return;
  return {
    kind: "repair" as const,
    guidance:
      "定向重拍：" +
      (count === 1 &&
      round === 2 &&
      visual.checks.action === false &&
      fixes.length === 1
        ? "用单人近景展示关键动作的起点和落点，保持机位稳定"
        : fixes[0]) +
      "。保持原台词和剧情。",
  };
}

const technicalGuidance =
  "定向重拍：保持受光稳定和自然动作，在本段时长内完成表演，台词清晰说出。保持原台词和剧情。";

/**
 * 作者同意自动扣积分后，对一段片子的处理（文档 F0.3）。
 * 有必改问题时重拍一次，再不行就采用能播放的一版并如实列出，不能播放才停下。
 */
export function consentVerdict(
  review: Pick<QualityReview, "report" | "decision" | "status">,
  round = 1,
  acceptExisting = false
):
  | { kind: "approve"; doubt?: string }
  | { kind: "repair"; guidance: string; doubt: string; usable: boolean }
  | { kind: "stop"; doubt: string }
  | undefined {
  const { report, decision } = review;
  if (review.status !== "completed" || !report || decision) return;
  const visual = report.directorReview;
  const wrong = visual?.status === "failed" || visual?.intent === "failed";
  if (!reviewBlocked(report) && !wrong) return { kind: "approve" };
  const silent = report.metrics?.dialogueCheck === "missing_or_silent";
  const playable =
    report.duration > 0 &&
    report.metrics?.decodeStatus === "passed" &&
    report.metrics.visualCheck === "sampled";
  const serious = report.findings.find(
    (f) => f.severity === "P0" || f.severity === "P1"
  );
  const doubt = (
    !playable
      ? "片子无法完整播放"
      : silent
        ? "该有对白却没有声音"
        : (serious?.description ?? visual?.note ?? "画面与分镜不符")
  ).slice(0, 120);
  const usable = playable && (!silent || acceptExisting);
  if (round === 1 && !acceptExisting) {
    const action = machineAction(review);
    return {
      kind: "repair",
      guidance: action?.kind === "repair" ? action.guidance : technicalGuidance,
      doubt,
      usable,
    };
  }
  return usable ? { kind: "approve", doubt } : { kind: "stop", doubt };
}
