import type { VideoBoardCard } from "./video-board";
import type { VideoBoardShot } from "./video-board-direction";
import { verifiedCostumes } from "./muse-v2-reference-repair";
import { resolveIdentity } from "./episode-identity";
import { museShotLines, museSpeaker } from "./muse-task-planner";
import { MUSE_MAX_SECONDS, MUSE_MIN_SECONDS } from "./muse2api-settings";
import { compileMuseV2, type MuseV2CompileResult } from "./muse-v2-compiler";
import type {
  MuseV2Action,
  MuseV2Asset,
  MuseV2DialogueLine,
  MuseV2Input,
  MuseV2Prop,
  MuseV2State,
} from "./muse-v2-contract";

export type MuseV2CardOptions = {
  preview?: boolean;
  verifiedSheetMediaIds?: ReadonlySet<string>;
  generationDurationMs?: Record<string, number>;
  editDurationMs?: Record<string, number>;
  scriptDialogueByShot?: Record<string, MuseV2DialogueLine[]>;
};

function expectedState(
  state: VideoBoardShot["stateBefore"],
  boundary: "start" | "end"
): MuseV2State {
  return {
    kind: "director_expected",
    boundary,
    state: state ?? { characters: [], props: [], background: "", light: "" },
  };
}

function actorId(name: string, shot: VideoBoardShot) {
  return resolveIdentity(name, shot.continuityPlan?.cast ?? [])?.id ?? name;
}

function mapProp(
  prop: NonNullable<VideoBoardShot["stateBefore"]>["props"][number],
  shot: VideoBoardShot
): MuseV2Prop {
  const holder = prop.holder ?? prop.holders?.[0]?.name;
  return {
    instanceId: prop.instanceId ?? `${prop.name}-unbound`,
    name: prop.name,
    ...(holder ? { holderId: actorId(holder, shot), holderName: holder } : {}),
    ...(prop.hand ? { hand: prop.hand } : {}),
    position: prop.position,
    state: prop.state,
    handover: prop.handover,
  };
}

function mapLine(
  line: ReturnType<typeof museShotLines>[number]
): MuseV2DialogueLine {
  return {
    id: line.id,
    sourceLine: line.sourceLine,
    speakerId: line.speakerId ?? line.originalLabel,
    speakerName: line.originalLabel || line.speakerId || "未署名说话人",
    text: line.text,
    delivery: line.delivery,
    lipSync: line.delivery === "onscreen" && line.lipSync,
    startMs: line.startMs,
    endMs: line.endMs,
    voiceRefId: line.voiceRefId ?? undefined,
  };
}

function mapAsset(
  reference: VideoBoardCard["references"][number],
  required: boolean,
  purpose: MuseV2Asset["purpose"]
): MuseV2Asset {
  return {
    id: reference.id,
    assetId: reference.assetId ?? reference.id,
    name: reference.name,
    kind: reference.kind ?? "other",
    purpose,
    requirement: required ? "required" : "recommended",
    mediaId: reference.mediaId,
    contentHash: reference.contentHash,
    revisionId: reference.revisionId,
    variantId: reference.variantId,
    available: Boolean(reference.mediaId && reference.contentHash),
  };
}

function stateProps(shot: VideoBoardShot) {
  return [
    ...(shot.stateBefore?.props ?? []),
    ...(shot.stateAfter?.props ?? []),
  ];
}

function assetPurpose(
  reference: VideoBoardCard["references"][number]
): MuseV2Asset["purpose"] {
  if (reference.kind === "location") return "space";
  if (reference.kind === "prop") return "prop";
  if (/服装|造型|costume|look/iu.test(reference.purpose ?? reference.name))
    return "costume";
  return reference.kind === "character" ? "identity" : "other";
}

function buildAssets(card: VideoBoardCard, shots: VideoBoardShot[]) {
  const visible = new Set(
    shots.flatMap((shot) => shot.continuityPlan?.visible ?? [])
  );
  const locationIds = new Set(
    shots.flatMap((shot) =>
      [shot.stateBefore?.locationId, shot.stateAfter?.locationId].filter(
        Boolean
      )
    )
  );
  const propNames = new Set(
    stateProps(shots[0] ?? {}).map((prop) => prop.name)
  );
  const assets = card.references
    .filter((reference) => reference.type === "image")
    .map((reference) => {
      const purpose = assetPurpose(reference);
      const required =
        (reference.kind === "character" &&
          (visible.has(reference.name) ||
            visible.has(reference.assetId ?? ""))) ||
        (reference.kind === "location" &&
          (locationIds.has(reference.assetId) ||
            locationIds.has(reference.id))) ||
        (reference.kind === "prop" && propNames.has(reference.name));
      return mapAsset(reference, required, purpose);
    });

  // 未绑定的角色和地点也进入素材清单，作为阻断项保留在报告中。
  for (const shot of shots) {
    for (const name of shot.continuityPlan?.visible ?? []) {
      const id = actorId(name, shot);
      const hasIdentity = assets.some(
        (asset) =>
          asset.kind === "character" &&
          (asset.assetId === id || asset.name === name) &&
          asset.purpose === "identity"
      );
      if (!hasIdentity)
        assets.push({
          id: `missing-character-${id}`,
          assetId: id,
          name,
          kind: "character",
          purpose: "identity",
          requirement: "required",
          available: false,
        });
    }
    const location = shot.stateBefore?.locationId;
    if (
      location &&
      !assets.some(
        (asset) =>
          asset.kind === "location" &&
          (asset.assetId === location || asset.id === location)
      )
    )
      assets.push({
        id: `missing-location-${location}`,
        assetId: location,
        name: location,
        kind: "location",
        purpose: "space",
        requirement: "required",
        available: false,
      });
  }
  return assets;
}

