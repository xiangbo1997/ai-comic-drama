import type {
  WritingArtifactKind,
  WritingGenerationContext,
  WritingIssue,
} from "@/lib/screenplay/types";

/** 写作上下文精简默认关闭，真实对比通过后再打开。规则见主文档 A9。 */
export const contextTrimEnabled = (
  ctx?: Pick<WritingGenerationContext, "trimContext">
) => ctx?.trimContext ?? process.env.SCREENPLAY_CONTEXT_TRIM === "1";

type Row = Record<string, unknown>;
const isRow = (value: unknown): value is Row =>
  !!value && typeof value === "object" && !Array.isArray(value);
const same = (a: unknown, b: unknown) =>
  a !== undefined && JSON.stringify(a) === JSON.stringify(b);
const without = (row: Row, keys: readonly string[]) =>
  Object.fromEntries(
    Object.entries(row).filter(([key]) => !keys.includes(key))
  );

// 只用于核对和记账，写作与审核都不读。版本编号是引文定位的依据，不在此列。
const REVIEW_BOOKKEEPING = [
  "contentHash",
  "dependenciesHash",
  "readManifest",
  "referenceManifest",
  "model",
  "editorialReviewer",
  "reviewSkill",
  "createdAt",
];

/** 展示用的 evidence 是逐条引文拼成的，引文已单独列出时不再重复。 */
function repeatsQuotes(evidence: unknown, quotes: string[]) {
  if (typeof evidence !== "string" || !quotes.length) return false;
  return (
    evidence === quotes.join("\n") ||
    evidence === quotes.map((quote) => `“${quote}”`).join("\n")
  );
}

function trimIssue(issue: unknown, targetRevisionId: unknown): unknown {
  if (!isRow(issue)) return issue;
  const citations = Array.isArray(issue.citations)
    ? (issue.citations as NonNullable<WritingIssue["citations"]>)
    : [];
  const matched = Array.isArray(issue.matched)
    ? (issue.matched as string[])
    : [];
  const targetQuotes = citations
    .filter(({ revisionId }) => revisionId === targetRevisionId)
    .map(({ quote }) => quote);
  const result = { ...issue };
  if (
    repeatsQuotes(issue.evidence, matched) ||
    repeatsQuotes(
      issue.evidence,
      citations.map(({ quote }) => quote)
    ) ||
    repeatsQuotes(issue.evidence, targetQuotes)
  )
    delete result.evidence;
  if (matched.length && citations.length) {
    // matched 已逐字给出本版原句。其他稿件的引文仍要保留出处。
    const rest = citations.filter(
      ({ revisionId, quote }) =>
        revisionId !== targetRevisionId || !matched.includes(quote)
    );
    if (rest.length) result.citations = rest;
    else delete result.citations;
  }
  return result;
}

function trimReview(
  review: unknown,
  targetRevisionId: unknown,
  listed: Row[] = []
): unknown {
  if (!isRow(review)) return review;
  const result = without(review, REVIEW_BOOKKEEPING);
  if (!Array.isArray(review.issues)) return result;
  const repeated = (issue: unknown) =>
    isRow(issue) &&
    listed.some((item) =>
      issue.id !== undefined
        ? item.id === issue.id
        : item.message === issue.message &&
          item.location === issue.location &&
          item.proposedChange === issue.proposedChange
    );
  result.issues = review.issues
    .filter((issue) => !repeated(issue))
    .map((issue) => trimIssue(issue, targetRevisionId));
  return result;
}

/**
 * 去掉确定重复和用不上的内容，返回新对象，不改原资料。
 * 引文来源、版本核对和入库都使用未精简的资料，这里只决定发给模型的文字。
 */
export function trimWritingPayload<T extends object>(
  payload: T,
  format: (kind: WritingArtifactKind, content: Row) => string
): T {
  const source = payload as Row;
  const target = source.targetRevisionId;
  const result: Row = { ...source };

  const trimArtifact = (item: unknown): unknown => {
    if (!isRow(item)) return item;
    const next = without(item, ["hash"]);
    if (isRow(item.review)) next.review = trimReview(item.review, target);
    if (!isRow(item.content) || typeof item.text !== "string") return next;
    if (item.kind === "script") {
      if (item.content.text === item.text)
        next.content = without(item.content, ["text"]);
      return next;
    }
    // 当前稿要逐字引用和修改，两种写法都留。上游只在结构版能还原同一段文字时去掉文字版。
    if (
      item.id === target ||
      !["skeleton", "plan", "outline", "beats"].includes(String(item.kind))
    )
      return next;
    let text: string | undefined;
    try {
      text = format(item.kind as WritingArtifactKind, item.content);
    } catch {
      // 旧稿不符合现行结构，保留原文。
    }
    if (text === item.text || !item.text) delete next.text;
    return next;
  };

  if (Array.isArray(source.artifacts))
    result.artifacts = source.artifacts.map(trimArtifact);
  if (source.originalSkeleton)
    result.originalSkeleton = trimArtifact(source.originalSkeleton);

  const listed = Array.isArray(source.revisionIssues)
    ? source.revisionIssues.filter(isRow)
    : [];
  if (listed.length)
    result.revisionIssues = listed.map((issue) => trimIssue(issue, target));
  for (const key of ["previousReview", "priorRepairReview", "skeletonReview"])
    if (source[key])
      result[key] = trimReview(
        source[key],
        target,
        key === "previousReview" ? listed : []
      );

  if (isRow(source.settings)) {
    const requirements = isRow(source.storyRequirements)
      ? source.storyRequirements
      : {};
    result.settings = Object.fromEntries(
      Object.entries(source.settings).filter(
        ([key, value]) =>
          !/(?:config|model)Id$/i.test(key) &&
          !same(value, requirements[key === "storyBrief" ? "brief" : key])
      )
    );
  }
  return result as T;
}

/** 各部分的字符数，只有数字，供日志和对比工具使用。 */
export function measureWritingPayload(payload: object): Record<string, number> {
  const sizes: Record<string, number> = {};
  const count = (key: string, value: unknown) => {
    const size = JSON.stringify(value)?.length ?? 0;
    if (size) sizes[key] = (sizes[key] ?? 0) + size;
  };
  for (const [key, value] of Object.entries(payload))
    if (key === "artifacts" && Array.isArray(value))
      for (const item of value) count(`artifacts.${item?.kind}`, item);
    else count(key, value);
  return sizes;
}
