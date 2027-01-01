import { imageMethod, type EpisodeItem } from "./episode-list";

const MAX_USE = 36;
/** 给作者看的一句用途。编号、内部标记和引文不带出来（文档 F0.4 第 6 条）。 */
function use(reason: string) {
  const text = reason
    .replace(/[（(][^（）()]*[）)]/gu, "")
    .replace(/(?:标记|记为|归为)?\s*\bcheck\b/giu, "")
    .replace(/(?<![A-Za-z0-9])[A-Z]{1,2}\d{1,3}(?![A-Za-z0-9])[、，,\s]*/gu, "")
    .replace(/「[^」]*」|“[^”]*”/gu, "")
    .trim()
    .split(/[。；;\n]/u)[0]
    .replace(/^[，,、\s]+|[，,、\s]+$/gu, "");
  return text.length > MAX_USE ? text.slice(0, MAX_USE) + "…" : text;
}
const plainName = (name: string) =>
  name.replace(/^[A-Z]{1,2}\d{1,3}[\s·:：_-]*/u, "") || name;

/** 按作者要做的事分三组，每项一行。 */
export function listSummary(items: EpisodeItem[]) {
  const group = (title: string, chosen: EpisodeItem[], detailed: boolean) =>
    chosen.length
      ? [
          `${title}（${chosen.length} 项）`,
          ...(detailed
            ? chosen.map((i) => {
                const why = use(i.reason);
                return `- ${plainName(i.name)}${i.mediaId ? "，已有图" : ""}${why ? "，" + why : ""}`;
              })
            : [chosen.map((i) => plainName(i.name)).join("、")]),
        ]
      : [];
  const images = items.filter((i) => imageMethod(i.method));
  const tracked = items.filter((i) => ["track", "check"].includes(i.method));
  return [
    ...group("要出参考图", images, true),
    ...group("只跟踪状态，不单独出图", tracked, true),
    ...group(
      "照镜头描述就够",
      items.filter((i) => !images.includes(i) && !tracked.includes(i)),
      false
    ),
  ];
}

export type SideConflict = {
  name: string;
  sides: { side: string; shots: string[] }[];
};
/** 同一件随身物品在不同镜头里写成左右不同的手腕或肩膀。只看写到这件物品的那半句。 */
export function sideConflicts(
  items: Pick<EpisodeItem, "name" | "kind" | "aliases">[],
  shots: { label?: string; visible: string }[]
): SideConflict[] {
  return items.flatMap(({ name, kind, aliases }) => {
    if (kind !== "prop") return [];
    const names = [name, ...(aliases ?? [])].filter(Boolean);
    const found = new Map<string, Set<string>>();
    for (const { label, visible } of shots)
      for (const clause of visible.split(/[，,。；;！!？?\n]/u)) {
        if (!names.some((n) => clause.includes(n))) continue;
        for (const [, hand, part] of clause.matchAll(/(左|右)(手腕|腕|肩)/gu)) {
          const side = hand + (part === "肩" ? "肩" : "手腕");
          found.set(side, (found.get(side) ?? new Set()).add(label ?? "原文"));
        }
      }
    for (const part of ["手腕", "肩"])
      if (found.has("左" + part) && found.has("右" + part))
        return [
          {
            name,
            sides: ["左" + part, "右" + part].map((side) => ({
              side,
              shots: [...found.get(side)!],
            })),
          },
        ];
    return [];
  });
}
