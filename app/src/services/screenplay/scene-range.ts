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
  request: {
    wholeEpisode?: boolean;
    selection?: SceneSelection;
    episode?: number;
    scene?: number;
  }
) {
  const s = request.selection;
  const episode = s?.episode ?? request.episode;
  const scene = s?.scene ?? request.scene;
  if (request.wholeEpisode || s?.wholeEpisode) {
    const units = draft.units.filter((u) => !episode || u.order === episode);
    if (units.length !== 1) return;
    const a = draft.artifacts.find(
      (a) => a.kind === "script" && a.unitKey === units[0].key
    );
    if (!a?.revisionId || !a.text.trim()) return;
    const fixed: SceneSelection = {
      workspaceId: draft.id,
      revisionId: a.revisionId,
      episode: units[0].order,
      scene: 0,
      wholeEpisode: true,
      start: 0,
      end: a.text.trimEnd().length,
      digest: stableHash(a.text.trimEnd()),
    };
    if (s && stableHash(s) !== stableHash(fixed)) throw Error(reselect);
    return fixed;
  }
  if (!scene) return;
  const matches = draft.artifacts.flatMap((a) =>
    a.kind !== "script" || !a.revisionId
      ? []
      : screenplayScenes(a.text)
          .filter(
            (h) =>
              h.scene === scene &&
              (!episode || episode === h.episode) &&
              draft.units.some(
                (u) => u.key === a.unitKey && u.order === h.episode
              )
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
    impacts: z
      .array(
        z.object({
          episode: z.number().int().positive(),
          scene: z.number().int().positive(),
          quote: z.string().trim().min(2).max(300),
          reason: z.string().trim().min(1).max(300),
        })
      )
      .max(12)
      .default([]),
  })
  .strict();
export function composeScene(
  source: string,
  selection: SceneSelection,
  answer: unknown,
  draft?: WritingSnapshot
): SceneEdit {
  const { text, impacts: evidence } = Answer.parse(answer);
  const impacts = evidence.flatMap((i) => {
    if (
      i.episode === selection.episode &&
      (selection.wholeEpisode || i.scene === selection.scene)
    )
      return [];
    const unit = draft?.units.find((u) => u.order === i.episode);
    const script =
      i.episode === selection.episode
        ? source
        : draft?.artifacts.find(
            (a) => a.kind === "script" && a.unitKey === unit?.key
          )?.text;
    return script &&
      screenplayScenes(script).some(
        (h) =>
          h.episode === i.episode &&
          h.scene === i.scene &&
          h.text.includes(i.quote)
      )
      ? [
          "第" +
            i.episode +
            "集第" +
            i.scene +
            "场「" +
            i.quote +
            "」" +
            i.reason,
        ]
      : [];
  });
  const before = source.slice(selection.start, selection.end);
  if (
    !text.trim() ||
    text === before ||
    stableHash(before) !== selection.digest ||
    (!selection.wholeEpisode &&
      /^[\t 　]*(?:场\s*)?\d+[-－—–]\d+|^[\t 　]*第.{1,6}[场集]/mu.test(
        text
      )) ||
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

// 以当前版本原句和场号双重核对。其他场可正常复审，删除或重排受保护场也须经作者确认。
export function touchesProtectedScene(
  a: WritingSnapshot["artifacts"][number] | undefined,
  next: string
) {
  if (!a?.protectedScenes?.length) return false;
  const before = screenplayScenes(a.text),
    after = screenplayScenes(next);
  return a.protectedScenes.some((scene) => {
    const original = before.find((h) => h.scene === scene);
    const updated = after.filter((h) => h.scene === scene);
    if (
      !original ||
      updated.length !== 1 ||
      before.indexOf(original) !== after.indexOf(updated[0]) ||
      original.text.trimEnd() !== updated[0].text.trimEnd()
    )
      return true;
    return a.review?.issues.some(
      (i) =>
        i.location.includes(original.heading) ||
        new RegExp(
          "(?:第\\s*" +
            scene +
            "\\s*场|" +
            original.episode +
            "[-－—–]" +
            scene +
            "(?!\\d))",
          "u"
        ).test(i.location) ||
        (!!i.evidence?.trim() && original.text.includes(i.evidence.trim()))
    );
  });
}
