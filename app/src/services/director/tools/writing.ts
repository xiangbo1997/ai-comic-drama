import {
  canAdoptSkeletonRepair,
  currentReview,
  hasCurrentFinalReview,
  nextWritingStep,
  requiresAuthorDecision,
  skeletonCandidateArtifact,
  skeletonRevisionIssues,
  writingProgress,
  writingReviewMatchesArtifact,
  writingUnitCount,
} from "@/lib/screenplay/contracts";
import { creationRequirementsStep } from "@/lib/screenplay/creation-requirements";
import { MAX_CREATION_EPISODES } from "@/lib/creation-agent";
import type { WritingSnapshot } from "@/lib/screenplay/types";
import type { AgentWritingNotice } from "@/lib/creation-conversation";

export type WritingHandoff = {
  stage:
    | "confirm_brief"
    | "start_writing"
    | "in_flight"
    | "blocked"
    | "reviewed";
  reason: string;
};

// 只有需求时，规划尚未创建分集单元。不能拿缺少单元当作工作区缺失。
export function acceptsWritingScope(draft: WritingSnapshot, expected?: number) {
  const count = writingUnitCount(draft.settings);
  return (
    draft.settings.specification.medium === "short_drama" &&
    (!expected || expected === count) &&
    count >= 1 &&
    count <= MAX_CREATION_EPISODES &&
    draft.units.every(
      (u) =>
        u.order >= 1 && u.order <= count && u.unitType === "episode" && !!u.key
    )
  );
}

// 只在有完稿委托时使用。画布的单步修复和复审仍由作者选择是否采用。
export function directorSkeletonStep(draft: WritingSnapshot) {
  const original = draft.artifacts.find((a) => a.kind === "skeleton");
  if (
    draft.activeJob ||
    draft.runScope ||
    !original?.review?.id ||
    original.locked ||
    original.confirmed ||
    original.authorProtected
  )
    return;
  const target = { artifactKind: "skeleton", unitKey: "global" } as const;
  if (draft.directorRepair?.reviewId === original.review.id)
    return {
      ...target,
      action: "revise" as const,
      repairBaseReviewId: original.review.id,
    };
  if (!writingReviewMatchesArtifact(original)) return;
  const candidate = skeletonCandidateArtifact(original);
  if (candidate && original.candidate?.skeletonRevision?.plannedRepair) {
    if (!candidate.review)
      return {
        ...target,
        action: "review" as const,
        reviewCandidateRevisionId: candidate.revisionId,
      };
    if (canAdoptSkeletonRepair(candidate.review))
      return {
        action: "adopt" as const,
        artifactId: original.id,
        applyCandidateRevisionId: candidate.revisionId,
      };
    return;
  }
  if (
    original.review.status !== "needs_review" ||
    !original.review.quality ||
    original.automaticRevisionFailed ||
    (original.automaticRevisionDepth ?? 0) >= 2 ||
    candidate ||
    original.skeletonCandidates?.some((item) => !item.stale)
  )
    return;
  const issues = skeletonRevisionIssues(original);
  if (!issues.some((i) => i.actionable) || issues.some(requiresAuthorDecision))
    return;
  return {
    ...target,
    action: "revise" as const,
    repairBaseReviewId: original.review.id,
  };
}

// 只解释本集已收到的独立审核。未获得服务端补评资格时，不从提示文字推断授权。
export function scriptReviewBlocker(draft: WritingSnapshot) {
  const job = draft.jobs[0];
  if (
    job?.action !== "review" ||
    job.artifactKind !== "script" ||
    job.status !== "SUCCEEDED"
  )
    return;
  const script = draft.artifacts.find(
    (a) => a.kind === "script" && a.unitKey === job.unitKey
  );
  const review = script?.review;
  if (!script || review?.status !== "unknown") return;
  if (draft.status === "paused")
    return "写作已暂停，原稿已保留。请先恢复本集写作委托。";
  if (
    script.authorProtected ||
    script.protectedScenes?.length ||
    script.content.creationAgent === true
  )
    return "本集有作者保留的原文。请先核对保护范围和修改授权。";
  if (
    job.targetRevisionId !== script.revisionId ||
    !writingReviewMatchesArtifact(script)
  )
    return "正文或上游资料已更新，请按当前版本重新审核。";
  const unit = draft.units.find((u) => u.key === script.unitKey);
  if (
    !unit ||
    !review.quality?.coveredEpisodes?.includes(unit.order) ||
    !review.readManifest?.some(
      (r) =>
        r.id === script.revisionId &&
        r.hash === script.contentHash &&
        r.scope === "full" &&
        !r.historical
    )
  )
    return "上次审核未完整覆盖本集正文。请重新审核当前全文，原稿已保留。";
  if (
    review.summary.includes("修复后仍缺必要复审依据。") ||
    Object.values(review.reviewSkill?.recheck ?? {}).includes("unknown")
  )
    return "上次复审缺少对照原稿或必保设定的依据，请先核对本版修订和复审记录。";
  if (draft.runMode !== "auto")
    return "本次只审核了当前稿。请先核对写作范围，再委托导演继续完稿。";
}

