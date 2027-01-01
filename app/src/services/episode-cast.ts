import type { Prisma } from "@prisma/client";
import type { TimedDirectionState } from "@/lib/timed-storyboard-direction";
import {
  identitySchema,
  resolveIdentity,
  type EpisodeIdentity,
} from "@/lib/episode-identity";
import { locationIdentity } from "@/lib/assets/subject-evidence";
import type { TimedEpisode } from "@/lib/timed-storyboard";
import type { VideoBoardCard } from "@/lib/video-board";
import { voiceDescription } from "@/lib/voice-casting";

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

// 仅取当版角色档案里明确写明的年龄，保持跨段声线提示一致，不从名字猜年龄或性别。
export async function characterDetails(
  db: Prisma.TransactionClient,
  userId: string,
  assets: readonly DirectorAsset[],
  workspaceId: string
) {
  const ids = assets.flatMap((a) =>
    a.kind === "character" && a.currentRevisionId ? [a.currentRevisionId] : []
  );
  const revisions = await db.libraryAssetRevision.findMany({
    where: { id: { in: ids }, asset: { userId, deletedAt: null } },
    select: { definition: true, asset: { select: { name: true } } },
  });
  const ages = new Map<string, string>();
  const skeleton = await db.writingArtifact.findFirst({
    where: {
      workspaceId,
      workspace: { userId, deletedAt: null },
      kind: "skeleton",
      unitKey: "global",
      stale: false,
    },
    select: { currentRevision: { select: { content: true } } },
  });
  const characters = (
    skeleton?.currentRevision?.content as { characters?: unknown } | null
  )?.characters;
  const aliases = episodeAliases(
    characters,
    revisions.map((r) => ({
      name: r.asset.name,
      description: String(
        (r.definition as { description?: string } | null)?.description ?? ""
      ),
    }))
  );

  for (const r of revisions) {
    const age = String(
      (r.definition as { description?: string } | null)?.description ?? ""
    ).match(/^\s*((?:\d{1,3}|[一二三四五六七八九十]{1,3})[多来几余]?岁)/u)?.[1];
    if (age) ages.set(r.asset.name, age);
  }
  for (const [label, name] of aliases) {
    const age = ages.get(name);
    if (age) ages.set(label, age);
  }
  return { ages, aliases };
}

/** 给有对白的镜头记下说话人的年龄段和性别，供各视频模型的提示词使用。 */
export async function withCharacterVoices(
  db: Prisma.TransactionClient,
  userId: string,
  cards: VideoBoardCard[]
) {
  const plans = cards.flatMap((card) =>
    (card.direction?.shots ?? []).flatMap((s) => s.continuityPlan ?? [])
  );
  const ids = [...new Set(plans.flatMap((p) => p.cast.map((c) => c.id)))];
  if (!ids.length) return cards;
  const assets = await db.libraryAsset.findMany({
    where: { id: { in: ids }, userId, kind: "character", deletedAt: null },
    select: { id: true, name: true, currentRevisionId: true },
  });
  const revisions = await db.libraryAssetRevision.findMany({
    where: { id: { in: assets.map((a) => a.currentRevisionId) } },
    select: { id: true, definition: true },
  });
  const definitions = new Map(revisions.map((r) => [r.id, r.definition]));
  const voices = new Map(
    assets.flatMap(({ id, name, currentRevisionId }) => {
      const definition = (definitions.get(currentRevisionId) ?? {}) as Record<
        string,
        unknown
      >;
      const read = (key: string) =>
        typeof definition[key] === "string" ? definition[key] : undefined;
      const text = voiceDescription(name, {
        description: [read("age"), read("description")]
          .filter(Boolean)
          .join("，"),
        gender: read("gender"),
      });
      return text ? [[id, text] as const] : [];
    })
  );
  if (!voices.size) return cards;
  return cards.map((card) => {
    if (!card.direction) return card;
    const shots = card.direction.shots.map((shot) => {
      const plan = shot.continuityPlan;
      const speakers = new Set([
        plan?.speakerId,
        ...(plan?.dialogueLines ?? []).map((line) => line.speakerId),
      ]);
      const spoken = [...speakers].flatMap((characterId) => {
        const text = characterId && voices.get(characterId);
        return text ? [{ characterId, text }] : [];
      });
      return plan && spoken.length
        ? { ...shot, continuityPlan: { ...plan, voices: spoken } }
        : shot;
    });
    return { ...card, direction: { shots } };
  });
}

