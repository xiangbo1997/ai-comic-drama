import { z } from "zod";
import type { TimedEpisode, TimedShot } from "@/lib/timed-storyboard";
import { ASSET_IMAGE_RATIOS } from "./image-options";
import { normalizeStoryboardAssetName } from "./storyboard-intake";

const id = z.string().trim().min(1).max(256);
const quote = z.string().trim().min(1).max(500);
const priority = z.enum(["P0", "P1", "P2", "review"]);
const reference = z.object({ shot: id, quote });
const jimengSubject = reference.extend({
  kind: z.enum(["creature", "same-clan", "other-clan"]),
});
const jimengOutfit = reference.extend({
  name: z.string().trim().min(1).max(120),
  description: z.string().trim().min(1).max(1000),
});
const jimengAppearance = z.object({
  subject: jimengSubject.optional().catch(undefined),
  identity: z.string().trim().max(1000).optional().catch(undefined),
  outfits: z.array(z.unknown()).max(30).optional().catch(undefined),
});
const asset = z.object({
  kind: z.enum(["character", "location", "prop"]),
  name: z.string().trim().min(1).max(120),
  description: z.string().trim().max(2000),
  priority,
  reason: z.string().trim().min(1).max(500),
  appearances: z.array(reference).min(1).max(300),
  aliases: z.array(z.string().trim().min(1).max(120)).max(15).optional(),
  displayText: quote.optional(),
  jimeng: jimengAppearance.optional().catch(undefined),
});
export const StoryboardStateZ = reference.extend({
  assetId: id,
  start: z.string().trim().min(1).max(500),
  end: z.string().trim().min(1).max(500),
  variant: z.string().trim().min(1).max(120).optional(),
  displayText: quote.optional(),
});
export type StoryboardState = z.infer<typeof StoryboardStateZ>;
export const StoryboardAnalysisSelectionZ = z
  .array(
    z.object({
      key: id,
      name: z.string().trim().min(1).max(120),
      aspectRatio: z.enum(ASSET_IMAGE_RATIOS),
      displayText: z.string().trim().max(500).optional(),
      assetId: id.optional(),
    })
  )
  .min(1)
  .max(200);

export interface ShotEvidence {
  key: string;
  episodeId: string;
  sceneId: string;
  shotId: string;
  text: string;
  shotHash?: string;
}

export function storyboardEvidence(
  boards: TimedEpisode[],
  fingerprint?: (location: string, shot: TimedShot) => string
): ShotEvidence[] {
  return boards.flatMap((episode) =>
    episode.scenes.flatMap((scene) =>
      scene.segments.flatMap(({ shots }, segmentIndex) =>
        shots.map((shot, shotIndex) => ({
          key: [episode.episodeId, scene.id, shot.id]
            .map(encodeURIComponent)
            .join("/"),
          episodeId: episode.episodeId,
          sceneId: scene.id,
          shotId: shot.id,
          shotHash: fingerprint?.(scene.location, shot),
          text: [
            scene.location,
            scene.anchor,
            scene.opening,
            segmentIndex === 0 && shotIndex === 0 && scene.characters.length
              ? `场次人物：${scene.characters.join("、")}`
              : "",
            segmentIndex === 0 && shotIndex === 0 && scene.props.length
              ? `场次道具：${scene.props.join("、")}`
              : "",
            shot.visual,
            shot.action,
            shot.speaker && shot.dialogue
              ? `${shot.speaker}：${shot.dialogue}`
              : "",
            ...(shot.actionRefs?.map(({ text }) => text) ?? []),
          ]
            .filter(Boolean)
            .join("\n"),
        }))
      )
    )
  );
}

function parseResponse(raw: string) {
  return JSON.parse(
    raw
      .trim()
      .replace(/^```(?:json)?\s*/iu, "")
      .replace(/\s*```$/u, "")
  );
}

function evidenceCheck(evidence: ShotEvidence[]) {
  const shots = new Map(evidence.map(({ key, text }) => [key, text]));
  return ({ shot, quote }: z.infer<typeof reference>) =>
    Boolean(shots.get(shot)?.includes(quote));
}