function mapAction(shot: VideoBoardShot): MuseV2Action[] {
  const text = shot.continuityPlan?.action ?? shot.performance;
  if (!text?.trim()) return [];
  const visible = shot.continuityPlan?.visible ?? [];
  const actor = visible.find((name) => text.includes(name)) ?? visible[0];
  const prop = stateProps(shot).find(
    (item) =>
      text.includes(item.name) &&
      shot.stateBefore?.props.some(
        (before) =>
          before.instanceId === item.instanceId &&
          shot.stateAfter?.props.some(
            (after) =>
              after.instanceId === before.instanceId &&
              (after.holder !== before.holder ||
                after.position !== before.position ||
                after.hand !== before.hand ||
                after.handover)
          )
      )
  );
  return [
    {
      id: `${shot.continuityPlan?.sourceLine ?? "shot"}/action`,
      actorId: actor ? actorId(actor, shot) : "unknown-actor",
      text: text.split(/，(?:表演\d|停顿\d|语速每秒)/u)[0] ?? text,
      propInstanceId: prop?.instanceId,
      durationMs: shot.continuityPlan?.performanceMs,
    },
  ];
}

export function museV2InputFromCard(
  card: VideoBoardCard,
  options: MuseV2CardOptions = {}
): MuseV2Input | null {
  const direction = card.direction;
  const sources = card.shotSources;
  if (
    !direction?.shots.length ||
    !sources ||
    sources.length !== direction.shots.length
  )
    return null;
  const first = sources[0]!;
  const sourceHash = first.sourceBasis ?? "0".repeat(64);
  const shots = direction.shots.map((shot, index) => {
    const source = sources[index]!;
    const lines = museShotLines(shot, source.shotId).map((line) => ({
      ...mapLine(line),
      speakerName: museSpeaker(shot, line),
    }));
    const visible =
      shot.continuityPlan?.visible ??
      shot.stateBefore?.characters.map((person) => person.name) ??
      [];
    return {
      shotId: source.shotId,
      sceneId: source.sceneId,
      directorDurationMs: source.endMs - source.startMs,
      requestedGenerationDurationMs:
        options.generationDurationMs?.[source.shotId] ??
        (source.shotId === "1-1/S4" ? 5800 : undefined),
      editDurationMs: options.editDurationMs?.[source.shotId],
      stateBefore: expectedState(shot.stateBefore, "start"),
      stateAfter: expectedState(shot.stateAfter, "end"),
      visible,
      props: stateProps(shot).map((prop) => mapProp(prop, shot)),
      actions: mapAction(shot),
      dialogue: lines,
      scriptDialogue: options.scriptDialogueByShot?.[source.shotId],
      directorDialogue: lines,
      referenceAssetIds: shot.referenceIds,
      environment: {
        location: shot.stateBefore?.background,
        keyLight: shot.stateBefore?.light,
        ambientSound: shot.cues?.audio?.ambient,
      },
      camera: {
        size: shot.size,
        lens: shot.lens,
        position: shot.position,
        composition: shot.composition,
        movement: shot.movement,
        subject: shot.focus,
      },
      sound: {
        ambient: shot.cues?.audio?.ambient,
        sfx: shot.cues?.audio?.sfx,
        music: shot.cues?.audio?.music,
      },
      pauseMs: shot.continuityPlan?.pauseMs,
      performanceMs: shot.continuityPlan?.performanceMs,
    };
  });
  const assets = buildAssets(card, direction.shots);
  if (options.verifiedSheetMediaIds && isMuseV2PilotCard(card))
    assets.push(
      ...verifiedCostumes(card, assets, options.verifiedSheetMediaIds)
    );
  return {
    source: {
      cardId: card.id,
      episodeId: first.episodeId,
      sceneId: first.sceneId,
      revisionId: first.revisionId ?? "unknown-revision",
      sourceHash,
    },
    environment: {
      location: direction.shots[0]?.stateBefore?.background,
      keyLight: direction.shots[0]?.stateBefore?.light,
    },
    assets,
    shots,
    channel: {
      minSeconds:
        shots.length > 1 && card.generationPlan?.tasks.length === 1
          ? 0.001
          : MUSE_MIN_SECONDS,
      maxSeconds: MUSE_MAX_SECONDS,
    },
  };
}

export function compileMuseV2Card(
  card: VideoBoardCard,
  options: MuseV2CardOptions = {}
): MuseV2CompileResult | null {
  const input = museV2InputFromCard(card, options);
  return input ? compileMuseV2(input, { preview: options.preview }) : null;
}

function pilotShot(source: NonNullable<VideoBoardCard["shotSources"]>[number]) {
  return (
    source.episodeId === "1" &&
    source.sceneId === "1-1" &&
    /^1-1\/S[1-9]$/u.test(source.shotId)
  );
}
export function isMuseV2PilotCard(card: VideoBoardCard) {
  return !!card.shotSources?.length && card.shotSources.every(pilotShot);
}

// 一段可能包含多个原镜。混入其他场次、漏镜或重复时不得回退为整集报价。
export function museV2PilotScope(cards: readonly VideoBoardCard[]) {
  const selected = cards.filter((c) => c.shotSources?.some(pilotShot));
  if (!selected.length) return "none";
  const ids = selected.flatMap((c) => c.shotSources!.map((s) => s.shotId));
  return selected.every(isMuseV2PilotCard) &&
    ids.length === 9 &&
    ids.every((id, i) => id === "1-1/S" + (i + 1))
    ? "complete"
    : "incomplete";
}
