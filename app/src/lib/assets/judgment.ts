import { z } from "zod";
import { assetIdentity, type EpisodeItem } from "./episode-list";
type Evidence = {
  key: string;
  visible: string;
  originals: string[];
  characters?: string[];
  speaker?: string;
  dialogue?: unknown;
};
const Item = z.object({
  kind: z.enum(["character", "location", "prop"]),
  aliases: z.array(z.string().trim().min(1).max(120)).max(15).optional(),
  name: z.string().trim().min(1).max(120),
  method: z
    .enum(["image", "reuse", "track", "overlay", "voice", "describe", "check"])
    .catch("check"),
  reason: z.string().trim().min(1).max(600),
  appearances: z
    .array(
      z.object({ shot: z.string(), quote: z.string().trim().min(1).max(1000) })
    )
    .min(1)
    .max(500),
});
export function decideAssets(
  raw: string,
  shots: Evidence[],
  rejected: string[] = []
) {
  const items = z
    .object({ items: z.array(z.unknown()).max(400) })
    .parse(
      JSON.parse(
        raw.trim().replace(/^\x60\x60\x60(?:json)?\s*|\s*\x60\x60\x60$/giu, "")
      )
    ).items;
  const sources = new Map(shots.map((s) => [s.key, s]));
  const decisions = new Map<string, EpisodeItem>();
  for (const row of items) {
    const item = Item.safeParse(row).data;
    if (!item) {
      rejected.push("items." + items.indexOf(row));
      continue;
    }
    const { name, kind, method, reason } = item;
    const valid = item.appearances.filter(({ shot, quote }) => {
      const s = sources.get(shot);
      const label = [name, ...(item.aliases ?? [])].find((n) =>
        quote.includes(n)
      );
      if (!s || !label) return false;
      if (
        method === "voice" &&
        kind === "character" &&
        (s.speaker === label ||
          s.speaker === name ||
          (Array.isArray(s.dialogue) &&
            s.dialogue.some((d) => d.speaker === name || d.speaker === label)))
      )
        return (
          s.originals.some((o) => o.includes(quote)) ||
          !!JSON.stringify(s.dialogue)?.includes(quote)
        );
      if (!s.visible) return false;
      if (
        kind === "prop" &&
        !s.visible
          .replace(/「[^」]*」|『[^』]*』|“[^”]*”|"[^"]*"/gu, "")
          .includes(label)
      )
        return false;
      if (
        kind === "character" &&
        s.characters?.length &&
        !s.characters.includes(name) &&
        !s.characters.includes(label)
      )
        return false;
      return (
        s.visible.includes(quote) ||
        s.originals.some((o) => o.includes(quote) && s.visible.includes(label))
      );
    });
    for (const appearance of item.appearances)
      if (!valid.includes(appearance))
        rejected.push(name + " · " + appearance.shot.slice(0, 120));
    if (!valid.length) continue;
    const id = assetIdentity(kind, name);
    const old = decisions.get(id);
    const appearances = [
      ...new Map(
        [...(old?.appearances ?? []), ...valid].map((a) => [
          a.shot + "\n" + a.quote,
          a,
        ])
      ).values(),
    ];
    const keys = [...new Set(appearances.map((a) => a.shot))];
    const chosen = old && old.method !== method ? "check" : method;
    decisions.set(id, {
      id,
      aliases: item.aliases,
      name,
      kind,
      method: chosen,
      reason:
        old && old.method !== method
          ? "同一主体处理建议不一致，请核对。" + reason
          : reason,
      selected: chosen !== "describe" && chosen !== "check",
      score: 0,
      shots: keys,
      occurrences: keys.length,
      appearances,
    });
  }
  if (items.length && !items.some((i) => Item.safeParse(i).success))
    throw Error("没有可读的资产判断。");
  return [...decisions.values()];
}
