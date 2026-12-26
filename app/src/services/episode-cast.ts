import type { TimedEpisode } from "@/lib/timed-storyboard";

// 仅认人物档案的身份栏，不从介绍里提及的其他角色猜测身份。
function identities(description: string) {
  const labels = description.split(/\r?\n/u).flatMap((line) => {
    const value = line.match(
      /^\s*\|?\s*(?:身份|人物身份|角色身份)\s*[|:：]\s*([^|]+)/u
    )?.[1];
    return value?.split(/[、，,；;]/u).map((v) => v.trim()) ?? [];
  });
  return new Set(labels);
}

export function episodeAliases(
  raw: unknown,
  cast: { name: string; description: string }[]
) {
  const assets = cast.map((c) => ({
    ...c,
    identities: identities(c.description),
  }));
  const owners = new Map<string, Set<string>>();
  const matches = new Map<string, string>();
  for (const role of Array.isArray(raw) ? raw : []) {
    if (typeof role?.name !== "string") continue;
    const name = role.name.trim();
    if (!name) continue;
    const labels = [name, ...(Array.isArray(role.aliases) ? role.aliases : [])];
    const exact = assets.filter((a) => a.name === name);
    const candidates = exact.length
      ? exact
      : assets.filter(
          (a) =>
            a.identities.has(name) ||
            (name.includes("的") && a.identities.has(name.replace("的", "")))
        );
    if (candidates.length === 1) matches.set(name, candidates[0].name);
    for (const label of labels) {
      if (typeof label !== "string" || !label.trim()) continue;
      const roles = owners.get(label.trim()) ?? new Set<string>();
      roles.add(name);
      owners.set(label.trim(), roles);
    }
  }
  const aliases = new Map<string, string>();
  for (const [label, roles] of owners) {
    if (roles.size !== 1 || assets.some((a) => a.name === label)) continue;
    const target = matches.get([...roles][0]);
    if (target) aliases.set(label, target);
  }
  return aliases;
}

// 只替换用于查图的副本。导演稿、署名、对白、时间码和原画板来源均保持原值。
export function episodeForReferences(
  episode: TimedEpisode,
  aliases: ReadonlyMap<string, string>
) {
  if (!aliases.size) return episode;
  const lookup = structuredClone(episode);
  for (const scene of lookup.scenes)
    for (const segment of scene.segments)
      for (const shot of segment.shots)
        for (const person of shot.direction?.characters ?? [])
          person.name = aliases.get(person.name) ?? person.name;
  return lookup;
}
