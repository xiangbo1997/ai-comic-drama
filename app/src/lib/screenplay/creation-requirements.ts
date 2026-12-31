import {
  currentReview,
  writingUpstreamReady,
  writingReviewMatchesArtifact,
  writingProgress,
  hasCurrentFinalReview,
} from "./contracts";
import type { WritingSnapshot } from "./types";

export type CreationRequirementsState =
  | "confirm"
  | "reviewing"
  | "busy"
  | "blocked"
  | "retry"
  | "confirmed"
  | "generating"
  | "skeleton"
  | "plan"
  | "script"
  | "review";

const creationStepLinks: Partial<
  Record<
    CreationRequirementsState,
    {
      stage: "requirements" | "skeleton" | "plan" | "script" | "review";
      label: string;
    }
  >
> = {
  skeleton: { stage: "skeleton", label: "查看骨架与人物" },
  plan: { stage: "plan", label: "查看全剧规划" },
  script: { stage: "script", label: "核对分集稿件" },
  review: { stage: "review", label: "查看全剧终审" },
  blocked: { stage: "requirements", label: "查看需求审核意见" },
  retry: { stage: "requirements", label: "查看需求审核意见" },
} as const;

export function creationStepLink(state?: CreationRequirementsState) {
  return state ? creationStepLinks[state] : undefined;
}

/** 对话和剧本页都按当前需求版本显示下一步，逐集审读不能替代需求审核。 */
export function creationRequirementsStep(
  snapshot: WritingSnapshot,
  options?: { versionedConfirmation: boolean }
): {
  state: CreationRequirementsState;
  text: string;
} {
  const { activeJob, requirementsBaseline, artifacts } = snapshot;
  const idea = artifacts.find((a) => a.kind === "idea");
  if (activeJob) {
    if (activeJob.action === "review" && activeJob.artifactKind === "idea")
      return activeJob.confirmRequirements
        ? {
            state: "reviewing",
            text: "正在审核故事需求。通过后会自动确认，分集正文保持不变。",
          }
        : {
            state: "busy",
            text: "正在单独审核故事需求。通过后可以确认当前需求。",
          };
    if (activeJob.action === "skeleton")
      return {
        state: "generating",
        text: "正在生成故事骨架，已有正文保持不变。",
      };
    return {
      state: "busy",
      text: "其他写作任务正在进行，请等任务结束后再确认。",
    };
  }
  if (
    snapshot.status === "unknown" ||
    snapshot.jobs.some((job) => job.status === "UNKNOWN")
  )
    return {
      state: "blocked",
      text: "上次调用结果未知。请先核对任务记录，系统不会重复提交。",
    };
  if (!idea?.revisionId || idea.stale)
    return {
      state: "blocked",
      text: "故事需求草稿缺失或已变化，请核对并保存当前需求。",
    };
  if (requirementsBaseline?.revisionId === idea.revisionId) {
    const skeleton = artifacts.find((a) => a.kind === "skeleton");
    const plan = artifacts.find((a) => a.kind === "plan");
    if (skeleton && currentReview(skeleton)) {
      if (!plan || !writingUpstreamReady(plan))
        return {
          state: "plan",
          text: plan
            ? "请核对当前全剧规划的审核结果。"
            : "故事骨架已就绪，下一步生成全剧规划。",
        };
      if (!writingProgress(snapshot).reviewComplete)
        return {
          state: "script",
          text: currentReview(plan)
            ? "全剧规划已通过审核。下一步核对分集大纲、节拍与正文。"
            : "全剧规划已保存，待核事项随稿进入分集写作。",
        };
      return {
        state: "review",
        text: hasCurrentFinalReview(snapshot)
          ? "全剧终审已通过，可以审阅与下载。"
          : "分集审核已完成，下一步核对全剧终审。",
      };
    }
    if (skeleton || plan)
      return {
        state: "skeleton",
        text: "故事需求已确认。请在骨架与人物中核对当前稿和审核结果。",
      };
    return {
      state: "confirmed",
      text:
        "故事需求基准已经确认。" +
        (snapshot.error || "下一步可以生成故事骨架，保留现有正文。"),
    };
  }
  // 旧连载入口只收“确认”，没有当前版本凭证。导演卡片则会单独核验新版。
  if (requirementsBaseline && !options?.versionedConfirmation)
    return {
      state: "blocked",
      text: "当前故事需求与已确认版本不同，请核对修改后再确认。",
    };
  if (currentReview(idea))
    return {
      state: "confirm",
      text: "当前故事需求已通过审核，可以直接确认，无需重复审核。",
    };
  const review = idea.review;
  if (
    review &&
    writingReviewMatchesArtifact(idea) &&
    review.status === "needs_review"
  ) {
    const issue =
      review.issues.find((item) => item.severity === "critical") ??
      review.issues[0];
    const detail = (issue?.message || review.summary).slice(0, 180);
    return {
      state: "blocked",
      text:
        "故事需求还需修改。" +
        detail +
        " 请按审核意见修改后再确认，正文已保留。",
    };
  }
  const last = snapshot.jobs[0];
  if (
    review?.status === "unknown" ||
    (last?.confirmRequirements &&
      ["FAILED", "FAILED_CONTENT", "CANCELLED"].includes(last.status))
  )
    return {
      state: "retry",
      text:
        snapshot.error ||
        "上次审核没有完成，正文已保留。可以重新审核故事需求。",
    };
  return {
    state: "confirm",
    text: "确认后会审核故事需求，通过后自动保存为后续写作依据。已有正文保持不变。",
  };
}