export type DirectorAsset = {
  id?: string;
  name: string;
  kind: string;
  currentRevisionId?: string;
};
export type DirectorContext = {
  assets: readonly DirectorAsset[];
  cast: EpisodeIdentity[];
  aliases?: ReadonlyMap<string, string>;
  ages?: ReadonlyMap<string, string>;
  /** 作品立项时的画风，分镜里的画风缺失或仍是默认值时使用。 */
  style?: string;
};

export function directorContext(
  assets: readonly DirectorAsset[],
  aliases: ReadonlyMap<string, string> = new Map()
): DirectorContext {
  const cast = assets.flatMap(({ id, kind, name }) => {
    if (kind !== "character" || !id) return [];
    const parsed = identitySchema.safeParse({
      id,
      name,
      aliases: [...aliases]
        .filter(([, target]) => target === name)
        .map(([label]) => label),
    });
    return parsed.success ? [parsed.data] : [];
  });
  return { assets, cast };
}

// 手动时间分镜仅从当前剧本关联的创作任务查资产。个人素材库的搜索结果只用于预览。
export async function workspaceDirectorContext(
  db: Prisma.TransactionClient,
  userId: string,
  workspaceId: string,
  /** 本集清单已对上的档案。作者在页面手动建的没有作品编号，只能从清单认。 */
  listed: readonly string[] = []
) {
  const workspace = await db.writingWorkspace.findFirst({
    where: { id: workspaceId, userId, deletedAt: null },
    select: { operationId: true },
  });
  if (!workspace) return;
  const direct = workspace.operationId.startsWith("creation:");
  const task = await db.generationTask.findFirst({
    where: {
      type: "SCRIPT_PARSE",
      ...(direct
        ? { id: workspace.operationId.slice("creation:".length) }
        : {}),
      AND: [
        { input: { path: ["kind"], equals: "creation_agent" } },
        { input: { path: ["userId"], equals: userId } },
        direct
          ? { output: { path: ["writingWorkspaceId"], equals: workspaceId } }
          : { input: { path: ["screenplaySource"], equals: workspaceId } },
      ],
    },
    select: { id: true, input: true, output: true },
  });
  if (!task && !listed.length) return;
  const selected = (task?.output as { result?: { assetIds?: unknown } } | null)
    ?.result?.assetIds;
  const ids = Array.isArray(selected)
    ? selected.filter((v): v is string => typeof v === "string")
    : [];
  const assets = await db.libraryAsset.findMany({
    where: {
      userId,
      deletedAt: null,
      OR: [
        { id: { in: [...ids, ...listed] } },
        ...(task
          ? [
              {
                revisions: {
                  some: { source: { path: ["runId"], equals: task.id } },
                },
              },
            ]
          : []),
      ],
    },
    select: { id: true, kind: true, name: true, currentRevisionId: true },
    orderBy: { id: "asc" },
  });
  if (!assets.length) return;
  const { aliases, ages } = await characterDetails(
    db,
    userId,
    assets,
    workspaceId
  );
  const style = (task?.input as { brief?: { style?: unknown } } | null)?.brief
    ?.style;
  return {
    ...directorContext(assets, aliases),
    aliases,
    ages,
    ...(typeof style === "string" && { style }),
  };
}

export function shotIdentities(
  cast: EpisodeIdentity[],
  visible: string[],
  speaker?: string,
  ...states: (TimedDirectionState | undefined)[]
) {
  const speakerId = speaker && resolveIdentity(speaker, cast)?.id;
  const ids = new Set(visible.map((name) => resolveIdentity(name, cast)?.id));
  if (speakerId) ids.add(speakerId);
  // 持物人可能在画框外，不能只从可见名单或说话人推导连戏身份。
  for (const state of states) {
    for (const actor of state?.characters ?? [])
      ids.add(resolveIdentity(actor.name, cast)?.id);
    for (const prop of state?.props ?? []) {
      if (prop.holder) ids.add(resolveIdentity(prop.holder, cast)?.id);
      for (const holder of prop.holders ?? [])
        ids.add(resolveIdentity(holder.name, cast)?.id);
    }
  }
  const castIdentities = cast.filter(({ id }) => ids.has(id));
  return {
    ...(castIdentities.length && { castIdentities }),
    ...(speakerId && { speakerId }),
  };
}