export function writingHandoff(draft: WritingSnapshot): WritingHandoff {
  const blocked = (reason: string): WritingHandoff => ({
    stage: "blocked",
    reason,
  });
  if (draft.activeJob)
    return {
      stage: "in_flight",
      reason: "已在原任务中推进写作，无需重复提交。",
    };
  if (
    draft.status === "unknown" ||
    draft.jobs.some((job) => job.status === "UNKNOWN")
  )
    return blocked("上次调用结果未知，请先核对原任务。原稿和预算记录已保留。");
  const idea = draft.artifacts.find((a) => a.kind === "idea");
  const baseline =
    !!idea?.revisionId &&
    !idea.stale &&
    draft.requirementsBaseline?.revisionId === idea.revisionId;
  if (
    baseline &&
    writingProgress(draft).reviewComplete &&
    hasCurrentFinalReview(draft)
  )
    return {
      stage: "reviewed",
      reason: "当前正文和全剧终审一致，请核对关键场并定稿。",
    };
  if (!acceptsWritingScope(draft))
    return blocked("请在原剧本工作区核对分集范围后继续，现有稿件保留。");
  if (
    draft.runScope ||
    draft.artifacts.some((a) => a.kind !== "idea" && (a.locked || a.confirmed))
  )
    return blocked("当前有局部委托或人工锁定，请在剧本页核对范围和锁定状态。");
  if (!baseline) {
    if (idea?.candidate)
      return blocked(
        "需求修订候选已保留，请打开故事需求，核对改动后选择是否采用。"
      );
    const step = creationRequirementsStep(draft, {
      versionedConfirmation: true,
    });
    // 未通过的版本可以重新送审，仍须通过审核才能建立基准。
    if (
      !idea ||
      (!["confirm", "retry"].includes(step.state) &&
        !(
          idea.revisionId &&
          !idea.stale &&
          idea.review?.status === "needs_review" &&
          !draft.requirementsBaseline
        ))
    )
      return blocked(step.text);
    if (idea.locked) return blocked("故事需求已锁定，请检查锁定状态再确认。");
  }
  if (process.env.SCREENPLAY_WRITING_ENABLED !== "true")
    return blocked("剧本撰写暂不可用。原稿已保留，服务恢复后请重新确认。");
  if (!draft.settings.configId || !draft.settings.modelId)
    return blocked(
      "请先在故事需求中选择并保存可用的文字模型，已有作品会保留。"
    );
  const supplement = draft.directorScriptSupplement;
  if (
    supplement &&
    draft.budgetLimit - draft.budgetUsed < supplement.requiredBudget
  )
    return blocked(
      `正文补评和后续审读需预留 ${supplement.requiredBudget} 次文字调用，剩余次数不足，请先核对预算。`
    );
  if (draft.budgetUsed >= draft.budgetLimit)
    return blocked("文字调用已达到上限，请先核对剧本页的累计调用预算再继续。");
  if (!baseline && idea) {
    // 换基准会使原骨架的依赖失效。只允许原稿仍在的自动修复候选留在历史中。
    const oldRepair =
      draft.requirementsBaseline &&
      draft.artifacts.find(
        (a) =>
          a.kind === "skeleton" &&
          a.revisionId &&
          !a.authorProtected &&
          a.candidate?.skeletonRevision?.plannedRepair
      );
    if (
      draft.artifacts.some(
        (a) =>
          a.kind !== "idea" &&
          ((a.candidate && a !== oldRepair) ||
            a.skeletonCandidates?.some((c) => !c.stale))
      )
    )
      return blocked("已有待核对候选，请先在剧本页核对，原稿已保留。");
    return {
      stage: "confirm_brief",
      reason: [
        draft.requirementsBaseline && "故事需求已更新，原稿保留。",
        oldRepair && "旧版骨架修复候选保留在历史中，不会自动采用。",
        currentReview(idea)
          ? "本版需求已通过审核，确认后直接开始自动完稿。"
          : "确认后先审核这版需求，通过后自动写到全剧终审。",
      ]
        .filter(Boolean)
        .join(""),
    };
  }
  const recovery = draft.directorScriptRecovery;
  if (recovery) {
    if (recovery.mode === "rewrite" && draft.budgetLimit - draft.budgetUsed < 2)
      return blocked("重写本集正文和审核需要两次文字调用，请先核对剩余额度。");
    return {
      stage: "start_writing",
      reason:
        recovery.mode === "reuse"
          ? "可以保存本集已返回的正文并继续审核。"
          : "可以按校验意见重写本集正文并继续审核。",
    };
  }
  if (draft.artifacts.some((a) => a.kind === "script" && a.candidate))
    return blocked("已保留正文修订候选，请在剧本页选择是否采用。");
  if (
    (draft.directorRepair ||
      draft.directorDraftRepair ||
      draft.directorFinalRepair) &&
    draft.budgetLimit - draft.budgetUsed < 2
  )
    return blocked("修订与复审需要两次文字调用，请先核对剩余额度。");
  const next = nextWritingStep(draft);
  if (supplement) {
    const job = draft.jobs[0];
    if (
      next?.action !== "review" ||
      next.artifactKind !== "script" ||
      job?.id !== supplement.jobId ||
      job.unitKey !== next.unitKey ||
      !draft.artifacts.some(
        (a) =>
          a.kind === "script" &&
          a.unitKey === next.unitKey &&
          a.revisionId === supplement.revisionId &&
          a.review?.id === supplement.reviewId &&
          writingReviewMatchesArtifact(a)
      )
    )
      return blocked("本集正文或审核记录已更新，请刷新后核对当前版本。");
    return {
      stage: "start_writing",
      reason:
        (supplement.retry ? "上次补评未完成，请先核对用量再重试。" : "") +
        "保留本集原稿，补评" +
        supplement.dimensions.join("、") +
        `。补评和审读需预留 ${supplement.requiredBudget} 次文字调用，终审另计。`,
    };
  }
  if (!directorSkeletonStep(draft) && !next)
    return blocked(
      scriptReviewBlocker(draft) ||
        draft.error ||
        "请核对当前审核意见或待选候选后继续。"
    );
  if (draft.directorFinalRepair)
    return {
      stage: "start_writing",
      reason:
        "全剧终审已定位到规划中的可修正问题。继续后先修正规划，再自动复审并重新进行全剧终审，原稿和终审报告会保留。",
    };
  return {
    stage: "start_writing",
    reason: "已确认当前故事需求，可以从上次保存的位置继续。",
  };
}

