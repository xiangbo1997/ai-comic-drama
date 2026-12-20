import { type AssetSet, type AssetSetMember } from "@/lib/assets/sets";

import type {
  TimedDirection,
  TimedDirectionState,
  TimedEvidenceLayer,
} from "./timed-storyboard-direction";
import type { TimedShot } from "./timed-storyboard";

export const storyboardVideoInputs = [
  "image-to-video",
  "previous-tail",
  "asset-references",
] as const;
export type StoryboardVideoInput = (typeof storyboardVideoInputs)[number];

export function storyboardRevisionHref(
  source: { scope: string; version: number; episodeId: string },
  current = false
) {
  const [kind, id, unitKey] = source.scope.split(":");
  if (!id || !["project", "writing", "standalone"].includes(kind)) return null;
  const query = new URLSearchParams({
    [kind === "standalone" ? "board" : kind]: id,
  });
  if (unitKey && kind === "writing") query.set("unitKey", unitKey);
  if (!current) query.set("version", String(source.version));
  query.set("episodeId", source.episodeId);
  return `/storyboards?${query}`;
}

export interface ProjectStoryboardShot {
  sceneId: string;
  key: string;
  episodeTitle: string;
  shotId: string;
  location: string;
  startMs: number;
  endMs?: number;
  segmentId?: string;
  sourceLine?: number;
  sound?: string;
  continuity?: string;
  sourceContent?: string;
  sourceEpisodeId?: string;
  sourceDocumentKey?: string;
  sourceSceneId?: string;
  sceneDirection?: { anchor: string; axis?: string; opening?: string };
  characters: string[];
  props: string[];
  direction?: TimedDirection;
  stateBefore?: TimedDirectionState;
  stateAfter?: TimedDirectionState;
  evidenceLayers?: TimedEvidenceLayer[];
  generation?: TimedShot["generation"];
  castReferences?: TimedShot["castReferences"];
  propAssets?: { assetId: string; name: string }[];
  speaker?: string;
  action: string;
  selectedIds: string[];
  unavailableIds: string[];
  excludedIds?: string[];
  manualIds?: string[];
  matchedAtSetId?: string;
  automaticBindingId?: string;
  source?: { scope: string; version: number; episodeId: string };
  matchIssues?: string[];
  videoInput?: StoryboardVideoInput;
}

export function canContinueStoryboardShot(
  previous?: ProjectStoryboardShot,
  current?: ProjectStoryboardShot
) {
  return Boolean(
    previous &&
    current &&
    current.location.trim() &&
    previous.location === current.location &&
    previous.episodeTitle === current.episodeTitle &&
    previous.sourceEpisodeId === current.sourceEpisodeId &&
    previous.source?.scope === current.source?.scope &&
    previous.source?.version === current.source?.version &&
    previous.source?.episodeId === current.source?.episodeId &&
    current.sourceSceneId &&
    previous.sourceSceneId === current.sourceSceneId
  );
}

export function projectStoryboardShots(generationParams: unknown) {
  const shots = (
    generationParams as {
      videoStoryboard?: { shots?: ProjectStoryboardShot[] };
    } | null
  )?.videoStoryboard?.shots;
  return Array.isArray(shots) ? shots : [];
}

