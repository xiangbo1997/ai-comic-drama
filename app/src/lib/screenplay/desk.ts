import {
  currentReview,
  writingReviewCanContinue,
  writingReviewMatchesArtifact,
  WritingUnitZ,
  writingRevisionIssues,
} from "./contracts";
import { writingStoryRequirements } from "./story-requirements";
import type {
  WritingArtifactSnapshot,
  WritingReview,
  WritingSnapshot,
} from "./types";

export interface EndingOption {
  text: string;
  recommended: boolean;
}

/** 旧稿把几个结局写在一段话里。只认 A、B、C 依次出现的写法，认不出就不猜。 */
export function splitEndings(text: string): EndingOption[] {
  const marks = [
    ...text.matchAll(/(?:结局|方案|选项)?\s*([ABC])\s*[：:、.．）)]\s*/g),
  ];
  const start = marks.findIndex((mark) => mark[1] === "A");
  if (start < 0) return [];
  const used = [marks[start]];
  for (const mark of marks.slice(start + 1))
    if (mark[1] === "ABC"[used.length]) used.push(mark);
  if (used.length < 2) return [];
  return used.map((mark, index) => {
    const body = text
      .slice(mark.index + mark[0].length, used[index + 1]?.index)
      .trim();
    return {
      text: (body.match(/^[^。！？\n]+[。！？]?/)?.[0] ?? body)
        .trim()
        .slice(0, 200),
      recommended: body.includes("推荐") && !/不推荐/.test(body),
    };
  });
}

/** 作者还没定结局时，故事结构里可选的结局。null 表示不需要作者选。 */
export function endingChoice(snapshot: WritingSnapshot): {
  options: EndingOption[];
  /** 稿子已经只按推荐的写。旧稿并列写了几个结局时为 false。 */
  settled: boolean;
} | null {
  const skeleton = snapshot.artifacts.find(({ kind }) => kind === "skeleton");
  if (
    !skeleton?.revisionId ||
    writingStoryRequirements(snapshot.title, snapshot.settings).ending
      .status === "decided"
  )
    return null;
  const { endingOptions, ending, synopsis } = skeleton.content;
  const written = Array.isArray(endingOptions)
    ? endingOptions.filter((item): item is string => typeof item === "string")
    : [];
  if (written.length > 1)
    return {
      options: written.map((text, index) => ({
        text,
        recommended: index === 0,
      })),
      settled: true,
    };
  const found = [ending, synopsis, skeleton.text]
    .filter((item): item is string => typeof item === "string")
    .map(splitEndings)
    .find((options) => options.length);
  if (found) {
    const pick = Math.max(
      0,
      found.findIndex((option) => option.recommended)
    );
    return {
      options: found.map((option, index) => ({
        ...option,
        recommended: index === pick,
      })),
      settled: false,
    };
  }
  return { options: [], settled: true };
}

/** 定稿页只先说一件事：最弱的地方和怎么改。 */
export function reviewHighlight(review: WritingReview) {
  const scored = review.dimensions.filter(
    (item): item is typeof item & { score: number } => item.score !== null
  );
  const weakest = scored.length
    ? scored.reduce((low, item) => (item.score < low.score ? item : low))
    : undefined;
  const rank = { critical: 0, warning: 1, suggestion: 2 };
  const issue = review.issues
    .filter((item) => !item.followUp)
    .sort(
      (left, right) =>
        rank[left.severity] - rank[right.severity] ||
        (left.priority ?? "P3").localeCompare(right.priority ?? "P3")
    )[0];
  return { weakest, issue };
}

