import {
  canAdoptSkeletonRepair,
  skeletonCandidateArtifact,
  blocksDirectorWriting,
  writingReviewCanContinue,
} from "./contracts";
import type { WritingSnapshot } from "./types";

/** 自动写作停下的原因（文档 A18 第 5 条）。代码写入任务记录，中文显示在进度卡。 */
export const WRITING_STOP_REASONS = {
  completed: "全剧写完，等你定稿",
  scope_completed: "选定的范围已经写完",
  author_paused: "你点了暂停",
  budget_exhausted: "文字调用额度用完",
  author_decision: "有一处需要你来决定",
  requirements: "故事需求需要确认或修改",
  locked: "稿件已被你锁定或确认",
  candidate: "有修改稿等你挑选",
  issues_left: "自动修改后仍有必须改的问题",
  evidence_missing: "检查结果没说清是哪一处",
  readthrough: "只看画面、只听声音的检查没做成",
  output_truncated: "模型输出到达上限，没有写完",
  invalid_output: "模型返回的内容没有通过校验",
  outcome_unknown: "模型调用超时或中断，不确定是否计费",
  config: "所选文字模型不可用",
  changed: "稿件或上游在写作途中有改动",
} as const;
/** 停下后作者该做什么。页面和对话都用这一份，不另写提示。 */
export const WRITING_STOP_NEXT: Record<WritingStopCode, string> = {
  completed: "通读后定稿，就可以去做分镜。",
  scope_completed: "可以继续写剩余内容，或先做已写好的几集。",
  author_paused: "点继续，会从保存处接着写。",
  budget_exhausted: "把累计文字调用上限调高，再继续。",
  author_decision: "打开最近的写作任务，选好处理方式再继续。",
  requirements: "核对故事需求并确认，再继续。",
  locked: "需要改这一份时先解锁，不改就从下一份继续。",
  candidate: "对比修改稿和原稿，选定一份再继续。",
  issues_left: "打开审核意见，自己改或按意见再修一次。",
  evidence_missing: "点继续，会重新检查这一份。",
  readthrough: "点继续，会补做这项检查，再往下写。",
  output_truncated: "重试这一步，或缩短每集篇幅。",
  invalid_output: "重试这一步，反复出现时换一个文字模型。",
  outcome_unknown: "先到模型通道核对这次调用，不要直接重试，以免重复计费。",
  config: "到模型配置里检查文字模型，再继续。",
  changed: "核对最新稿件，再继续。",
};
export type WritingStopCode = keyof typeof WRITING_STOP_REASONS;
export interface WritingStop {
  code: WritingStopCode;
  stage: string;
  at: string;
}

export function readWritingStop(value: unknown): WritingStop | undefined {
  if (!value || typeof value !== "object") return undefined;
  const { code, stage, at } = value as Record<string, unknown>;
  return typeof code === "string" &&
    Object.hasOwn(WRITING_STOP_REASONS, code) &&
    typeof stage === "string" &&
    typeof at === "string"
    ? { code: code as WritingStopCode, stage, at }
    : undefined;
}

/** 只读已保存的状态，不改变任何写作判断。仍在运行或只是逐步写完一步时返回空。 */
export function writingStopCode(
  snapshot: WritingSnapshot,
  job: { artifactKind: string; unitKey: string; action: string }
): WritingStopCode | undefined {
  if (snapshot.activeJob || snapshot.status === "running") return undefined;
  if (snapshot.status === "completed") return "completed";
  if (snapshot.status === "scope_completed") return "scope_completed";
  if (snapshot.status === "unknown") return "outcome_unknown";
  if (snapshot.status === "idle") return undefined;
  const artifact = snapshot.artifacts.find(
    (a) => a.kind === job.artifactKind && a.unitKey === job.unitKey
  );
  // 终审和正文都可能停在待改稿的那一份，先看它，再看全剧第一份没通过的稿件。
  const blocked = [
    artifact,
    ...snapshot.artifacts.filter((a) => a.kind !== "idea"),
  ].find(
    (a) =>
      a &&
      (a.candidate ||
        (a === artifact && (a.locked || a.confirmed)) ||
        blocksDirectorWriting(a) ||
        (a.review?.status !== "pass" && !writingReviewCanContinue(a)))
  );
  if (job.artifactKind === "idea") return "requirements";
  if (blocked?.candidate && !blocked.candidate.content.rejectedDraft) {
    const candidate = skeletonCandidateArtifact(blocked);
    return candidate?.review && !canAdoptSkeletonRepair(candidate.review)
      ? "issues_left"
      : "candidate";
  }
  if (blocked?.locked || blocked?.confirmed) return "locked";
  const report =
    (job.action === "final_review" || !blocked) &&
    snapshot.finalReview?.status !== "pass"
      ? snapshot.finalReview
      : blocked?.review;
  if (
    report?.issues.some(
      (i) => i.repair === "author" && i.severity !== "suggestion"
    )
  )
    return "author_decision";
  // 额度用完时，剩下的修改没有机会执行，先说明额度。
  if (snapshot.budgetUsed >= snapshot.budgetLimit) return "budget_exhausted";
  if (report?.readthroughPending?.length) return "readthrough";
  if (report?.status === "needs_review") return "issues_left";
  if (report?.status === "unknown") return "evidence_missing";
  // 剩下的是续写前置条件不成立，例如依赖过期或稿件版本变化。
  return "changed";
}

const STAGE_NAMES: Record<string, string> = {
  final_review: "全剧终审",
  idea: "故事需求",
  skeleton: "骨架与人物",
  plan: "全剧规划",
  outline: "分集大纲",
  beats: "节拍",
  script: "正文",
};
export const writingStopText = (stop: WritingStop) =>
  `${STAGE_NAMES[stop.stage] ?? "写作"}，${WRITING_STOP_REASONS[stop.code]}`;

const REPEATABLE: WritingStopCode[] = [
  "issues_left",
  "evidence_missing",
  "readthrough",
  "output_truncated",
  "invalid_output",
];
/** 从最近一次任务往回数，同一步、同一集、同一原因连着停了几次。作者自己点的暂停不算。 */
export function repeatedStops(snapshot: Pick<WritingSnapshot, "jobs">) {
  const [last] = snapshot.jobs;
  if (!last?.stop || !REPEATABLE.includes(last.stop.code)) return 0;
  let times = 0;
  for (const job of snapshot.jobs) {
    if (job.artifactKind !== last.artifactKind || job.unitKey !== last.unitKey)
      break;
    if (!job.stop || job.stop.code === "author_paused") continue;
    if (
      job.stop.code !== last.stop.code ||
      (last.targetRevisionId &&
        job.targetRevisionId &&
        last.targetRevisionId !== job.targetRevisionId)
    )
      break;
    times++;
  }
  return times;
}

/** 仍然有效的停止原因。作者之后改过稿或核对过未知调用时，旧原因不再适用。 */
export function currentWritingStop(
  snapshot: Pick<WritingSnapshot, "activeJob" | "jobs" | "status">
): WritingStop | undefined {
  const stop = snapshot.jobs[0]?.stop;
  if (!stop || stop.code === "completed" || snapshot.activeJob)
    return undefined;
  return snapshot.status !== "paused" ||
    ["author_paused", "candidate", "changed"].includes(stop.code)
    ? stop
    : undefined;
}
