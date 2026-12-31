import {
  currentReview,
  finalReviewMatchesScripts,
  hasCurrentFinalReview,
  writingUnitCount,
  writingUnitKey,
  WritingPlanZ,
  validatePlanCoverage,
  writingReviewMatchesArtifact,
} from "./contracts";
import type {
  WritingArtifactSnapshot,
  WritingJobSnapshot,
  WritingReview,
  WritingSnapshot,
} from "./types";

export const MAX_WRITING_CALLS = 2000;

export function isSavedWritingArtifact(
  artifact: WritingArtifactSnapshot | undefined
): boolean {
  return !!artifact?.revisionId && !!artifact.text.trim();
}

/**
 * 仅用于解释创作 Agent 工作区的实际保存状态。
 * 创作 Agent 的逐集正文和自有规划记录不等同于正式骨架、规划或审核结果。
 */
export function creationAgentProgress(snapshot: WritingSnapshot | undefined) {
  if (!snapshot || snapshot.origin !== "creation_agent") return null;
  const specification = snapshot.settings.specification;
  const total =
    specification.medium === "short_drama"
      ? specification.episodeCount
      : snapshot.units.filter((unit) => unit.unitType === "episode").length;
  const savedScripts = snapshot.artifacts.filter(
    (artifact) =>
      artifact.kind === "script" &&
      artifact.unitKey !== "global" &&
      isSavedWritingArtifact(artifact)
  ).length;
  return {
    savedScripts,
    total,
    hasRequirementsBaseline: !!snapshot.requirementsBaseline,
    hasSkeleton: isSavedWritingArtifact(
      snapshot.artifacts.find(
        (artifact) =>
          artifact.kind === "skeleton" && artifact.unitKey === "global"
      )
    ),
    hasPlan: isSavedWritingArtifact(
      snapshot.artifacts.find(
        (artifact) => artifact.kind === "plan" && artifact.unitKey === "global"
      )
    ),
  };
}

export function hasCurrentReview(artifact: WritingArtifactSnapshot) {
  return currentReview(artifact);
}

export type WritingReviewFollowUpSummary = {
  onlyOperationalFollowUps: boolean;
  needsRecheck: boolean;
  hasReadthrough: boolean;
  hasProduction: boolean;
  label: string | null;
  description: string | null;
};

/**
 * 将审核报告中的读演和制作核验与需要改正文的问题分开解释。
 * 这两类事项需要真实制作证据，不能显示成“修复正文”或让作者反复改稿。
 */
export function writingReviewFollowUp(
  review: WritingReview | null | undefined
): WritingReviewFollowUpSummary {
  const issues = review?.issues ?? [];
  const hasReadthrough = issues.some(
    (issue) => issue.followUp === "readthrough"
  );
  const hasProduction = issues.some((issue) => issue.followUp === "production");
  const needsRecheck = Object.values(review?.quality?.recheck ?? {}).includes(
    "issues"
  );
  const hasOperationalFollowUp = hasReadthrough || hasProduction;
  const hasOtherUnresolvedIssue = issues.some(
    (issue) => !issue.followUp && issue.status !== "VERIFY_REQUIRED"
  );
  const hasOtherVerification = issues.some(
    (issue) => !issue.followUp && issue.status === "VERIFY_REQUIRED"
  );
  const onlyOperationalFollowUps =
    hasOperationalFollowUp && !hasOtherUnresolvedIssue && !hasOtherVerification;
  if (needsRecheck) {
    const hasCurrentRepair = hasOtherUnresolvedIssue;
    return {
      onlyOperationalFollowUps: false,
      needsRecheck: true,
      hasReadthrough,
      hasProduction,
      label: hasCurrentRepair ? "审核回执需修订" : "审核回执待复核",
      description: hasCurrentRepair
        ? "审核回执仍标记有问题，且下方列出了正文定位。请按具体意见修订并复审。"
        : "审核回执标记仍有连续性或必保设定问题，但没有列出对应正文位置。请重新审核当前版本，系统不会自动改稿。",
    };
  }
  if (!onlyOperationalFollowUps) {
    return {
      onlyOperationalFollowUps: false,
      needsRecheck,
      hasReadthrough,
      hasProduction,
      label: null,
      description: null,
    };
  }
  const label =
    hasReadthrough && hasProduction
      ? "正文已保存，待读演与制作核验"
      : hasReadthrough
        ? "正文已保存，待读演核验"
        : "正文已保存，待制作核验";
  const description =
    hasReadthrough && hasProduction
      ? "当前没有需要修改的正文问题。请按审核详情完成完整读演，再做竖屏试拍和安全排练。"
      : hasReadthrough
        ? "当前没有需要修改的正文问题。请按审核详情完成完整读演并记录实际时长。"
        : "当前没有需要修改的正文问题。请按审核详情完成竖屏试拍和安全排练。";
  return {
    onlyOperationalFollowUps: true,
    needsRecheck: false,
    hasReadthrough,
    hasProduction,
    label,
    description,
  };
}