/** 生产进度只知道正文能否用于分镜，审核进度还要看本集原稿、报告和后台任务。 */
export function episodeScriptReview(
  draft: Pick<
    WritingSnapshot,
    "artifacts" | "activeJob" | "pictureRecheck" | "jobs"
  >,
  unitKey: string,
  revisionId?: string
) {
  const script = draft.artifacts.find(
    (a) =>
      a.kind === "script" &&
      a.unitKey === unitKey &&
      a.revisionId === revisionId
  );
  if (!script?.revisionId) return;
  const active = draft.activeJob;
  if (
    active?.artifactKind === "script" &&
    active.unitKey === unitKey &&
    active.targetRevisionId === revisionId
  ) {
    if (active.pictureRecheck) return "checking_pictures";
    return active.action === "review" ? "checking" : "editing";
  }
  if (
    draft.jobs.some(
      (j) =>
        j.status === "UNKNOWN" &&
        j.unitKey === unitKey &&
        j.targetRevisionId === revisionId
    )
  )
    return "unknown";
  if (
    script.stale ||
    script.projectionStatus !== "current" ||
    (script.review && !writingReviewMatchesArtifact(script))
  )
    return "stale";
  if (!script.review) return "unchecked";
  if (
    script.review.readthroughPending?.length ||
    script.review.status === "unknown"
  )
    return "incomplete";
  if (script.review.status === "needs_review") {
    const check = draft.pictureRecheck;
    return check?.unitKey === unitKey &&
      check.revisionId === revisionId &&
      check.reviewId === script.review.id
      ? "pictures"
      : "issues";
  }
}

export function scriptCheck(script: WritingArtifactSnapshot | undefined) {
  const review = writingReviewMatchesArtifact(script)
    ? script?.review
    : undefined;
  const issues = writingRevisionIssues(script);
  const required = issues.some((issue) => issue.actionable);
  // 只剩建议时，作者点了“按意见修改”才算选中。
  const suggested = required
    ? []
    : issues.filter((issue) => issue.canConfirm).map(({ number }) => number);
  return {
    review,
    pass: !!script && currentReview(script),
    fixable: required || suggested.length > 0,
    suggested,
  };
}

/** 分集安排写好后，每集一张卡：发生什么、结尾留下什么悬念。 */
export function episodeCards(snapshot: WritingSnapshot) {
  const plan = snapshot.artifacts.find(
    ({ kind, revisionId }) => kind === "plan" && revisionId
  );
  if (!plan || !Array.isArray(plan.content.units)) return [];
  return WritingUnitZ.array()
    .catch([])
    .parse(plan.content.units)
    .map((unit) => {
      const outline = snapshot.artifacts.find(
        (a) => a.kind === "outline" && a.unitKey === unit.key && !a.stale
      )?.content.hook;
      return {
        key: unit.key,
        order: unit.order,
        title: unit.title,
        summary: unit.summary,
        hook:
          typeof outline === "string" && outline.trim()
            ? outline
            : (unit.dramaticBeat?.hook ?? ""),
      };
    });
}

/** 导演查过也改过，仍要作者点头的那个问题。没有时点“继续写”就会自动处理。 */
export function questionForAuthor(snapshot: WritingSnapshot) {
  const stuck = blockedDraft(snapshot);
  if (!stuck?.issue || stuck.artifact.locked) return undefined;
  const checked = snapshot.jobs.some(
    (job) =>
      job.directorContinuation &&
      job.action === "review" &&
      job.targetRevisionId === stuck.artifact.revisionId
  );
  return checked ? { ...stuck, issue: stuck.issue } : undefined;
}

/** 写作停下时卡在哪一份、哪一个问题。一次只拿一个问题问作者。 */
export function blockedDraft(snapshot: WritingSnapshot) {
  if (snapshot.activeJob) return undefined;
  const order = ["skeleton", "plan", "outline", "beats", "script"];
  const unit = (key: string) =>
    snapshot.units.find((item) => item.key === key)?.order ?? 0;
  const artifact = snapshot.artifacts
    .filter(
      (a) =>
        a.kind !== "idea" &&
        a.revisionId &&
        !currentReview(a) &&
        !writingReviewCanContinue(a) &&
        writingReviewMatchesArtifact(a)
    )
    .sort(
      (left, right) =>
        unit(left.unitKey) - unit(right.unitKey) ||
        order.indexOf(left.kind) - order.indexOf(right.kind)
    )[0];
  if (!artifact?.review) return undefined;
  return { artifact, issue: reviewHighlight(artifact.review).issue };
}
