import { MAX_CREATION_EPISODES } from "@/lib/creation-agent";
import type {
  AgentWritingNotice,
  AgentWritingOption,
  AgentWritingRequest,
} from "@/lib/creation-conversation";
import {
  blocksDirectorWriting,
  isReadthroughIssue,
  groundedReadthroughIssue,
  nextWritingStep,
  currentReview,
  directorWrites,
  finalReviewMatchesScripts,
  finishedDirectorScripts,
  directorDraftIssues,
  crossEpisodeIssue,
  blockingCrossEpisodeIssue,
  writingReviewMatchesArtifact,
  writingRevisionIssues,
  writingUpstreamReady,
  writingScopeMatchesPlan,
} from "./contracts";
import { repeatedStops } from "./stop-reason";
import type {
  WritingArtifactSnapshot,
  WritingIssue,
  WritingReview,
  WritingSnapshot,
} from "./types";

/** 校验失败的返回只留作历史，不需要作者挑选。 */
const choiceCandidate = (a: WritingArtifactSnapshot) =>
  a.candidate && a.candidate.content.rejectedDraft !== true
    ? a.candidate
    : undefined;

const isProtected = (a: WritingArtifactSnapshot) =>
  a.locked ||
  a.confirmed ||
  !!a.authorProtected ||
  !!a.protectedScenes?.length ||
  a.content.creationAgent === true;

/** 写了改法、又不需要作者决定的意见。制作和读演提醒不算。 */
const fixable = (issue: WritingIssue) =>
  !issue.followUp &&
  issue.status !== "VERIFY_REQUIRED" &&
  issue.repair !== "author" &&
  !!issue.proposedChange.trim();

/** 能在这一稿里找到原句的修改意见。 */
export const locatedFix = (
  i: WritingIssue,
  target: Pick<WritingArtifactSnapshot, "revisionId" | "text">
) =>
  fixable(i) &&
  (i.citations?.length
    ? i.citations.some(
        (c) =>
          c.revisionId === target.revisionId && target.text.includes(c.quote)
      )
    : i.evidence.trim().length >= 4 && target.text.includes(i.evidence.trim()));

/** 按写作顺序找出第一份没有通过的稿件。正文写完后不回头看大纲和节拍。 */
function blockedArtifact(draft: WritingSnapshot) {
  const find = (kind: string, key: string) =>
    draft.artifacts.find(
      (a) => a.kind === kind && a.unitKey === key && a.revisionId
    );
  const open = (a?: WritingArtifactSnapshot) =>
    a && !currentReview(a) && !writingUpstreamReady(a) ? a : undefined;
  const plan = find("plan", "global");
  const scope = draft.runScope;
  if (
    scope &&
    (!Array.isArray(scope.unitKeys) ||
      !writingScopeMatchesPlan(draft, scope) ||
      !writingUpstreamReady(plan))
  )
    return;
  const kinds = finishedDirectorScripts(draft)
    ? ["script"]
    : ["outline", "beats", "script"];
  const skeleton = find("skeleton", "global");
  // 已经写出规划后，沿用当前骨架，不再为它停下。
  const settled = plan && !plan.stale && writingUpstreamReady(skeleton);
  return (
    (skeleton && !settled && !currentReview(skeleton) ? skeleton : undefined) ??
    open(plan) ??
    draft.units
      .filter((u) => !scope || scope.unitKeys.includes(u.key))
      .sort((a, b) => a.order - b.order)
      .flatMap((unit) => kinds.map((kind) => open(find(kind, unit.key))))
      .find(Boolean)
  );
}