export function storyboardShotMatches(
  set: Pick<AssetSet, "members">,
  shot: Pick<
    ProjectStoryboardShot,
    "location" | "characters" | "speaker" | "props" | "action" | "direction"
  >
): AssetSetMember[] {
  const normalize = (text: string) =>
    text.normalize("NFKC").trim().toLowerCase();
  const indexed = new Map<string, Set<string>>();
  const namesOf = (member: AssetSetMember) =>
    [
      member.name,
      ...(Array.isArray(member.definition.aliases)
        ? member.definition.aliases.filter(
            (item): item is string => typeof item === "string"
          )
        : []),
    ]
      .map(normalize)
      .filter(Boolean);
  for (const member of set.members) {
    for (const name of namesOf(member)) {
      const key = `${member.kind}:${name}`;
      const ids = indexed.get(key) ?? new Set<string>();
      ids.add(member.assetId);
      indexed.set(key, ids);
    }
  }
  const names = {
    character: shot.direction
      ? shot.characters
      : [...shot.characters, shot.speaker ?? ""],
    prop: shot.props,
    location: [shot.location],
  };
  const action = shot.direction ? "" : normalize(shot.action);
  const location = normalize(shot.location);
  return set.members.filter((member) =>
    namesOf(member).some((name) => {
      if (indexed.get(`${member.kind}:${name}`)?.size !== 1) return false;
      if (names[member.kind].some((value) => normalize(value) === name))
        return true;
      const text = member.kind === "location" ? location : action;
      if (name.length < 2 || !text.includes(name)) return false;
      // 同一类的长名称优先，避免「贵宾室」误命中「贵宾室入口」。
      return !set.members.some((other) =>
        namesOf(other).some(
          (alternative) =>
            other.kind === member.kind &&
            alternative.length > name.length &&
            alternative.includes(name) &&
            text.includes(alternative) &&
            !text.replaceAll(alternative, "").includes(name)
        )
      );
    })
  );
}

export function storyboardMatchIssues(
  set: Pick<AssetSet, "members">,
  shot: Pick<
    ProjectStoryboardShot,
    "location" | "characters" | "speaker" | "props" | "direction"
  >,
  selectedIds: string[]
) {
  const names = {
    location: [shot.location],
    character: shot.direction
      ? shot.characters
      : [...shot.characters, shot.speaker ?? ""],
    prop: shot.props,
  };
  const normalize = (text: string) =>
    text.normalize("NFKC").trim().toLowerCase();
  return (
    Object.entries(names) as [AssetSetMember["kind"], string[]][]
  ).flatMap(([kind, entries]) =>
    [...new Set(entries.map((name) => name.trim()).filter(Boolean))].flatMap(
      (name) => {
        const matches = set.members.filter((member) => {
          const aliases = Array.isArray(member.definition.aliases)
            ? member.definition.aliases
            : [];
          return (
            member.kind === kind &&
            [member.name, ...aliases].some(
              (label) =>
                typeof label === "string" &&
                normalize(label) === normalize(name)
            )
          );
        });
        if (matches.some((member) => selectedIds.includes(member.assetId)))
          return [];
        if (matches.length > 1) return [`${name} 有同名候选，请用 @ 选择`];
        if (!matches.length) return [`${name} 未找到对应资产`];
        return [];
      }
    )
  );
}

export function storyboardShotReferences(
  members: Pick<AssetSetMember, "assetId" | "kind" | "name">[],
  selectedIds: string[]
) {
  return members
    .filter(({ assetId }) => selectedIds.includes(assetId))
    .map(({ name, kind, assetId }) => ({
      assetId,
      name,
      label: `@${name}`,
      kind,
    }));
}

export interface StoryboardImportPreview {
  token: string;
  added: number;
  changed: number;
  removed: number;
  reordered: boolean;
  retained: number;
  protectedCount: number;
  aspect: string;
  sourceAspects: string[];
}

export interface ProjectStoryboardContext {
  assetSet: {
    id: string;
    name: string;
    members: (Pick<AssetSetMember, "assetId" | "kind" | "name"> & {
      voiceName?: string;
    })[];
  } | null;
  shots: ProjectStoryboardShot[];
  imported?: number;
  importPreview?: StoryboardImportPreview;
}

export function storyboardReferenceBlock(
  generationParams: unknown,
  sceneId: string
) {
  if (!generationParams || typeof generationParams !== "object") return null;
  const state = (generationParams as Record<string, unknown>)
    .videoStoryboard as
    | {
        assetSet?: unknown;
        shots?: ProjectStoryboardShot[];
      }
    | undefined;
  const shot = projectStoryboardShots(generationParams).find(
    (item) => item.sceneId === sceneId
  );
  if (!shot) return null;
  const set = state?.assetSet as { id: string } | undefined;
  if (!set) return "请先为导入的分镜关联资产套装";
  if (shot.matchedAtSetId !== set.id) return "请先匹配本镜的套装资产";
  if (shot.unavailableIds?.length)
    return "本镜有参考图待生成或审核，请在资产库补齐后重新匹配";
  return null;
}
