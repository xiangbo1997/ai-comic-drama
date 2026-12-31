import {
  canAdoptSkeletonRepair,
  skeletonCandidateArtifact,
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
  evidence_missing: "审核没有找到足够的原文依据",
  readthrough: "画面或声音读演没有完成",
  output_truncated: "模型输出到达上限，没有写完",
  invalid_output: "模型返回的内容没有通过校验",
  outcome_unknown: "模型调用超时或中断，不确定是否计费",
  config: "所选文字模型不可用",
  changed: "稿件或上游在写作途中有改动",
} as const;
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
        a.locked ||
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
    job.action === "final_review" && snapshot.finalReview?.status !== "pass"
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
