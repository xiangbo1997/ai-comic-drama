import { z } from "zod";

const label = z.string().trim().min(1).max(160);
export const identitySchema = z.object({
  id: label,
  name: label,
  aliases: z.array(label).max(100),
});
export type EpisodeIdentity = z.infer<typeof identitySchema>;

const normalize = (name: string) => name.normalize("NFKC").trim().toLowerCase();

// 角色称谓仅用于查档。括号里的表演和声源说明留在原署名，不能用于推测身份。
export function resolveIdentity(
  label: string,
  cast: readonly EpisodeIdentity[]
): EpisodeIdentity | undefined {
  const key = normalize(label)
    .replace(/[(【\[].*$/u, "")
    .trim();
  if (!key) return;
  const matches = cast.filter(
    (entry) =>
      normalize(entry.name) === key ||
      entry.aliases.some((alias) => normalize(alias) === key)
  );
  const actor = matches[0];
  if (
    matches.length !== 1 ||
    !actor.id.trim() ||
    cast.some(
      (other) =>
        other !== actor &&
        (other.id === actor.id ||
          normalize(other.name) === normalize(actor.name))
    )
  )
    return;
  return actor;
}

// 未编号原稿的场记仍留在原动作行，旧镜号、来源行和回执不动。仅取独立的标准场记作地点依据。
export function directorLocation(scene: {
  location: string;
  lines: { text: string; kind: string }[];
}) {
  if (scene.location.trim()) return scene.location;
  const line = scene.lines[0];
  return line?.kind === "action"
    ? (line.text
        .trim()
        .match(
          /^(?:内景|外景|内外景)\s+(.+?)\s+(?:晨|日|夜|黄昏|清晨|傍晚|上午|下午|中午|凌晨)$/u
        )?.[1] ?? "")
    : "";
}
