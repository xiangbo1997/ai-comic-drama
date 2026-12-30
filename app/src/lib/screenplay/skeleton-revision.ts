import { z } from "zod";
import { skeletonRevisionIssues, WritingSkeletonZ } from "./contracts";
import type { WritingArtifactSnapshot, WritingReview } from "./types";

const edit = {
  issue: z.number().int().min(1).max(100),
  before: z.string().min(1).max(6000),
  after: z.string().max(6000),
  reason: z.string().trim().min(1).max(500),
};
export const SkeletonEditsZ = z.object({
  edits: z
    .array(
      z.discriminatedUnion("section", [
        z.object({ ...edit, section: z.literal("synopsis") }),
        z.object({
          ...edit,
          section: z.literal("character"),
          id: z.string(),
          field: z.enum(["description", "flaw", "arc"]),
        }),
        z.object({
          ...edit,
          section: z.literal("arc"),
          id: z.string(),
          field: z.enum(["start", "turn", "end"]),
        }),
        z.object({
          ...edit,
          section: z.literal("fact"),
          id: z.string(),
          field: z.enum(["value", "evidence", "establishedUnitKey"]),
        }),
        z.object({ ...edit, section: z.literal("text") }),
      ])
    )
    .max(50),
  pending: z.array(z.string().trim().min(1).max(500)).max(20).optional(),
});
export type SkeletonRevisionChange = z.infer<
  typeof SkeletonEditsZ
>["edits"][number];
export interface SkeletonRevisionDetails {
  changes: Array<
    | SkeletonRevisionChange
    | (Pick<SkeletonRevisionChange, "issue" | "before" | "after" | "reason"> & {
        section: "relationship";
        id: string;
        field: "development";
      })
  >;
  directorRound?: number;
  pending: string[];
  textChanges?: SkeletonRevisionChange[];
  issueLocations?: Record<number, string>;
}
function replaceAllScoped(text: string, edits: SkeletonRevisionChange[]) {
  const ranges = edits
    .map((item) => {
      const start = text.indexOf(item.before);
      if (
        start < 0 ||
        text.indexOf(item.before, start + 1) >= 0 ||
        item.before === item.after
      )
        throw new Error("改动的原句无法唯一定位，或改后与原句相同");
      return { start, end: start + item.before.length, after: item.after };
    })
    .sort((left, right) => right.start - left.start);
  let boundary = text.length;
  for (const { start, end, after } of ranges) {
    if (end > boundary) throw new Error("多个改动覆盖同一处原文");
    text = text.slice(0, start) + after + text.slice(end);
    boundary = start;
  }
  return text;
}
export function applySkeletonEdits(
  target: WritingArtifactSnapshot,
  report: WritingReview | null,
  output: z.infer<typeof SkeletonEditsZ>,
  canonical: boolean,
  selectedIssueNumbers?: readonly number[],
  exactIssues?: ReturnType<typeof skeletonRevisionIssues>
) {
  const allowed =
    exactIssues ?? skeletonRevisionIssues(target, report, selectedIssueNumbers);
  const supported = new Map(
    allowed
      .filter((issue) => issue.actionable)
      .map((issue) => [issue.number, issue])
  );
  const data = structuredClone(target.content) as z.infer<
    typeof WritingSkeletonZ
  >;
  const groups = new Map<object, Map<string, SkeletonRevisionChange[]>>();
  const changes = output.edits.filter((item) => item.section !== "text");
  const originalEdits = output.edits.filter((item) => item.section === "text");
  if (!changes.length)
    throw new Error(
      output.pending?.join("、") || "本次审核需要作者决定修订方向"
    );
  if (canonical ? originalEdits.length > 0 : !originalEdits.length)
    throw new Error("人工原稿与结构化改动未同时提供，或结构稿收到多余原文替换");
  if (
    !canonical &&
    changes.some(
      (change) => !originalEdits.some((item) => item.issue === change.issue)
    )
  )
    throw new Error("有结构化改动缺少同一审核项的原稿替换");
  for (const item of output.edits) {
    const issue = supported.get(item.issue);
    if (!issue) throw new Error("改动缺少当前审核的证据");
    if (
      (report?.quality || exactIssues) &&
      !issue.matched.some(
        (quote) =>
          quote.includes(item.before) ||
          // 允许引用所在行的必要上下文，避免把相邻集或段落纳入替换。
          (!/[\r\n]/.test(item.before) && item.before.includes(quote))
      )
    )
      throw new Error(
        `「${issue.location}」的修复未落在审核引用所在段落，请重试`
      );
    if (item.section === "text") {
      if (!changes.some((change) => change.issue === item.issue))
        throw new Error("人工原稿的替换缺少对应结构改动");
      continue;
    }
    const list =
      item.section === "character"
        ? data.characters
        : item.section === "arc"
          ? data.arcs
          : data.facts;
    const row =
      item.section === "synopsis"
        ? data
        : list.find((entry) => entry.id === item.id);
    if (!row) throw new Error("改动引用了不存在的人物、弧光或事实");
    const field = item.section === "synopsis" ? "synopsis" : item.field;
    const byField =
      groups.get(row) ?? new Map<string, SkeletonRevisionChange[]>();
    const scoped = byField.get(field) ?? [];
    scoped.push(item);
    byField.set(field, scoped);
    groups.set(row, byField);
  }
  if (
    exactIssues?.some(
      (issue) => !changes.some((change) => change.issue === issue.number)
    )
  )
    throw new Error("有选中的审核问题未形成有效修改，请核对候选后重试");
  for (const [row, byField] of groups) {
    const fields = row as Record<string, string>;
    for (const [field, edits] of byField)
      fields[field] = replaceAllScoped(fields[field], edits);
  }
  if (!WritingSkeletonZ.safeParse(data).success)
    throw new Error("局部替换后的骨架结构不完整");
  const pending = [
    ...allowed
      .filter(
        (issue) =>
          (!selectedIssueNumbers || issue.actionable) &&
          !changes.some((item) => item.issue === issue.number)
      )
      .map((issue) => `${issue.location}：${issue.message}`),
    ...(output.pending ?? []),
  ];
  return {
    data,
    text: canonical ? undefined : replaceAllScoped(target.text, originalEdits),
    details: {
      changes,
      pending,
      issueLocations: Object.fromEntries(
        allowed
          .filter((issue) =>
            changes.some((change) => change.issue === issue.number)
          )
          .map((issue) => [issue.number, issue.location])
      ),
      ...(originalEdits.length ? { textChanges: originalEdits } : {}),
    } satisfies SkeletonRevisionDetails,
  };
}

