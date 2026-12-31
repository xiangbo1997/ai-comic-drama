"use client";

import { QUALITY_PRIORITIES } from "@/lib/screenplay/quality-review";
import { resolveReviewEvidence } from "@/lib/screenplay/review-evidence";
import { writingReviewFollowUp } from "@/lib/screenplay/presentation";
import type {
  WritingArtifactSnapshot,
  WritingDimension,
  WritingIssue,
} from "@/lib/screenplay/types";

const stateLabels = {
  PASS: "通过",
  FIX_REQUIRED: "需要修复",
  VERIFY_REQUIRED: "需要核实",
  INSUFFICIENT_EVIDENCE: "证据不足",
  NOT_APPLICABLE: "不适用",
} as const;
const stageLabels = {
  ready: "可以进入下一阶段",
  ready_with_verification: "可以推进，保留核验事项",
  ready_with_suggestions: "有条件通过，保留优化建议或待补信息",
  repair_required: "修复后再进入下一阶段",
  evidence_required: "补足证据后再进入下一阶段",
} as const;

export type WritingRevisionSelection = {
  confirmable: number[];
  selected: number[];
  disabled: boolean;
  reviseButtonId: string;
  actionLabel: string;
  toggle: (number: number) => void;
};

export function WritingReviewPanel({
  id,
  artifact,
  label = "审核意见",
  actionLabel = "审核",
  latestFailed = false,
  reviewDimensions,
  revisionSelection,
  onLocate,
  onLocateIssue,
  onLocateEpisode,
}: {
  id?: string;
  artifact: WritingArtifactSnapshot;
  label?: string;
  actionLabel?: string;
  latestFailed?: boolean;
  reviewDimensions?: readonly (readonly [string, string])[];
  revisionSelection?: WritingRevisionSelection;
  onLocate?: (evidence: string) => void;
  onLocateEpisode?: (episode: number) => void;
  onLocateIssue?: (
    issue: WritingIssue
  ) => { label: string; go: () => void } | null;
}) {
  const review = artifact.review;
  const quality = review?.quality;
  const followUp = writingReviewFollowUp(review);
  const recheckPending = followUp.label === "审核回执待复核";
  const dimensions: Array<
    Omit<WritingDimension, "status"> & {
      status: WritingDimension["status"] | "pending";
    }
  > =
    reviewDimensions && !quality
      ? reviewDimensions.map(
          ([key, label]) =>
            review?.dimensions.find((dimension) => dimension.key === key) ?? {
              key,
              label,
              reason: "审核当前版本后显示此维度的评分和建议。",
              status: "pending",
              score: null,
              evidence: [],
            }
        )
      : (review?.dimensions ?? []);
  const issueDimensions =
    reviewDimensions || quality
      ? review?.issues.map((issue) => {
          const assigned = dimensions.find(
            (dimension) => dimension.key === issue.dimensionKey
          );
          if (assigned) return assigned.key;
          const location = dimensions.find(({ label }) =>
            issue.location.includes(label)
          );
          if (location) return location.key;
          const quotes = resolveReviewEvidence(
            issue.evidence,
            artifact.text
          ).matched;
          const matching = dimensions.filter((dimension) =>
            dimension.evidence.some((evidence) =>
              quotes.some(
                (quote) => evidence.includes(quote) || quote.includes(evidence)
              )
            )
          );
          return matching.length === 1 ? matching[0].key : dimensions[0]?.key;
        })
      : undefined;
  const stale =
    artifact.stale ||
    review?.status === "stale" ||
    review?.contentHash !== artifact.contentHash ||
    review?.dependenciesHash !== artifact.dependenciesHash;
  const beat =
    !stale && quality?.revisionId === artifact.revisionId
      ? quality?.beatReview
      : undefined;
  const dimensionCards = (
    <div className="grid items-start gap-2 sm:grid-cols-2">
      {dimensions.map((dimension) => {
        const issueCount = issueDimensions?.filter(
          (key) => key === dimension.key
        ).length;
        return (
          <details
            key={dimension.key}
            className="border-border rounded-lg border text-sm"
          >
            <summary className="min-h-10 cursor-pointer px-3 py-2.5">
              {dimension.label}
              <span className="text-muted-foreground float-right ml-2 tabular-nums">
                {dimension.status in stateLabels
                  ? stateLabels[dimension.status as keyof typeof stateLabels] +
                    (dimension.score === null ? "" : ` · ${dimension.score}/10`)
                  : dimension.status === "assessed" && dimension.score !== null
                    ? `${dimension.score}/10`
                    : dimension.status === "not_applicable"
                      ? "不适用"
                      : dimension.status === "pending"
                        ? "待审核"
                        : "证据不足"}
              </span>
              {!!issueCount && (
                <span className="text-muted-foreground ml-2 text-xs">
                  {issueCount} 条意见
                </span>
              )}
            </summary>
            <div className="space-y-2 px-3 pb-3">
              <p className="leading-relaxed">{dimension.reason}</p>
              {dimension.key === "emotion" && beat && (
                <div className="bg-secondary/40 space-y-2 rounded-md p-2">
                  <p className="font-medium">
                    关键场面 ·{" "}
                    {
                      {
                        kept: "保留了关键反应",
                        equivalent: "换了演法，意思仍在",
                        weakened: "可以加强",
                        broken: "需要补足人物选择的依据",
                      }[beat.verdict]
                    }
                  </p>
                  <p>{beat.reason}</p>
                  <blockquote className="border-primary/30 border-l-2 pl-2">
                    {beat.quote}
                  </blockquote>
                  {onLocate && artifact.text.includes(beat.quote) && (
                    <button
                      type="button"
                      className="min-h-9 underline"
                      onClick={() => onLocate(beat.quote)}
                    >
                      定位关键场面原句
                    </button>
                  )}
                </div>
              )}
              {dimension.weight === 2 && (
                <p className="text-muted-foreground text-xs">
                  本阶段重点，评分权重 ×2
                </p>
              )}
              {dimension.evidence.map((evidence, index) => (
                <blockquote
                  key={index}
                  className="border-primary/30 text-muted-foreground border-l-2 pl-2 text-xs"
                >
                  {evidence}
                  {reviewDimensions &&
                    onLocate &&
                    artifact.text.includes(evidence) && (
                      <button
                        type="button"
                        className="mt-1 block underline"
                        onClick={() => onLocate(evidence)}
                      >
                        定位评分原句
                      </button>
                    )}
                </blockquote>
              ))}
              {!!issueCount && (
                <ul className="space-y-2">
                  {review?.issues.map((issue, index) =>
                    issueDimensions?.[index] === dimension.key
                      ? renderIssue(issue, index)
                      : null
                  )}
                </ul>
              )}
            </div>
          </details>
        );
      })}
    </div>
  );
  if (!review && !reviewDimensions)
    return (
      <p className="text-muted-foreground text-sm">
        当前版本尚未审核。评分会在独立文字审核完成后显示。
      </p>
    );
  if (!review)
    return (
      <section
        id={id}
        aria-label={label}
        className="border-border bg-card space-y-3 rounded-xl border p-4"
      >
        <h3 className="font-medium">{label}</h3>
        {dimensionCards}
      </section>
    );

  const assessed = dimensions.filter(
    (d) =>
      ["assessed", "PASS", "FIX_REQUIRED"].includes(d.status) &&
      d.score !== null
  );
  const unknownCount = dimensions.filter(
    (d) =>
      d.status === "unknown" ||
      d.status === "pending" ||
      d.status === "INSUFFICIENT_EVIDENCE"
  ).length;
  const inapplicableCount = dimensions.filter(
    (d) => d.status === "not_applicable" || d.status === "NOT_APPLICABLE"
  ).length;
  const verificationCount = dimensions.filter(
    (d) => d.status === "VERIFY_REQUIRED"
  ).length;
  const weighted = review.dimensions.some((d) => d.weight === 2);
  const score = assessed.reduce(
    (sum, d) => sum + (d.score ?? 0) * (d.weight ?? 1),
    0
  );
  const weight = assessed.reduce((sum, d) => sum + (d.weight ?? 1), 0);
  const doctor = review.reviewSkill?.id === "drama-story-doctor";
  const complete =
    unknownCount === 0 &&
    review.status !== "unknown" &&
    assessed.length + inapplicableCount === dimensions.length;
  const labels = {
    pass:
      actionLabel === "审核"
        ? "AI 文本审核通过，仍需人工审阅"
        : `${actionLabel}通过`,
    needs_review: "建议修订",
    unknown: "审核未完成",
    stale: "审核已过时",
  };
  return (
    <section
      id={id}
      aria-label={label}
      className="border-border bg-card space-y-3 rounded-xl border p-4 [overflow-wrap:anywhere]"
    >
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div>
          <h3 className="font-medium">
            {reviewDimensions
              ? label
              : latestFailed
                ? "本次审核未完成 · 下方为上次报告"
                : stale
                  ? `${actionLabel}已过时，请重新审核当前稿`
                  : unknownCount > 0 && review.status === "pass"
                    ? labels.unknown
                    : recheckPending
                      ? (followUp.label ?? "审核回执待复核")
                      : followUp.onlyOperationalFollowUps
                        ? "正文待核验"
                        : labels[review.status]}
          </h3>
          {reviewDimensions && (
            <p className="text-muted-foreground mt-1 text-sm">
              {latestFailed
                ? "本次审核未完成 · 下方为上次报告"
                : stale
                  ? labels.stale
                  : unknownCount > 0 && review.status === "pass"
                    ? "部分维度待审核"
                    : recheckPending || followUp.onlyOperationalFollowUps
                      ? followUp.label
                      : review.status === "needs_review"
                        ? "建议修复"
                        : labels[review.status]}
            </p>
          )}
          <p className="text-muted-foreground mt-1 text-xs">
            {review.model} ·{" "}
            {new Date(review.createdAt).toLocaleString("zh-CN")} · 对应文本版本{" "}
            {quality?.version ?? artifact.version}
          </p>
          {review.reviewSkill && (
            <p className="text-muted-foreground mt-1 text-xs">
              {review.reviewSkill.id} · {review.reviewSkill.version}
              {review.reviewSkill.coveredEpisodes &&
                (review.reviewSkill.coveredEpisodes.length
                  ? ` · 已按原稿检查 ${review.reviewSkill.coveredEpisodes.length} 集`
                  : " · 按骨架剧情节点审核")}
            </p>
          )}
        </div>
        <div className="text-sm">
          {weighted && weight > 0 ? (
            <p className="text-primary text-lg font-semibold">
              {complete ? "阶段加权评分" : "已评加权评分"}{" "}
              {score.toLocaleString("zh-CN", { maximumFractionDigits: 2 })} /{" "}
              {weight * 10}
            </p>
          ) : doctor && complete && weight > 0 ? (
            <p className="text-primary text-lg font-semibold">
              综合评分 {Math.round((score * 10) / weight)} / 100
            </p>
          ) : assessed.length === dimensions.length && assessed.length > 0 ? (
            <p className="text-primary text-lg font-semibold">
              {score.toLocaleString("zh-CN", { maximumFractionDigits: 2 })} /{" "}
              {assessed.length * 10}
            </p>
          ) : assessed.length > 0 ? (
            <p className="text-primary text-lg font-semibold">
              已评均分{" "}
              {(score / assessed.length).toLocaleString("zh-CN", {
                maximumFractionDigits: 2,
              })}{" "}
              / 10
            </p>
          ) : null}
          <p className="text-muted-foreground text-xs">
            {dimensions.length} 维 · {assessed.length} 项已评
            {unknownCount > 0 && ` · ${unknownCount} 项待核对`}
            {verificationCount > 0 && ` · ${verificationCount} 项需核实`}
            {inapplicableCount > 0 && ` · ${inapplicableCount} 项不适用`}
          </p>
        </div>
      </div>
      <p className="text-sm leading-relaxed">{review.summary}</p>
      {(recheckPending || followUp.onlyOperationalFollowUps) && (
        <div
          role="status"
          className="border-primary/30 bg-primary/5 space-y-2 rounded-lg border p-3 text-sm"
        >
          <p className="font-medium">{followUp.label}</p>
          <p>{followUp.description}</p>
          <div className="flex flex-wrap gap-3 text-xs">
            <span>请展开下方“审核详情”查看逐项验收标准。</span>
            {followUp.onlyOperationalFollowUps && followUp.hasProduction && (
              <a className="underline" href="#episode-production-check">
                前往本集制作核验
              </a>
            )}
          </div>
        </div>
      )}
      {quality && (
        <div className="space-y-2 text-sm">
          {!stale && (
            <p className="font-medium">{stageLabels[quality.nextStage]}</p>
          )}
          <ul aria-label="缺陷统计" className="flex flex-wrap gap-x-4 gap-y-1">
            {QUALITY_PRIORITIES.map((priority) => (
              <li key={priority}>
                {priority} {quality.counts[priority]} 项
              </li>
            ))}
          </ul>
          {quality.keyIssueIds.length > 0 && (
            <details>
              <summary className="cursor-pointer">优先处理的问题</summary>
              <ol className="list-decimal space-y-1 pl-5">
                {quality.keyIssueIds.map((id) => (
                  <li key={id}>
                    {review.issues.find((issue) => issue.id === id)?.message}
                  </li>
                ))}
              </ol>
              <p className="mt-2 text-xs">
                修复顺序 {quality.repairOrder.join(" → ")}
              </p>
            </details>
          )}
          {quality.chains.length > 0 && (
            <details>
              <summary className="cursor-pointer">
                跨集因果链（{quality.chains.length} 条）
              </summary>
              {quality.chains.map((chain, index) => (
                <div
                  key={index}
                  className="border-border mt-2 rounded-lg border p-3"
                >
                  <p className="font-medium">{chain.subject}</p>
                  <ol className="space-y-2">
                    {chain.steps.map(({ phase, summary, evidence }, step) => (
                      <li key={step} className="mt-1">
                        <p>
                          {phase} · {summary}
                        </p>
                        <blockquote className="text-muted-foreground pl-2 text-xs">
                          {evidence.episode && `第${evidence.episode}集 · `}
                          {evidence.quote}
                        </blockquote>
                        {onLocate && artifact.text.includes(evidence.quote) && (
                          <button
                            type="button"
                            className="text-xs underline"
                            onClick={() => onLocate(evidence.quote)}
                          >
                            定位原句
                          </button>
                        )}
                      </li>
                    ))}
                  </ol>
                  {chain.openQuestion && (
                    <p className="mt-2 text-xs">{chain.openQuestion}</p>
                  )}
                </div>
              ))}
            </details>
          )}
        </div>
      )}
      {dimensionCards}
      {!reviewDimensions && !quality && review.issues.length > 0 && (
        <ul className="space-y-2">{review.issues.map(renderIssue)}</ul>
      )}
      {!!revisionSelection?.selected.length && !revisionSelection.disabled && (
        <a
          href={`#${revisionSelection.reviseButtonId}`}
          className="text-primary text-sm underline"
        >
          前往{revisionSelection.actionLabel}（已选{" "}
          {revisionSelection.selected.length} 条）
        </a>
      )}
      <details className="text-muted-foreground text-xs">
        <summary className="cursor-pointer">
          本轮实际读稿范围（{review.readManifest.length} 项）
        </summary>
        <ul className="mt-2 space-y-1">
          {review.readManifest.map((item, i) => (
            <li key={i}>
              {item.id} ·{" "}
              {item.historical
                ? "历史原文"
                : item.scope === "full"
                  ? "完整原文"
                  : item.scope === "excerpt"
                    ? "摘录"
                    : "摘要"}{" "}
              · {item.hash.slice(0, 12)}
            </li>
          ))}
        </ul>
      </details>
      <p className="text-muted-foreground text-xs">
        此处仅为文字审核意见，不代表成片听审、法律结论或市场效果。
      </p>
    </section>
  );
  function renderIssue(issue: WritingIssue, i: number) {
    const episodeLinks =
      onLocateEpisode && issue.episodes?.length ? issue.episodes : [];
    const destination = episodeLinks.length ? null : onLocateIssue?.(issue);
    const located = resolveReviewEvidence(issue.evidence, artifact.text);
    const legacyEvidenceConfirmed =
      issue.message.startsWith("待核对引用：") &&
      located.matched.length > 0 &&
      !located.missing.length;
    return (
      <li
        key={i}
        className={`rounded-lg p-3 text-sm ${issue.severity === "critical" ? "bg-red-500/10 text-red-300" : "bg-amber-500/10 text-amber-200"}`}
      >
        <p className="font-medium">
          {issue.status && issue.status !== "VERIFY_REQUIRED"
            ? stateLabels[issue.status]
            : issue.followUp === "readthrough"
              ? "读演待核对"
              : issue.followUp === "production"
                ? "制作待核对"
                : issue.status === "VERIFY_REQUIRED"
                  ? stateLabels.VERIFY_REQUIRED
                  : issue.severity === "critical"
                    ? "严重"
                    : issue.severity === "warning"
                      ? "待核对"
                      : "建议"}{" "}
          · {issue.location}
          {issue.priority && ` · ${issue.priority}`}
          {issue.id && ` · ${issue.id}`}
        </p>
        <p className="mt-1">
          {legacyEvidenceConfirmed
            ? issue.message.slice("待核对引用：".length)
            : issue.message}
        </p>
        {!!issue.episodes?.length && (
          <p className="mt-1 text-xs">
            涉及集数{" "}
            {issue.episodes.map((episode) => `第${episode}集`).join("、")}
          </p>
        )}
        {issue.citations?.map(({ revisionId, episode, quote }, index) => (
          <blockquote
            key={`${revisionId}:${index}`}
            className="mt-1 text-xs opacity-75"
          >
            {episode && `第${episode}集 · `}
            {quote}
          </blockquote>
        ))}
        {issue.evidence && !issue.citations?.length && (
          <blockquote className="mt-1 text-xs opacity-75">
            依据：{issue.evidence}
          </blockquote>
        )}
        {onLocate &&
          located.matched.map((quote, index) => (
            <button
              type="button"
              key={quote}
              className="mt-1 mr-3 text-xs underline"
              onClick={() => onLocate(quote)}
            >
              {located.matched.length > 1
                ? `定位原句 ${index + 1}`
                : "定位到原句"}
            </button>
          ))}
        {issue.why && <p className="mt-1 text-xs">问题原因 · {issue.why}</p>}
        {issue.impact && <p className="mt-1 text-xs">影响 · {issue.impact}</p>}
        {issue.crossEpisode && (
          <p className="mt-1 text-xs">需要跨集核对与修复</p>
        )}
        {issue.acceptance && (
          <p className="mt-1 text-xs">验收标准 · {issue.acceptance}</p>
        )}
        {issue.proposedChange && (
          <p className="mt-1 text-xs">修改建议：{issue.proposedChange}</p>
        )}
        {issue.comparison && (
          <dl className="mt-2 space-y-1 text-xs">
            <dt className="font-medium">修改前</dt>
            <dd>{issue.comparison.before}</dd>
            <dt className="font-medium">修改后建议</dt>
            <dd>{issue.comparison.after}</dd>
          </dl>
        )}
        {issue.repair && (
          <p className="mt-1 text-xs">
            {
              {
                automatic: reviewDimensions ? "可按审核修复" : "可按审核修订",
                author: "需作者确认",
                follow_up: "后续核对",
              }[issue.repair]
            }
          </p>
        )}
        {revisionSelection?.confirmable.includes(i + 1) && (
          <label className="mt-2 flex min-h-10 items-center gap-2 text-sm">
            <input
              type="checkbox"
              checked={revisionSelection.selected.includes(i + 1)}
              disabled={revisionSelection.disabled}
              onChange={() => revisionSelection.toggle(i + 1)}
            />
            纳入本次修复
            <span className="sr-only">（{issue.message}）</span>
          </label>
        )}
        {!!episodeLinks.length && (
          <div className="mt-2 flex flex-wrap gap-x-3 gap-y-1">
            {episodeLinks.map((episode) => (
              <button
                key={episode}
                type="button"
                className="text-xs underline"
                onClick={() => onLocateEpisode?.(episode)}
              >
                前往第 {episode} 集
              </button>
            ))}
          </div>
        )}
        {destination && (
          <button
            type="button"
            className="mt-2 text-xs underline"
            onClick={destination.go}
          >
            {destination.label}
          </button>
        )}
      </li>
    );
  }
}