/**
 * 返回上游门禁的具体原因。统一由展示层解释状态，避免同一缺口在不同阶段
 * 被笼统显示成“请先审核”，也让创作 Agent 生成稿和普通写作稿使用同一套口径。
 */
export function writingUpstreamBlockReason(
  artifact: WritingArtifactSnapshot | undefined,
  label: string
): string | null {
  if (!artifact || !isSavedWritingArtifact(artifact))
    return `当前还没有保存${label}，请先生成或保存${label}。`;
  if (artifact.stale)
    return `当前${label}依赖的上游版本已更新，请按当前版本重新审核${label}。`;
  if (artifact.projectionStatus !== "current")
    return `当前${label}尚未完成解析，请先重新解析当前稿。`;
  if (!artifact.review) return `当前${label}尚未审核，请先审核当前版本。`;
  if (artifact.review.status === "unknown")
    return `当前${label}审核结果待核对，请重新审核当前版本。`;
  if (artifact.review.status === "needs_review")
    return `当前${label}审核发现问题，请先按意见修复并复审。`;
  if (!writingReviewMatchesArtifact(artifact))
    return `当前${label}的审核报告对应旧版本，请重新审核当前版本。`;
  if (artifact.review.status !== "pass")
    return `当前${label}尚未通过审核，请先处理审核结果。`;
  return null;
}

export function writingJobStage(job: WritingJobSnapshot): number {
  if (job.action === "final_review") return 4;
  switch (job.artifactKind) {
    case "idea":
      return 0;
    case "skeleton":
      return 1;
    case "plan":
      return 2;
    default:
      return 3;
  }
}

export function writingQualityOverview(snapshot: WritingSnapshot) {
  const count = writingUnitCount(snapshot.settings);
  const unitKeys = new Set(
    snapshot.units.filter((unit) => unit.order <= count).map(({ key }) => key)
  );
  const activeStage = snapshot.activeJob
    ? writingJobStage(snapshot.activeJob)
    : -1;
  const global = (kind: WritingArtifactSnapshot["kind"]) =>
    snapshot.artifacts.filter(
      (artifact) => artifact.kind === kind && artifact.unitKey === "global"
    );
  const episodeArtifacts = snapshot.artifacts.filter(
    ({ kind, unitKey }) =>
      unitKeys.has(unitKey) && ["outline", "beats", "script"].includes(kind)
  );
  const finalReview = finalReviewMatchesScripts(snapshot)
    ? snapshot.finalReview
    : null;
  const stages = [
    global("idea"),
    global("skeleton"),
    global("plan"),
    episodeArtifacts,
    [],
  ].map((artifacts, stage) => {
    const saved = artifacts.filter(isSavedWritingArtifact);
    const current = saved.flatMap((artifact) =>
      artifact.review && writingReviewMatchesArtifact(artifact)
        ? [artifact.review]
        : []
    );
    const reports = stage === 4 && finalReview ? [finalReview] : current;
    const started =
      saved.length > 0 ||
      (stage === 0 && !!snapshot.settings.requirements.trim());
    const complete =
      stage === 4
        ? reports.length > 0
        : stage === 3
          ? saved.filter(({ kind }) => kind === "script").length === count
          : started;
    const status = writingStageStatus({
      running: activeStage === stage,
      started: started || (stage === 4 && !!snapshot.finalReview),
      complete,
      artifacts: saved,
      reports,
      stale:
        stage === 4
          ? !!snapshot.finalReview && !finalReview
          : saved.some(({ stale }) => stale),
    });
    const revision =
      stage === 4
        ? finalReview?.quality?.version
        : stage === 3
          ? undefined
          : (saved[0]?.revisionNumber ?? saved[0]?.version);
    return { status, reports, revision };
  });
  const counts = { P0: 0, P1: 0, P2: 0, verification: 0, crossEpisode: 0 };
  const reports = stages.flatMap((stage) => stage.reports);
  const seen = new Set<string>();
  for (const { issues } of reports) {
    for (const issue of issues) {
      if (issue.id && seen.has(issue.id)) continue;
      if (issue.id) seen.add(issue.id);
      if (issue.status === "VERIFY_REQUIRED" || issue.followUp) {
        counts.verification++;
      } else if (issue.status === "FIX_REQUIRED" || !issue.status) {
        if (
          issue.priority === "P0" ||
          issue.priority === "P1" ||
          issue.priority === "P2"
        )
          counts[issue.priority]++;
        if (issue.crossEpisode) counts.crossEpisode++;
      }
    }
  }
  return {
    stages,
    counts,
    latestReview: reports
      .map(({ createdAt }) => createdAt)
      .sort()
      .at(-1),
    latestRepair: snapshot.jobs
      .filter(
        ({ action, status }) => action === "revise" && status === "SUCCEEDED"
      )
      .map(({ updatedAt }) => updatedAt)
      .sort()
      .at(-1),
  };
}