// 只为已保存前集后的第一个空缺集提供单独委托。请求只带集号，范围由服务端重建。
export function nextEpisodeWriting(draft: WritingSnapshot) {
  if (
    !directorWrites(draft) ||
    draft.settings.specification.medium !== "short_drama" ||
    draft.units.length < 2 ||
    draft.activeJob ||
    draft.runScope ||
    draft.status === "unknown" ||
    draft.jobs.some((j) => j.status === "UNKNOWN") ||
    draft.budgetLimit - draft.budgetUsed < 2 ||
    !draft.settings.configId ||
    !draft.settings.modelId ||
    draft.units.length > MAX_CREATION_EPISODES ||
    draft.artifacts.some(
      (a) =>
        blocksDirectorWriting(a) ||
        choiceCandidate(a) ||
        a.skeletonCandidates?.some((c) => !c.stale)
    )
  )
    return;
  const idea = draft.artifacts.find((a) => a.kind === "idea");
  const plan = draft.artifacts.find((a) => a.kind === "plan");
  if (
    !idea?.revisionId ||
    idea.stale ||
    draft.requirementsBaseline?.revisionId !== idea.revisionId ||
    !plan?.revisionId ||
    !currentReview(plan)
  )
    return;
  const ordered = [...draft.units].sort((a, b) => a.order - b.order);
  if (
    ordered.some(
      (unit, index) =>
        unit.order !== index + 1 || unit.unitType !== "episode" || !unit.key
    )
  )
    return;
  for (const unit of ordered) {
    const own = draft.artifacts.filter((a) => a.unitKey === unit.key);
    const script = own.find((a) => a.kind === "script");
    if (
      own.some(
        (a) =>
          a.stale ||
          a.evidencePending ||
          a.projectionStatus !== "current" ||
          a.review?.issues.some(blockingCrossEpisodeIssue)
      )
    )
      return;
    if (script?.revisionId && script.text.trim()) {
      if (
        !writingReviewMatchesArtifact(script) ||
        script.review?.status === "unknown" ||
        script.review?.readthroughPending?.length
      )
        return;
      continue;
    }
    if (
      unit.order === 1 ||
      own.some(
        (a) => a.locked || a.confirmed || a.authorProtected || a.candidate
      )
    )
      return;
    const scope = { planRevisionId: plan.revisionId, unitKeys: [unit.key] };
    const step = nextWritingStep(draft, scope);
    if (
      !step ||
      step.unitKey !== unit.key ||
      !["outline", "beats", "script", "review"].includes(step.action)
    )
      return;
    return { episode: unit.order, scope, step };
  }
}

export interface WritingFix {
  target: WritingArtifactSnapshot;
  issue: WritingIssue;
  /** 审核意见不能直接定位到替换原句时，把意见整理成对本稿的修改要求。 */
  instruction?: string;
  finalReviewId?: string;
  /** 跨集意见只允许在本集证据充分时补写当前集，其他集仍留作核对。 */
  localEpisode?: number;
}

const instructionFor = (issues: WritingIssue[]) =>
  issues
    .map(groundedReadthroughIssue)
    .map((i) => `${i.location}：${i.message} 改法：${i.proposedChange}`)
    .join("\n")
    .slice(0, 3000);

export function hasCrossEpisodeGap(target?: WritingArtifactSnapshot) {
  return (
    target?.unitKey !== "global" &&
    target?.review?.issues.some(
      (i) => crossEpisodeIssue(i) && i.status !== "VERIFY_REQUIRED"
    )
  );
}

// 旧会话从进度卡或口语恢复，使用和后台续写相同的报告及范围校验。
function localCrossEpisodeFix(
  draft: WritingSnapshot,
  target: WritingArtifactSnapshot
): WritingFix | undefined {
  if (
    !directorWrites(draft) ||
    draft.runMode !== "auto" ||
    draft.activeJob ||
    draft.runScope ||
    draft.status === "unknown" ||
    draft.jobs.some((j) => j.status === "UNKNOWN") ||
    !draft.requirementsBaseline ||
    draft.artifacts.some(blocksDirectorWriting)
  )
    return;
  const issue = directorDraftIssues(target, target.review, draft.units).find(
    crossEpisodeIssue
  );
  const localEpisode = draft.units.find((u) => u.key === target.unitKey)?.order;
  if (issue && localEpisode) return { target, issue, localEpisode };
}

/** 作者点“自动修好并继续”时改哪一稿、按哪些意见改。页面和提交共用同一判断。 */
export function writingFix(draft: WritingSnapshot): WritingFix | undefined {
  if (draft.runScope) return;
  const final = draft.finalReview;
  if (final && final.status !== "pass" && finalReviewMatchesScripts(draft)) {
    if (final.issues.some(blockingCrossEpisodeIssue)) return;
    for (const target of draft.artifacts) {
      if (target.kind !== "script" || isProtected(target)) continue;
      const issues = final.issues.filter((i) => locatedFix(i, target));
      if (issues.length)
        return {
          target,
          issue: issues[0],
          instruction: instructionFor(issues),
          finalReviewId: final.id,
        };
    }
    return;
  }
  const target = blockedArtifact(draft);
  if (
    !target ||
    target.kind === "skeleton" ||
    isProtected(target) ||
    choiceCandidate(target) ||
    !writingReviewMatchesArtifact(target)
  )
    return;
  if (hasCrossEpisodeGap(target)) return localCrossEpisodeFix(draft, target);
  if (readthroughLimit(target)) return;
  const actionable = writingRevisionIssues(target).find((i) => i.actionable);
  if (actionable) return { target, issue: actionable };
  const issues = target.review!.issues.filter(fixable);
  return target.kind === "script" && issues.length
    ? { target, issue: issues[0], instruction: instructionFor(issues) }
    : undefined;
}