/** 清单判为“只跟踪状态”的道具没有档案，用名称作本剧内的固定编号。重名档案仍要作者选。 */
const TRACKED = "tracked:";
const sameProp = (a: string, b: string) =>
  a.normalize("NFKC").trim() === b.normalize("NFKC").trim();
// 身份、地点、实物编号只由服务端同作品唯一匹配写入，忽略模型返回的数据库标识。
export function bindDirectionState(
  state: TimedDirectionState,
  location: string,
  { assets, cast }: DirectorContext
): TimedDirectionState {
  const canonical = (name: string) => resolveIdentity(name, cast)?.name ?? name;
  function unique(kind: "location" | "prop", name: string) {
    const key = (s: string) =>
      kind === "location"
        ? locationIdentity(s).name
        : s.normalize("NFKC").trim();
    const found = assets.filter(
      (a) => a.kind === kind && key(a.name) === key(name)
    );
    return found.length === 1 ? found[0].id : undefined;
  }
  return {
    ...state,
    locationId: unique("location", location),
    characters: state.characters.map((entry) => {
      const actor = resolveIdentity(entry.name, cast);
      return {
        ...entry,
        name: actor?.name ?? entry.name,
        instanceId: actor?.id,
        characterId: actor?.id,
        costumeId: undefined,
        ...(entry.gazeTarget && { gazeTarget: canonical(entry.gazeTarget) }),
      };
    }),
    props: state.props.map((prop) => ({
      ...prop,
      instanceId:
        unique("prop", prop.name) ??
        (assets.some((a) => a.kind === "prop" && sameProp(a.name, prop.name))
          ? undefined
          : TRACKED + prop.name.normalize("NFKC").trim()),
      holder: prop.holder && canonical(prop.holder),
      ...(prop.holders && {
        holders: prop.holders.map((h) => ({ ...h, name: canonical(h.name) })),
      }),
    })),
  };
}

// 旧分镜或后补人物档案只在新交接副本中补唯一身份。已有 ID、原署名和导演的声源保持原值。
// 错误的画外标记由三态检查拦截，不能在视频端替导演改成画内。
export function bindMissingIdentities(
  episode: TimedEpisode,
  context: DirectorContext,
  places = true
): TimedEpisode {
  const copy = structuredClone(episode);
  for (const scene of copy.scenes)
    for (const segment of scene.segments)
      for (const shot of segment.shots) {
        if (!shot.direction) continue;
        // 场景和道具档案常在分镜之后才建。只补缺的编号，不改已有值。
        if (places)
          for (const key of ["stateBefore", "stateAfter"] as const) {
            const state = shot[key];
            if (!state) continue;
            const bound = bindDirectionState(state, scene.location, context);
            state.locationId ??= bound.locationId;
            state.props.forEach((prop, i) => {
              // 后来建了档案的，换成档案编号。
              if (!prop.instanceId || prop.instanceId.startsWith(TRACKED))
                prop.instanceId = bound.props[i].instanceId;
            });
          }
        if (shot.castIdentities?.length) continue;
        const ids = shotIdentities(
          context.cast,
          shot.direction.characters.map((c) => c.name),
          shot.speaker,
          shot.stateBefore,
          shot.stateAfter
        );
        if (!ids.castIdentities) continue;
        shot.castIdentities = ids.castIdentities;
        shot.speakerId ??= ids.speakerId || undefined;
        for (const state of [shot.stateBefore, shot.stateAfter]) {
          if (!state) continue;
          for (const actor of state.characters)
            actor.characterId ??= resolveIdentity(
              actor.name,
              ids.castIdentities
            )?.id;
        }
      }
  return copy;
}
