import { z } from "zod";
import type { selectedWritingRepairIssues } from "./contracts";
import { repairFields, uniqueRepairMatch } from "./repair-anchors";
import type { WritingArtifactSnapshot } from "./types";

export const SelectedRepairEditsZ = z.object({
  edits: z
    .array(
      z.object({
        issueId: z.string().min(1).max(120),
        field: z.string().min(1).max(300),
        before: z.string().min(4).max(2000),
        after: z.string().max(4000),
      })
    )
    .min(1)
    .max(50),
});

type RepairEdit = z.infer<typeof SelectedRepairEditsZ>["edits"][number];

function replaceEdits(text: string, edits: readonly RepairEdit[]) {
  const positions = edits
    .map((edit) => ({ ...edit, start: text.indexOf(edit.before) }))
    .sort((a, b) => b.start - a.start);
  let lastStart = text.length;
  for (const { start, before, after } of positions) {
    const end = start + before.length;
    if (end > lastStart)
      throw new Error("多处修复的原文范围重叠，请缩小本轮修复范围");
    text = text.slice(0, start) + after + text.slice(end);
    lastStart = start;
  }
  return text;
}

export function applySelectedRepair(
  target: WritingArtifactSnapshot,
  issues: ReturnType<typeof selectedWritingRepairIssues>,
  { edits }: z.infer<typeof SelectedRepairEditsZ>,
  format: (content: Record<string, unknown>) => string
) {
  const issueById = new Map(issues.map((issue) => [issue.id, issue]));
  const fieldByPath = new Map(
    repairFields(target).map((field) => [field.path.join("."), field])
  );
  const fieldEdits = new Map<string, RepairEdit[]>();
  for (const edit of edits) {
    const issue = issueById.get(edit.issueId);
    const field = fieldByPath.get(edit.field);
    if (
      !issue ||
      !field ||
      !uniqueRepairMatch(field.text, edit.before) ||
      edit.before === edit.after ||
      !issue.matched.some(
        (quote) =>
          quote.includes(edit.before) ||
          (!/[\r\n]/.test(edit.before) && edit.before.includes(quote))
      )
    )
      throw new Error("候选改动超出所选审核问题的原文范围，请缩小修改后重试");
    fieldEdits.set(edit.field, [...(fieldEdits.get(edit.field) ?? []), edit]);
  }
  if (issues.some((issue) => !edits.some((edit) => edit.issueId === issue.id)))
    throw new Error("有选中的审核问题未形成有效修改，请缩小选择后重试");

  const content = structuredClone(target.content);
  if (target.kind === "script" || target.kind === "idea") {
    const text = replaceEdits(target.text, edits);
    content.text = text;
    if (target.kind === "script" && Array.isArray(content.events)) {
      for (const event of content.events) {
        if (typeof event.evidence !== "string" || text.includes(event.evidence))
          continue;
        const matched = edits.filter((edit) =>
          uniqueRepairMatch(event.evidence, edit.before)
        );
        event.evidence = replaceEdits(event.evidence, matched);
      }
    }
    return { content, text };
  }

  for (const [fieldId, changes] of fieldEdits) {
    const { path, text } = fieldByPath.get(fieldId)!;
    let row = content;
    for (const key of path.slice(0, -1))
      row = row[key] as Record<string, unknown>;
    row[path.at(-1)!] = replaceEdits(text, changes);
  }

  if (target.text === JSON.stringify(target.content, null, 2))
    return { content, text: JSON.stringify(content, null, 2) };
  if (target.text === format(target.content))
    return { content, text: format(content) };
  const visible = edits.filter((edit) => target.text.includes(edit.before));
  if (visible.some((edit) => !uniqueRepairMatch(target.text, edit.before)))
    throw new Error("人工稿原文不能唯一定位所选改动，请先定位原句再修复");
  return { content, text: replaceEdits(target.text, visible) };
}