export function readthroughLimit(target?: WritingArtifactSnapshot) {
  return (
    target?.kind === "script" &&
    ((target.automaticRevisionDepth ?? 0) >= 2 ||
      target.automaticRevisionFailed) &&
    target.review?.issues.some((i) => isReadthroughIssue(i) && !i.followUp)
  );
}

export function scopedWritingUnit(draft: WritingSnapshot) {
  const scope = draft.runScope;
  if (scope?.unitKeys?.length === 1 && writingScopeMatchesPlan(draft, scope))
    return draft.units.find((u) => u.key === scope.unitKeys[0]);
}

/** 正文已保存、是当前版本，只差审核没通过。作者可以决定直接采用。 */
export function acceptableScript(draft: WritingSnapshot) {
  if (
    draft.activeJob ||
    draft.status === "unknown" ||
    draft.jobs.some((job) => job.status === "UNKNOWN")
  )
    return;
  const target = blockedArtifact(draft);
  return target?.kind === "script" &&
    !!target.text.trim() &&
    !target.stale &&
    !target.locked &&
    !target.confirmed &&
    target.projectionStatus === "current" &&
    !choiceCandidate(target) &&
    (!draft.runScope ||
      (writingReviewMatchesArtifact(target) &&
        !target.evidencePending &&
        target.review?.status !== "unknown" &&
        !target.review?.readthroughPending?.length))
    ? target
    : undefined;
}

export const authorAccepted = (review?: WritingReview | null) =>
  review?.editorialReviewer?.type === "human" &&
  review.editorialReviewer.name === AUTHOR_ACCEPTED;
export const AUTHOR_ACCEPTED = "作者采用本版";

/** 最近一次正文任务之后，作者已经决定采用这一版。那次任务的失败和停止原因不再适用。 */
export function scriptAcceptedSince(draft: WritingSnapshot) {
  const job = draft.jobs[0];
  if (draft.activeJob || job?.artifactKind !== "script") return;
  return draft.artifacts.find(
    (a) =>
      a.kind === "script" &&
      a.unitKey === job.unitKey &&
      currentReview(a) &&
      authorAccepted(a.review) &&
      Date.parse(a.review!.createdAt) >= Date.parse(job.createdAt)
  );
}

/** 每一集正文都已通过或由作者采用，其中至少一集是作者自己决定采用的。这时可以直接做分镜。 */
export function scriptsAccepted(draft: WritingSnapshot) {
  const scripts = draft.units.map((unit) =>
    draft.artifacts.find((a) => a.kind === "script" && a.unitKey === unit.key)
  );
  return (
    !draft.activeJob &&
    draft.status !== "unknown" &&
    scripts.length > 0 &&
    scripts.every((a) => a && currentReview(a)) &&
    scripts.some((a) => authorAccepted(a!.review))
  );
}

const page = (draft: WritingSnapshot, stage: string) =>
  `/screenplays/${encodeURIComponent(draft.id)}?stage=${stage}`;
const stageOf = (kind?: string) =>
  kind === "script" || kind === "skeleton" || kind === "plan" ? kind : "plan";

/**
 * 停下时一定给出下一步（文档 A18 第 6 条）。
 * 已有主操作的沿用原操作，只补“就用这一版”。没有的按停下的情况选一个。
 */
