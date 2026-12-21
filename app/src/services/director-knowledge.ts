import { stableHash } from "@/lib/stable-hash";
import { parseStoryBible } from "@/types/series-bible";
import type {
  DirectorKnowledgeItem as Item,
  Gate,
} from "@/lib/director-stages";
import { roles } from "@/lib/director-stages";
import type { DirectorFacts } from "./director-pipeline";

type Entry = Partial<Omit<Item, "id" | "gate" | "subject" | "value">>;
export const cleanDirectorText = (x: string) =>
  x.replace(/https?:\/\/\S+|\b(?:sk-|Bearer\s+)\S+/gi, "[已隐藏]").trim();
export function knowledgeIndex(f: DirectorFacts) {
  const now = new Date().toISOString();
  const items: Item[] = [];
  const seen = new Set<string>();
  const conflicts: string[] = [];
  let truncated = !!f.truncated;
  function add(
    gate: Gate,
    subject: string,
    raw: string | undefined,
    entry: Entry = {}
  ) {
    if (!raw?.trim()) return;
    const short = (text: string, n: number) => {
      if (text.length > n) truncated = true;
      return cleanDirectorText(text).slice(0, n);
    };
    const value = short(raw, 300);
    const source = entry.source ?? "project";
    const confidence = entry.confidence ?? "confirmed";
    const sourceId = entry.sourceId ?? f.scopeId;
    const key = short(subject, 100);
    const authority = entry.locked
      ? 100
      : confidence === "unknown"
        ? 0
        : confidence === "inferred"
          ? 10
          : source === "user"
            ? 60
            : confidence === "reviewed"
              ? 90
              : 80;
    const scopeId = entry.scopeId ?? f.scopeId;
    const predicate = entry.predicate ?? "内容";
    const id = stableHash([
      gate,
      scopeId,
      key,
      predicate,
      source,
      sourceId,
      entry.revisionId,
      raw,
    ]).slice(0, 24);
    if (seen.has(id)) return;
    seen.add(id);
    // 不把原始 JSON、任务输入、签名地址或模型配置交给对话模型。
    items.push({
      id,
      gate,
      subject: key,
      value,
      scope: f.scope,
      scopeId,
      sourceId,
      source,
      kind: "fact",
      status: "active",
      locked: false,
      confidence,
      authority,
      predicate,
      createdAt: now,
      updatedAt: now,
      ...entry,
      evidence: entry.evidence?.map((e) => ({
        location: short(e.location, 100),
        quote: short(e.quote, 180),
      })) ?? [{ location: key, quote: value.slice(0, 160) }],
    });
  }
  add("G0", "作品", f.title);
  add("G0", "画风", f.style);
  add("G0", "画幅", f.aspect);
  add(
    "G0",
    "需求",
    f.requirements,
    f.writing
      ? {
          source: "revision",
          sourceId: f.writing.id,
          revisionId: String(f.writing.version),
        }
      : {}
  );
  add("G0", "受众", f.run?.brief.audience);
  const bible = parseStoryBible(f.bible);
  const series: Entry = f.seriesId
    ? {
        scope: "series",
        scopeId: f.seriesId,
        sourceId: f.seriesId,
        revisionId: f.seriesVersion,
      }
    : {};
  add("G1", "主题", bible.theme, series);
  add("G1", "世界规则", bible.worldSetting?.rules, series);
  add("G1", "世界观", f.worldview ?? bible.worldSetting?.lore, series);
  add("G9", "色彩", bible.colorScript?.overallTone, series);
  for (const c of bible.characters.slice(0, 20)) {
    add("G1", c.name, c.state, { ...series, predicate: "人物状态" });
    add("G8", c.name, c.forbiddenChanges, {
      ...series,
      kind: "constraint",
      predicate: "不可违背",
    });
  }
  for (const p of bible.props.slice(0, 15))
    add("G9", p.name, p.description, { ...series, predicate: "道具" });
  for (const t of bible.threads.filter((t) => t.status === "open").slice(0, 12))
    add("G2", t.title, "第" + t.plantedEpisode + "集埋设，尚未回收", {
      ...series,
      predicate: "伏笔",
    });
  if (
    bible.characters.length > 20 ||
    bible.props.length > 15 ||
    bible.threads.length > 12
  )
    truncated = true;
  const memory = f.memory;
  if (memory) {
    const rows = memory.content
      .split(/\n/u)
      .map((s) => s.trim())
      .filter(Boolean);
    if (rows.length > 50) truncated = true;
    for (const [i, line] of rows.slice(-50).entries()) {
      const parts = line.match(/^([^:：]{1,50})[:：]\s*(.+)$/u);
      add("G0", parts?.[1]?.trim() ?? "偏好 " + (i + 1), parts?.[2] ?? line, {
        ...series,
        source: "user",
        kind: "preference",
        revisionId: String(memory.version),
        sourceId: memory.id ?? f.scopeId,
      });
    }
  }
  function finish() {
    const resolved = new Map<string, Item>();
    for (const k of items) {
      if (
        k.status !== "active" ||
        k.confidence === "inferred" ||
        k.confidence === "unknown"
      )
        continue;
      // 这些规格继承自系列；局部覆盖必须明示。人物状态和镜头事实仍按各自范围区分。
      const inherited =
        ["画风", "画幅", "主题", "世界观", "世界规则", "色彩"].includes(
          k.subject
        ) && ["project", "user"].includes(k.source);
      const key = JSON.stringify([
        ...(inherited ? ["shared"] : [k.scope, k.scopeId]),
        k.subject,
        k.predicate,
      ]);
      const prev = resolved.get(key);
      if (!prev) {
        resolved.set(key, k);
        continue;
      }
      if (prev.value === k.value) continue;
      const winner = prev.authority > k.authority ? prev : k;
      const loser = winner === k ? prev : k;
      loser.status = "superseded";
      resolved.set(key, winner);
      conflicts.push(
        (
          k.subject +
          "在 " +
          prev.gate +
          " 和 " +
          k.gate +
          " 的记录不一致。保留“" +
          winner.value.slice(0, 52) +
          "”，请核对“" +
          loser.value.slice(0, 52) +
          "”。"
        ).slice(0, 320)
      );
    }
    for (const [id, r] of Object.entries(roles))
      add(id as Gate, r.agent, r.check, {
        source: "skill",
        scope: "global",
        scopeId: r.skill,
        sourceId: r.skill,
        confidence: "inferred",
        kind: "suggestion",
      });
    const ordered = items.sort((a, b) => b.authority - a.authority);
    return {
      knowledge: ordered.slice(0, 180),
      conflicts: conflicts.slice(0, 8),
      truncated: truncated || ordered.length > 180 || conflicts.length > 8,
    };
  }
  return {
    add,
    finish,
    omit: () => {
      truncated = true;
    },
  };
}
