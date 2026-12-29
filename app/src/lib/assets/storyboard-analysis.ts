import type { AssetDecision, ContinuityShot } from "./importance";
import { decideAssets } from "./judgment";
import { imageMethod } from "./episode-list";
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
  method: z
    .enum(["image", "reuse", "track", "overlay", "voice", "describe", "check"])
    .optional(),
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
            scene.anchor && `场次空间：${scene.anchor}`,
            scene.opening && `场次开场：${scene.opening}`,
            segmentIndex === 0 && shotIndex === 0 && scene.characters.length
              ? `场次人物：${scene.characters.join("、")}`
              : "",
            segmentIndex === 0 && shotIndex === 0 && scene.props.length
              ? `场次道具：${scene.props.join("、")}`
              : "",
            shot.direction?.characters
              .map((character) =>
                typeof character === "string" ? character : character.name
              )
              .join("、"),
            shot.direction?.props.join("、"),
            [shot.shotSize, shot.direction?.focus || shot.visual]
              .filter(Boolean)
              .join(" "),
            shot.direction?.focus && shot.visual,
            shot.action !== shot.visual && shot.action,
            shot.direction?.performance,
            ...(shot.evidenceLayers ?? []).map(
              ({ prop, text }) => `${prop}屏显「${text}」`
            ),
            shot.speaker && shot.dialogue
              ? `对白：${shot.speaker}：${shot.dialogue.replace(/[\r\n]+/gu, " ")}`
              : "",
            ...(shot.actionRefs
              ?.filter(
                ({ text }) => text !== shot.action && text !== shot.visual
              )
              .map(
                ({ text }) => `原文动作：${text.replace(/[\r\n]+/gu, " ")}`
              ) ?? []),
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

type RecognitionCandidate = z.infer<typeof asset>;

// 只依据本镜的动作、焦点与出镜名单判断连戏，保留场次清单及对白给模型理解上下文。
function visibleSource(text: string) {
  return text.replace(
    /^(?:场次(?:人物|道具|空间|开场)|对白|原文动作)[：:].*$/gmu,
    ""
  );
}

function recognitionShot(
  candidate: RecognitionCandidate,
  id: string,
  source: string
): ContinuityShot {
  const { kind, name, aliases, displayText } = candidate;
  // 保留屏显引文中的标点和完整金额。屏幕上出现物件名不代表该物件入镜。
  const parts =
    source.match(
      /(?:「[^」\n]*」|『[^』\n]*』|“[^”\n]*”|"[^"\n]*"|[^，,。；;！？!?\n「『“"])+/gu
    ) ?? [];
  const clauses = parts.flatMap((part) => {
    const subject = part.replace(/「[^」]*」|『[^』]*』|“[^”]*”|"[^"]*"/gu, "");
    // 只替换实际出现的别名，避免把「车钥匙」里的「钥匙」再次改成「车钥匙」。
    const matched = subject.includes(name)
      ? name
      : aliases?.find((alias) => subject.includes(alias));
    if (!matched) return [];
    return [
      part
        .replace(matched, () => name)
        .replace(/(?:不需要|没有|无需|不做|没|无|非)特写/gu, ""),
    ];
  });
  const fixedText =
    kind === "prop" &&
    displayText &&
    source.includes(displayText) &&
    clauses.some(
      (part) =>
        part.includes(displayText) &&
        !/不入镜|未入镜|看不清|不可见/u.test(part) &&
        /显示|屏显|写着|印着|刻着|屏幕|字样|可读|文字|表头|[「『“"]/u.test(part)
    );
  return {
    id,
    text: clauses.join("。"),
    ...(fixedText && { important: [name] }),
    ...(kind === "prop" && { props: [name] }),
    ...(kind === "location" && { location: name }),
    ...(kind === "character" && { characters: [name] }),
  };
}

export function readRecognitionReport(raw: string, evidence: ShotEvidence[]) {
  const result = z
    .object({ assets: z.array(asset).max(200) })
    .parse(parseResponse(raw));
  const valid = evidenceCheck(evidence);
  const sources = new Map(
    evidence.map(({ key, text }) => [key, visibleSource(text)])
  );
  const groups = new Map<string, RecognitionCandidate>();
  for (const item of result.assets) {
    const names = [item.name, ...(item.aliases ?? [])];
    const appearances = item.appearances.filter((appearance) => {
      // 不允许拿同一镜中另一主体的引文替一件无关物品作证。
      return (
        sources.get(appearance.shot)?.includes(appearance.quote) &&
        names.some((name) => appearance.quote.includes(name))
      );
    });
    if (!appearances.length) continue;
    const key = `${item.kind}:${normalizeStoryboardAssetName(item.name)}`;
    const prior = groups.get(key);
    if (prior && prior.method !== item.method) {
      prior.method = "check";
      item.method = "check";
    }
    if (!prior || (prior.priority === "P2" && item.priority !== "P2")) {
      groups.set(key, { ...item, appearances });
    } else if (item.priority !== "P2" || prior.priority === "P2") {
      prior.appearances.push(...appearances);
      prior.aliases = [
        ...new Set([
          ...(prior.aliases ?? []),
          ...(item.aliases ?? []),
          item.name,
        ]),
      ].filter((name) => name !== prior.name);
      prior.displayText ??= item.displayText;
    }
  }
  const decisions: AssetDecision[] = [];
  const assets = [...groups].flatMap(([key, item]) => {
    const { appearances, displayText, jimeng, ...candidate } = item;
    const unique = [
      ...new Map(appearances.map((item) => [item.shot, item])).values(),
    ]
      .map((ref) => ({
        ref,
        shot: recognitionShot(item, ref.shot, sources.get(ref.shot)!),
      }))
      .filter(({ shot }) => shot.text);
    if (!unique.length) return [];
    const shots = unique.map(({ shot }) => shot);
    const [decision] = decideAssets(
      JSON.stringify({
        items: [{ ...candidate, appearances: unique.map((u) => u.ref) }],
      }),
      unique.map(({ ref }) => ({
        key: ref.shot,
        visible: sources.get(ref.shot)!,
        originals: [],
      }))
    );
    if (!decision) return [];
    decisions.push(decision);
    if (!imageMethod(decision.method)) return [];
    const fixed = shots.some((shot) => shot.important);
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
        priority: candidate.priority,
        key,
        appearances: unique.map(({ ref }) => ref),
        ...(appearance ? { jimeng: appearance } : {}),
        aspectRatio:
          candidate.kind === "prop" ? ("1:1" as const) : ("9:16" as const),
        displayText: fixed ? displayText : undefined,
      },
    ];
  });
  return { assets, decisions };
}

export function readRecognitionResult(raw: string, evidence: ShotEvidence[]) {
  return readRecognitionReport(raw, evidence).assets;
}

export function readRecognitionDecisions(
  raw: string,
  evidence: ShotEvidence[]
) {
  return readRecognitionReport(raw, evidence).decisions;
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
  decisions?: AssetDecision[];
  states?: StoryboardState[];
  saved?: { key: string; id: string; name: string; displayText?: string }[];
  confirmed?: boolean;
  parentId?: string;
}