export function withWritingOptions(
  notice: AgentWritingNotice,
  draft: WritingSnapshot,
  runId: string,
  enabled: boolean
): AgentWritingNotice {
  const basic = writingOptions(notice, draft, runId, enabled);
  const single =
    enabled &&
    !basic.running &&
    !basic.call &&
    !basic.selection &&
    !basic.handoff &&
    !basic.askAgain &&
    nextEpisodeWriting(draft);
  const next: AgentWritingNotice = single
    ? {
        ...basic,
        options: [
          ...(basic.options ?? []).filter(
            (o) => o.request?.action !== "use_script"
          ),
          {
            label: `只写第 ${single.episode} 集`,
            hint: "保留前集正文、锁定和待核对意见。只在现有文字额度内写这一集并审核，不做全剧终审。",
            request: {
              action: "write_episode",
              runId,
              workspaceId: draft.id,
              version: draft.version,
              episode: single.episode,
              revisionId: single.scope.planRevisionId,
            },
          },
          ...(basic.options ?? []).filter(
            (o) => o.request?.action === "use_script"
          ),
        ],
      }
    : basic;
  if (draft.runScope) return next;
  const times = repeatedStops(draft);
  const { request } = next;
  if (next.running || next.call || times < 3 || draft.directorDraftRepair)
    return next;
  const options = next.options ?? [];
  // 这次可以实际改稿，保留作者确认按钮在首位。
  if (options[0]?.request?.action === "fix" && writingFix(draft)?.localEpisode)
    return next;
  const accept = options.filter((o) => o.request?.action === "use_script");
  const again = [
    ...(request && ["resume", "retry_script"].includes(request.action)
      ? [
          {
            label: "再试一次",
            hint: "还是同一步、同一个模型，用文字调用。",
            request,
          },
        ]
      : []),
    ...options.filter((o) => !accept.includes(o)),
  ];
  // 锁定、调额度这类要作者动手的，原样给出。
  if (!again.some((o) => o.request)) return next;
  return {
    ...next,
    request: undefined,
    text: `同一处已经停了 ${times} 次，再试多半还是一样，建议换个办法。\n${next.text}`,
    options: [
      ...accept,
      {
        label: "换一个文字模型",
        hint: "换好后回到这里接着写，已写的内容都保留。",
        href: "/settings/ai-models",
      },
      ...again,
    ],
  };
}

/** 再往下写一步至少要留几次文字调用。 */
export const writingCallsNeeded = (draft: WritingSnapshot) =>
  Math.max(2, draft.directorScriptSupplement?.requiredBudget ?? 0);

