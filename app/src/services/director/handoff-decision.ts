import type { AgentWritingNotice } from "@/lib/creation-conversation";
import { directorGuide } from "@/lib/director-guide";
import type { ProductionState } from "@/lib/director-production";
import { currentReview } from "@/lib/screenplay/contracts";
import type { WritingSnapshot } from "@/lib/screenplay/types";
import { stableHash } from "@/lib/stable-hash";
import {
  writingFullyReviewed,
  writingWorkflowSnapshot,
} from "../screenplay/store";
import type { HandoffReport } from "./script-handoff";

type Handoff = NonNullable<AgentWritingNotice["handoff"]>;

// 展示和提交共用同一组条件。多集先交有建议的一集，其余按原集号逐集确认。
export function scriptHandoff(
  runId: string,
  draft: WritingSnapshot,
  production?: ProductionState,
  report?: HandoffReport
): Handoff | undefined {
  if (
    !writingFullyReviewed(draft) ||
    !draft.finalReview?.id ||
    draft.activeJob ||
    draft.status === "unknown" ||
    draft.jobs.some((j) => j.status === "UNKNOWN")
  )
    return;
  const scripts = draft.units.map((u) => ({
    episode: u.order,
    script: draft.artifacts.find(
      (a) => a.kind === "script" && a.unitKey === u.key
    ),
  }));
  const pending = scripts.filter((e) => !e.script?.confirmed);
  const target =
    pending.find((e) => e.episode === report?.advice?.episode) ??
    pending[0] ??
    scripts.at(-1);
  const script = target?.script;
  if (
    !target ||
    !script?.revisionId ||
    !script.review?.id ||
    !currentReview(script) ||
    !script.text.trim()
  )
    return;
  const { episode } = target;
  const confirmed = script.confirmed;
  const base = {
    runId,
    workspaceId: draft.id,
    version: draft.version,
    episode,
    revisionId: script.revisionId,
    reviewId: script.review.id,
    finalReviewId: draft.finalReview.id,
  };
  const card: Handoff = {
    confirmed,
    episode,
    total: scripts.length,
    adoptedCount: scripts.length - pending.length,
    report: report?.text ?? draft.finalReview.summary,
    summary: "建议确认本版定稿，保留当前故事和节奏。",
    next:
      pending.length > 1
        ? "确认后继续核对下一集。"
        : "定稿后，先确定主角造型和画风，再准备分镜。",
    highlights: report?.highlights,
  };
  if (confirmed) {
    card.summary = "正文已定稿。";
    card.next = production
      ? directorGuide(production).next
      : "请刷新制作计划，核对下一步。";
    return card;
  }
  const advice = report?.advice;
  if (advice?.episode === episode) {
    const { scene, quote, problem, fix } = advice;
    card.advice = { scene, quote, problem, fix };
  }
  const available = (name: string) =>
    production?.allowedActions.some((a) => a.tool === name);
  const blocked = !production?.storage
    ? "暂时无法读取制作计划，请刷新后再确认。"
    : production.inFlight.length || production.working
      ? directorGuide(production).next
      : !available("adopt_script") ||
          !production.episodes.some(
            (e) =>
              e.episode === episode &&
              e.revisionId === script.revisionId &&
              e.ready &&
              !e.confirmed
          )
        ? "当前审核版本有变化，请刷新后核对正文。"
        : script.candidate &&
            !(
              script.candidate.content.rejectedDraft &&
              script.candidate.revisionNumber &&
              script.revisionNumber &&
              script.candidate.revisionNumber < script.revisionNumber
            )
          ? "本集已有候选，请先核对候选或保留原稿。"
          : undefined;
  if (blocked)
    return { ...card, blocked, summary: "本版已通过终审。", next: undefined };
  card.adopt = { ...base, action: "adopt_script" };
  if (!card.advice || !report) return card;
  const calls =
    writingWorkflowSnapshot(draft).settings.storyBrief?.dialogueMode ===
    "silent"
      ? 4
      : 5;
  const reason =
    script.locked ||
    script.authorProtected ||
    script.protectedScenes?.length ||
    script.content.creationAgent
      ? "本集有人工保护，不能直接覆盖。可以定稿，或告诉导演要改哪一处，先看候选。"
      : draft.runScope || script.candidate || !draft.requirementsBaseline
        ? "请先核对局部写作范围、候选和已确认的需求。"
        : draft.budgetLimit - draft.budgetUsed < calls
          ? "优化和复审至少需要预留 " +
            calls +
            " 次文字调用。请先补足预算，或直接定稿。"
          : !available("revise_script") ||
              process.env.SCREENPLAY_WRITING_ENABLED !== "true"
            ? "暂时无法修订，请核对写作服务和当前任务。"
            : undefined;
  if (reason) card.optimizeBlocked = reason;
  else {
    card.optimize = {
      ...base,
      action: "optimize_script",
      reportId: stableHash([report.requestId, report.advice]),
    };
    card.summary =
      "建议先优化第 " +
      card.advice.scene +
      " 场，再复审。也可以保留现在的版本直接定稿。";
  }
  return card;
}