export function briefDecision(
  runId: string,
  draft: WritingSnapshot
): AgentWritingNotice {
  const handoff = writingHandoff(draft);
  const idea = draft.artifacts.find((a) => a.kind === "idea");
  const usage =
    "文字调用已用 " + draft.budgetUsed + "/" + draft.budgetLimit + " 次。";
  if (handoff.stage !== "confirm_brief" || !idea)
    return {
      title: "故事需求待核对",
      text: handoff.reason + usage,
      issues: idea?.review?.issues.map((issue) => ({
        label: "需求审核",
        message: issue.message,
        suggestion: issue.proposedChange,
      })),
    };
  const script = draft.artifacts.some(
    (a) => a.kind === "script" && a.text.trim()
  );
  const premise = idea.text.trim();
  const spec = draft.settings.specification;
  return {
    title:
      "《" +
      draft.title +
      "》· 故事需求第 " +
      (idea.revisionNumber ?? idea.version) +
      " 版",
    text: [
      spec.medium === "short_drama"
        ? spec.episodeCount +
          " 集 · 每集约 " +
          spec.targetEpisodeSeconds +
          " 秒"
        : "",
      premise,
      handoff.reason,
      script
        ? "沿用现有正文，先补齐骨架和规划。需要改动原文会停下来请你核对。"
        : "需要你决定方向时会暂停。",
      usage + "不启动出图或拍摄。",
    ]
      .filter(Boolean)
      .join("\n"),
    request: {
      action: "confirm_brief",
      runId,
      workspaceId: draft.id,
      version: draft.version,
      revisionId: idea.revisionId,
      ...(idea.review?.id && { reviewId: idea.review.id }),
    },
  };
}