export function readRecognitionResult(raw: string, evidence: ShotEvidence[]) {
  const result = z
    .object({ assets: z.array(asset).max(200) })
    .parse(parseResponse(raw));
  const valid = evidenceCheck(evidence);
  const found = new Set<string>();
  return result.assets.flatMap(
    ({ appearances, displayText, jimeng, ...candidate }) => {
      const unique = [
        ...new Map(
          appearances.filter(valid).map((item) => [item.shot, item])
        ).values(),
      ];
      const key = `${candidate.kind}:${normalizeStoryboardAssetName(candidate.name)}`;
      if (!unique.length || found.has(key)) return [];
      found.add(key);
      const appearance =
        candidate.kind === "character" && jimeng
          ? readJimengAppearance(
              jimeng,
              [candidate.name, ...(candidate.aliases ?? [])],
              valid
            )
          : undefined;
      return [
        {
          ...candidate,
          key,
          appearances: unique,
          ...(appearance ? { jimeng: appearance } : {}),
          aspectRatio:
            candidate.kind === "prop" ? ("1:1" as const) : ("9:16" as const),
          displayText:
            candidate.kind === "prop" &&
            displayText &&
            unique.some(({ shot }) => valid({ shot, quote: displayText }))
              ? displayText
              : undefined,
        },
      ];
    }
  );
}

function readJimengAppearance(
  appearance: z.infer<typeof jimengAppearance>,
  subjectNames: string[],
  valid: ReturnType<typeof evidenceCheck>
) {
  const quote = normalizeStoryboardAssetName(appearance.subject?.quote ?? "");
  if (
    appearance.subject &&
    valid(appearance.subject) &&
    subjectNames.some((name) =>
      quote.includes(normalizeStoryboardAssetName(name))
    )
  )
    return { subject: appearance.subject.kind };
  const names = new Set<string>();
  const outfits = appearance.outfits?.flatMap((raw) => {
    const outfit = jimengOutfit.safeParse(raw).data;
    if (!outfit || !valid(outfit)) return [];
    const name = normalizeStoryboardAssetName(outfit.name);
    if (names.has(name)) return [];
    names.add(name);
    return [{ name: outfit.name, description: outfit.description }];
  });
  return outfits?.length
    ? { identity: appearance.identity, outfits }
    : undefined;
}
export type RecognizedAsset = ReturnType<typeof readRecognitionResult>[number];

export function readStateResult(
  raw: string,
  evidence: ShotEvidence[],
  selectedIds: string[]
) {
  const result = z
    .object({ states: z.array(StoryboardStateZ).max(1800) })
    .parse(parseResponse(raw));
  const valid = evidenceCheck(evidence);
  const allowed = new Set(selectedIds);
  const found = new Set<string>();
  return result.states.flatMap((state) => {
    const key = JSON.stringify([state.shot, state.assetId]);
    if (found.has(key) || !allowed.has(state.assetId) || !valid(state))
      return [];
    found.add(key);
    if (
      state.displayText &&
      !valid({ shot: state.shot, quote: state.displayText })
    )
      return [{ ...state, displayText: undefined }];
    return [state];
  });
}

export const ASSET_ANALYSIS_SKILLS = {
  recognize: {
    id: "storyboard-asset-recognition",
    label: "漫剧分镜资产识别与生成决策器",
    version: 2,
  },
  states: {
    id: "storyboard-asset-states",
    label: "漫剧镜头资产状态识别",
    version: 2,
  },
} as const;

export type AnalysisStage = keyof typeof ASSET_ANALYSIS_SKILLS;
export type AnalysisStatus =
  | "PENDING"
  | "PROCESSING"
  | "COMPLETED"
  | "FAILED"
  | "UNKNOWN";
export interface StoryboardAnalysisTask {
  id: string;
  stage: AnalysisStage;
  status: AnalysisStatus;
  source: string;
  error?: string;
  assets?: RecognizedAsset[];
  states?: StoryboardState[];
  saved?: { key: string; id: string; name: string; displayText?: string }[];
  confirmed?: boolean;
  parentId?: string;
}