// 已有定位意见但只改一个引文无法同步主线和人物时，按现有 ID 更新可写字段。
// 原稿、已确认的事实和人物身份都从服务器复制，不接受模型另建或替换。
const linkedId = z.string().trim().min(1).max(128);
const linkedText = z.string().trim().min(1).max(3000);
export const LinkedSkeletonZ = z
  .object({
    synopsis: z.string().trim().min(20).max(14000),
    characters: z
      .array(
        z
          .object({
            id: linkedId,
            description: linkedText.optional(),
            flaw: linkedText.optional(),
            arc: linkedText.optional(),
          })
          .strict()
      )
      .max(60),
    arcs: z
      .array(
        z
          .object({
            id: linkedId,
            start: linkedText.optional(),
            turn: linkedText.optional(),
            end: linkedText.optional(),
          })
          .strict()
      )
      .max(60),
    relationships: z
      .array(z.object({ id: linkedId, development: linkedText }).strict())
      .max(30),
    resolutions: z
      .array(z.object({ issue: edit.issue, reason: edit.reason }))
      .min(1)
      .max(50),
  })
  .strict();

export function applyLinkedSkeleton(
  target: WritingArtifactSnapshot,
  output: z.infer<typeof LinkedSkeletonZ>,
  issues: ReturnType<typeof skeletonRevisionIssues>,
  rewrite: boolean
) {
  const data = WritingSkeletonZ.parse(target.content);
  const numbers = new Set(issues.map((i) => i.number));
  if (
    !numbers.size ||
    output.resolutions.length !== numbers.size ||
    output.resolutions.some((r) => !numbers.delete(r.issue))
  )
    throw new Error("请逐项说明本次修订如何解决当前复审意见");
  const changes: SkeletonRevisionDetails["changes"] = [];
  const reason = output.resolutions
    .map((r) => r.reason)
    .join("。")
    .slice(0, 500);
  const source = (before: string) => ({
    issue: (
      issues.find((i) => i.matched.some((q) => before.includes(q))) ?? issues[0]
    ).number,
    before,
    reason,
  });
  if (data.synopsis !== output.synopsis) {
    changes.push({
      ...source(data.synopsis),
      section: "synopsis",
      after: output.synopsis,
    });
    data.synopsis = output.synopsis;
  } else if (rewrite) throw new Error("重写没有更新梗概，已保留上一版");
  const seen = new Set<string>();
  function find<T extends { id: string }>(
    rows: T[],
    section: string,
    id: string
  ) {
    const row = rows.find((r) => r.id === id);
    if (!row || seen.has(section + ":" + id))
      throw new Error("续修引用了不存在或重复的人物、弧光或关系");
    seen.add(section + ":" + id);
    return row;
  }
  for (const patch of output.characters) {
    const row = find(data.characters, "character", patch.id);
    for (const field of ["description", "flaw", "arc"] as const) {
      const after = patch[field];
      if (after && after !== row[field]) {
        changes.push({
          ...source(row[field]),
          section: "character",
          id: row.id,
          field,
          after,
        });
        row[field] = after;
      }
    }
  }
  for (const patch of output.arcs) {
    const row = find(data.arcs, "arc", patch.id);
    for (const field of ["start", "turn", "end"] as const) {
      const after = patch[field];
      if (after && after !== row[field]) {
        changes.push({
          ...source(row[field]),
          section: "arc",
          id: row.id,
          field,
          after,
        });
        row[field] = after;
      }
    }
  }
  for (const patch of output.relationships) {
    const row = find(data.relationships ?? [], "relationship", patch.id);
    if (patch.development !== row.development) {
      changes.push({
        ...source(row.development),
        section: "relationship",
        id: row.id,
        field: "development",
        after: patch.development,
      });
      row.development = patch.development;
    }
  }
  if (!changes.length) throw new Error("续修没有形成有效改动，已保留上一版");
  return {
    data: WritingSkeletonZ.parse(data),
    text: undefined,
    details: {
      changes,
      pending: [],
      issueLocations: Object.fromEntries(
        issues.map((i) => [i.number, i.location])
      ),
    } satisfies SkeletonRevisionDetails,
  };
}
