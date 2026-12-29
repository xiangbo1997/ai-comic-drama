import { z } from "zod";
import { stableHash } from "@/lib/stable-hash";
import { checkTextSafety } from "@/lib/content-safety";
import { writingHistoryDiff } from "@/lib/screenplay/history-diff";
import { bodyOffsets, screenplayScenes } from "@/lib/screenplay/scenes";
import type { WritingSnapshot } from "@/lib/screenplay/types";
import type { SceneSelection, SceneEdit } from "@/lib/screenplay/scene-edit";

export const reselect = "正文或选区已变化，请刷新剧本并重新选择。";
export function resolveScene(
  draft: WritingSnapshot,
  request: { selection?: SceneSelection; episode?: number; scene?: number }
) {
  const s = request.selection;
  const episode = s?.episode ?? request.episode;
  const scene = s?.scene ?? request.scene;
  if (!scene) return;
  const matches = draft.artifacts.flatMap((a) =>
    a.kind !== "script" || !a.revisionId
      ? []
      : screenplayScenes(a.text)
          .filter(
            (h) =>
              h.scene === scene &&
              (!episode || episode === h.episode) &&
              a.unitKey === "episode-" + h.episode
          )
          .map((h) => ({ a, h }))
  );
  if (matches.length !== 1) {
    if (s) throw Error(reselect);
    return;
  }
  const { a, h } = matches[0];
  const { start: from, end: to } = bodyOffsets(h);
  const start = s?.start ?? from,
    end = s?.end ?? to;
  if (
    start < from ||
    end > to ||
    start >= end ||
    !a.text.slice(start, end).trim()
  )
    throw Error(reselect);
  const fixed = {
    workspaceId: draft.id,
    revisionId: a.revisionId,
    episode: h.episode,
    scene: h.scene,
    start,
    end,
    digest: stableHash(a.text.slice(start, end)),
  };
  if (s && stableHash(s) !== stableHash(fixed)) throw Error(reselect);
  return fixed;
}
const Answer = z
  .object({
    text: z.string().min(1).max(50000),
    impacts: z.array(z.string().max(300)).max(12).default([]),
  })
  .strict();
export function composeScene(
  source: string,
  selection: SceneSelection,
  answer: unknown
): SceneEdit {
  const { text, impacts } = Answer.parse(answer);
  const before = source.slice(selection.start, selection.end);
  if (
    !text.trim() ||
    text === before ||
    stableHash(before) !== selection.digest ||
    /^[\t 　]*(?:场\s*)?\d+[-－—–]\d+|^[\t 　]*第.{1,6}[场集]/mu.test(text) ||
    !checkTextSafety(JSON.stringify(answer)).safe ||
    source.length - before.length + text.length > 100000
  )
    throw Error(reselect);
  const changes: SceneEdit["changes"] = [];
  let line = 0,
    group: SceneEdit["changes"][number] | undefined;
  for (const d of writingHistoryDiff(before, text.trimEnd())) {
    if (d.kind === "same") {
      line++;
      group = undefined;
      continue;
    }
    if (!group) {
      group = { line, before: [], after: [] };
      changes.push(group);
    }
    if (d.kind === "removed") {
      group.before.push(d.text);
      line++;
    } else group.after.push(d.text);
  }
  if (!changes.length) throw Error(reselect);
  // 相邻两行分别改写时也允许作者只接受其中一行。
  const parts = changes.flatMap((c) =>
    c.before.length === c.after.length
      ? c.before.map((v, i) => ({
          line: c.line + i,
          before: [v],
          after: [c.after[i]],
        }))
      : [c]
  );
  return { selection, changes: parts, impacts, status: "candidate" };
}
export function selectedEdits(
  source: string,
  edit: SceneEdit,
  accept: number[]
) {
  const { start, end, digest } = edit.selection;
  const raw = source.slice(start, end);
  if (
    stableHash(raw) !== digest ||
    new Set(accept).size !== accept.length ||
    accept.some((i) => !edit.changes[i])
  )
    throw Error(reselect);
  const eol = source.includes("\r\n") ? "\r\n" : "\n";
  const lines = raw.split(/\r?\n/);
  for (const i of [...accept].sort((a, b) => b - a)) {
    const change = edit.changes[i];
    lines.splice(change.line, change.before.length, ...change.after);
  }
  const result = source.slice(0, start) + lines.join(eol) + source.slice(end);
  const heads = (t: string) => screenplayScenes(t).map((h) => h.heading);
  if (
    result.length > 100000 ||
    stableHash(heads(source)) !== stableHash(heads(result))
  )
    throw Error(reselect);
  return result;
}