function writingOptions(
  notice: AgentWritingNotice,
  draft: WritingSnapshot,
  runId: string,
  enabled: boolean
): AgentWritingNotice {
  if (notice.running || notice.options || draft.activeJob) return notice;
  const base = { runId, workspaceId: draft.id, version: draft.version };
  const request = (
    value: Omit<AgentWritingRequest, "runId" | "workspaceId" | "version">
  ) => ({ ...base, ...value });
  const script = acceptableScript(draft);
  const unit =
    script && draft.units.find((item) => item.key === script.unitKey);
  const accept: AgentWritingOption[] =
    script && unit
      ? [
          {
            label:
              draft.units.length > 1
                ? `就用第 ${unit.order} 集这一版，去拆分镜`
                : "就用这一版，去拆分镜",
            hint: "不改稿，不用文字调用。审核意见保留为提醒。",
            request: request({
              action: "use_script",
              episode: unit.order,
              revisionId: script.revisionId,
              reviewId: script.review?.id,
            }),
          },
        ]
      : [];
  if (notice.request)
    return accept.length ? { ...notice, options: accept } : notice;

  const link = (label: string, hint: string, stage: string) => ({
    label,
    hint,
    href: page(draft, stage),
  });
  const done = (
    option: AgentWritingOption,
    text = notice.text
  ): AgentWritingNotice => ({
    ...notice,
    text,
    options: [option, ...accept],
  });
  const target = blockedArtifact(draft);
  const chosen = draft.artifacts.find(
    (a) =>
      a.kind !== "idea" &&
      (choiceCandidate(a) || a.skeletonCandidates?.some((c) => !c.stale))
  );
  const held = draft.artifacts.find(blocksDirectorWriting);
  if (!enabled)
    return done(
      link("打开剧本查看", "剧本撰写暂不可用，已保存的稿件可以查看。", "script")
    );
  const scoped = scopedWritingUnit(draft);
  if (scoped && !notice.call && !notice.selection) {
    const check = draft.pictureRecheck;
    const saved = draft.artifacts.find(
      (a) => a.unitKey === scoped.key && a.kind === "script" && a.revisionId
    );
    const open = link(
      saved
        ? "查看第 " + scoped.order + " 集正文和审核"
        : "核对第 " + scoped.order + " 集稿件",
      "保留其他集的稿件和审核，只在本集核对。",
      "script&unit=" + encodeURIComponent(scoped.key)
    );
    if (
      check &&
      script &&
      check.unitKey === script.unitKey &&
      check.revisionId === script.revisionId &&
      check.reviewId === script.review?.id
    ) {
      const option: AgentWritingOption =
        draft.budgetUsed >= draft.budgetLimit
          ? link(
              "去调整文字额度",
              "复核本集画面需要 1 次文字调用，当前额度已用完。",
              "script&unit=" + encodeURIComponent(scoped.key)
            )
          : !draft.settings.configId || !draft.settings.modelId
            ? {
                label: "选择文字模型",
                hint: "选择后回到本集核对画面。",
                href: "/settings/ai-models",
              }
            : {
                label: "重新核对第 " + check.episode + " 集画面",
                hint: "只用 1 次文字调用，保留正文、主审核和声音审读。",
                request: request({
                  action: "recheck_pictures",
                  episode: check.episode,
                  jobId: check.jobId,
                  revisionId: check.revisionId,
                  reviewId: check.reviewId,
                }),
              };
      return { ...notice, options: [option, open, ...accept] };
    }
    return done(open);
  }
  if (held || draft.runScope)
    return done(
      link(
        "打开剧本核对",
        held
          ? "解除锁定或确认后，可以继续自动写作。"
          : "当前只允许局部写作，在剧本页调整范围。",
        held && held.unitKey !== "global"
          ? "script&advanced=1&unit=" + encodeURIComponent(held.unitKey)
          : stageOf(held?.kind ?? "script")
      )
    );
  if (chosen)
    return done(
      link(
        "去挑选修改稿",
        "选好采用哪一稿后就能继续，原稿一直保留。",
        stageOf(chosen.kind)
      )
    );
  const left = draft.budgetLimit - draft.budgetUsed;
  const need = writingCallsNeeded(draft);
  if (left < need)
    return done(
      link(
        "去调整文字额度",
        `还剩 ${Math.max(0, left)} 次，继续需要 ${need} 次。在剧本页点“再加 50 次”。`,
        "script"
      )
    );
  const fix = writingFix(draft);
  if (fix) {
    const { issue } = fix;
    const episode = draft.units.find((u) => u.key === fix.target.unitKey);
    const where = [
      episode && !issue.location.includes("集") && `第 ${episode.order} 集`,
      issue.location,
    ]
      .filter(Boolean)
      .join(" ");
    return done(
      {
        label: fix.localEpisode
          ? `按建议改第 ${fix.localEpisode} 集${fix.target.kind === "beats" ? "节拍" : fix.target.kind === "script" ? "正文" : "大纲"}并继续`
          : "自动修好并继续",
        hint: fix.localEpisode
          ? "只改这一集，保留原稿。改稿和复审各用 1 次文字调用，通过后接着写。"
          : "按这条意见修改，再自动复审，原稿保留。各用 1 次文字调用。",
        request: request({
          action: "fix",
          revisionId: fix.target.revisionId,
          reviewId: fix.target.review?.id,
          finalReviewId: fix.finalReviewId,
        }),
      },
      `停在${where}：${issue.message}\n怎么改：${groundedReadthroughIssue(issue).proposedChange}`
    );
  }
  if (!target && draft.directorReminder?.final)
    return done(
      {
        label: "就按这版写完",
        hint: "不改稿，不用文字调用。意见留作提醒，接着可以拆分镜。",
        request: request({ action: "final_review" }),
      },
      "剧本都写好了。全剧检查没有指出具体要改哪里，所以不用改稿。"
    );
  if (
    !target &&
    draft.finalReview?.status !== "pass" &&
    draft.finalReview?.issues.some(blockingCrossEpisodeIssue)
  )
    return done(
      link("打开剧本核对", "请核对终审标出的跨集问题和涉及的稿件。", "script")
    );
  if (!target && draft.finalReview && draft.finalReview.status !== "pass")
    return done({
      label: "重新终审",
      hint: "终审没有指出能在正文里找到的问题。再检查一次全剧，用 1 次文字调用。",
      request: request({ action: "final_review" }),
    });
  if (readthroughLimit(target))
    return done(
      link(
        "核对正文审读意见",
        "已保留当前正文和审读意见。请核对原稿后再决定如何改。",
        "script"
      )
    );
  if (hasCrossEpisodeGap(target))
    return done(
      link(
        "打开剧本核对",
        "请在审核详情核对涉及各集的衔接，修改当前稿后再审核。",
        stageOf(target?.kind)
      )
    );
  if (target?.kind === "script" && isProtected(target))
    return done(
      link("打开剧本核对", "这一集有你改过的原文，不会自动改动。", "script")
    );
  if (
    target &&
    !target.stale &&
    target.projectionStatus === "current" &&
    draft.requirementsBaseline
  )
    return done(
      {
        label: "重新审核并继续",
        hint: "不改稿，重新审核这一稿，通过后接着写。审核用 1 次文字调用。",
        request: request({
          action: "review_again",
          revisionId: target.revisionId,
          reviewId: target.review?.id,
        }),
      },
      target.review && !target.review.issues.some(fixable)
        ? `${notice.text}\n审核没有指出具体哪一处需要改，稿件已保存。`
        : notice.text
    );
  return done(
    link("打开剧本查看", "稿件都已保存，可以核对后再继续。", "script")
  );
}