function writingStageStatus({
  running,
  started,
  complete,
  artifacts,
  reports,
  stale,
}: {
  running: boolean;
  started: boolean;
  complete: boolean;
  artifacts: WritingArtifactSnapshot[];
  reports: WritingReview[];
  stale: boolean;
}) {
  if (running) return "处理中";
  const needsRepair = reports.some((report) => {
    if (report.status !== "needs_review") return false;
    const followUp = writingReviewFollowUp(report);
    return !followUp.needsRecheck || followUp.label === "审核回执需修订";
  });
  const needsRecheck = reports.some(
    (report) =>
      report.status === "needs_review" &&
      writingReviewFollowUp(report).needsRecheck
  );
  if (needsRepair) return "需修复";
  if (needsRecheck) return "审核待复核";
  if (
    reports.some(
      (report) => writingReviewFollowUp(report).onlyOperationalFollowUps
    )
  )
    return "待读演/制作核验";
  if (stale) return "待重新审核";
  if (reports.some(({ status }) => status === "unknown")) return "证据不足";
  if (!started) return "未开始";
  if (!complete) return artifacts.length ? "写作中" : "待审核";
  if (!reports.length || artifacts.length > reports.length) return "待审核";
  if (artifacts.length && artifacts.every(({ confirmed }) => confirmed))
    return "已确认";
  if (
    reports.some(({ issues }) =>
      issues.some(
        (issue) => issue.status === "VERIFY_REQUIRED" || issue.followUp
      )
    )
  )
    return "通过 · 有待核实项";
  return "审核通过";
}

/** 只推算缺稿与待审基础步骤；修订、解析和未知结果可能使实际调用增加或停止。 */
export function estimateWritingCalls(snapshot: WritingSnapshot): number {
  const find = (kind: WritingArtifactSnapshot["kind"], key: string) =>
    snapshot.artifacts.find((a) => a.kind === kind && a.unitKey === key);
  const calls = (artifact: WritingArtifactSnapshot | undefined) =>
    !artifact || !isSavedWritingArtifact(artifact)
      ? 2
      : hasCurrentReview(artifact)
        ? 0
        : 1;
  let remaining =
    calls(find("skeleton", "global")) + calls(find("plan", "global"));
  const count = writingUnitCount(snapshot.settings);
  for (let order = 1; order <= count; order++) {
    const key =
      snapshot.units.find((u) => u.order === order)?.key ??
      writingUnitKey(snapshot.settings, order);
    for (const kind of ["outline", "beats", "script"] as const)
      remaining += calls(find(kind, key));
  }
  return remaining + (hasCurrentFinalReview(snapshot) ? 0 : 1);
}

/** 分段只派生自当前有效规划；历史单元和仅候选稿不参与已写统计。 */
export function writingPartProgress(snapshot: WritingSnapshot) {
  const plan = snapshot.artifacts.find(
    (artifact) => artifact.kind === "plan" && artifact.unitKey === "global"
  );
  if (!plan || !isSavedWritingArtifact(plan) || !hasCurrentReview(plan))
    return [];
  const parsed = WritingPlanZ.safeParse(plan.content);
  if (
    !parsed.success ||
    parsed.data.units.length !== writingUnitCount(snapshot.settings) ||
    validatePlanCoverage(parsed.data.parts, writingUnitCount(snapshot.settings))
      .length ||
    snapshot.units.length !== parsed.data.units.length ||
    parsed.data.units.some(
      (unit) =>
        !snapshot.units.some(
          (current) => current.key === unit.key && current.order === unit.order
        )
    )
  )
    return [];
  return parsed.data.parts.map((part, index) => {
    const units = snapshot.units
      .filter((unit) => unit.order >= part.start && unit.order <= part.end)
      .sort((a, b) => a.order - b.order);
    const find = (kind: WritingArtifactSnapshot["kind"], unitKey: string) =>
      snapshot.artifacts.find(
        (artifact) => artifact.kind === kind && artifact.unitKey === unitKey
      );
    const scripts = units
      .map((unit) => find("script", unit.key))
      .filter((artifact) => artifact && isSavedWritingArtifact(artifact));
    const nextUnit = units.find((unit) =>
      ["outline", "beats", "script"].some((kind) => {
        const artifact = find(
          kind as WritingArtifactSnapshot["kind"],
          unit.key
        );
        return (
          !artifact ||
          !isSavedWritingArtifact(artifact) ||
          !hasCurrentReview(artifact)
        );
      })
    );
    return {
      ...part,
      number: index + 1,
      total: units.length,
      written: scripts.length,
      reviewed: scripts.filter(
        (artifact) => artifact && hasCurrentReview(artifact)
      ).length,
      nextOrder: nextUnit?.order ?? null,
      scope: {
        planRevisionId: plan.revisionId,
        unitKeys: units.map((unit) => unit.key),
      },
    };
  });
}
