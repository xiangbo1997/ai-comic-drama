import type { AssetSetMember } from "./assets/sets";
import type { AssetKind } from "./assets/types";
import { chooseContinuityAssets } from "./assets/importance";
import { buildAssetDecisions } from "./assets/asset-extraction-decisions";
import {
  characterShotEvidence,
  locationIdentity,
  visibleSpeakerName,
} from "./assets/subject-evidence";
import { sceneProductionFacts } from "./screenplay/production-manifest";
import type {
  TimedEpisode,
  TimedScene,
  TimedSegment,
  TimedShot,
} from "./timed-storyboard";
import type { VideoBoardCard, EpisodeBoardSource } from "./video-board";
import { MUSE_VIDEO_MAX_REFERENCES } from "./muse2api-settings";
import { VIDEO_BOARD_MAX_IMAGES } from "./video-board-generation";
import {
  allocateVideoBoardReference,
  compileVideoBoardPrompt,
} from "./video-board-references";

type NamedAsset = { kind: AssetKind; name: string };
const normalized = (value: string) =>
  value.normalize("NFKC").trim().toLowerCase();
/** 场景去掉内外和时段后比较，“夜 内 客厅”和“客厅”是同一处。 */
export const assetNameKey = ({ kind, name }: NamedAsset) =>
  kind +
  ":" +
  normalized(kind === "location" ? locationIdentity(name).name : name);

function requestedAssets(scene: TimedScene, segment: TimedSegment) {
  const wanted = new Map<string, NamedAsset>();
  function add(kind: AssetKind, name: string) {
    const key = assetNameKey({ kind, name });
    if (name.trim() && !wanted.has(key))
      wanted.set(key, { kind, name: name.trim() });
  }
  add("location", scene.location);
  for (const shot of segment.shots) {
    if (shot.direction) {
      for (const person of shot.direction.characters)
        add("character", person.name);
      for (const prop of shot.direction.props) add("prop", prop);
    } else {
      // 本地时序稿没有导演出镜表。只用画面、动作、已注明的角色和当面对白作依据。
      const text = [shot.visual, shot.action].filter(Boolean).join("\n");
      for (const cast of shot.castReferences ?? []) add("character", cast.name);
      for (const name of scene.characters)
        if (
          characterShotEvidence(name, { text, speaker: shot.speaker }).visible
        )
          add("character", name);
      for (const name of scene.props)
        if (text.includes(name)) add("prop", name);
      if (shot.speaker && shot.dialogue) {
        const facts = sceneProductionFacts({
          id: scene.id,
          location: scene.location,
          characters: [],
          props: [],
          lines: [
            {
              line: shot.sourceLine ?? 1,
              kind: "speech",
              speaker: shot.speaker,
              text: shot.dialogue,
            },
          ],
        });
        for (const name of facts.characters) add("character", name);
      }
    }
    for (const layer of shot.evidenceLayers ?? []) add("prop", layer.prop);
  }
  return [...wanted.values()];
}

/** 这一段里出镜说话的人。 */
export function speakersIn(
  episode: TimedEpisode,
  sceneId: string,
  segmentId: string
) {
  const scene = episode.scenes.find(({ id }) => id === sceneId);
  const segment = scene?.segments.find(({ id }) => id === segmentId);
  if (!scene || !segment) return [];
  const voices = new Set(
    segment.shots.flatMap(({ dialogue, speaker }) =>
      dialogue && speaker ? [visibleSpeakerName(speaker)] : []
    )
  );
  return requestedAssets(scene, segment).filter(
    ({ kind, name }) => kind === "character" && voices.has(name)
  );
}

/** 整个镜头就是拍它的道具。焦点落在人身上的特写不算，拿在手里的小物件不必都做图。 */
function featuredProps(shot: TimedShot) {
  const d = shot.direction;
  if (
    !d?.props.length ||
    d.props.length > 3 ||
    !/特写/u.test(shot.shotSize) ||
    /脸|面部|眼神|嘴|表情|神情|背影/u.test(d.focus)
  )
    return [];
  const named = d.props.filter((name) => d.focus.includes(name));
  if (named.length) return named;
  return /手/u.test(d.focus) ||
    d.characters.some(({ name }) => d.focus.includes(name))
    ? []
    : d.props;
}

// 时间分镜交接和文件导入使用同一套逐镜名单，连戏价值按整份分镜计算。
export function videoBoardAssetRequests(episodes: TimedEpisode[]) {
  const scenes = episodes.flatMap((episode) => episode.scenes);
  const segments = scenes.flatMap((scene) =>
    scene.segments.map((segment) => requestedAssets(scene, segment))
  );
  const shots = episodes.flatMap((episode) =>
    episode.scenes.flatMap((scene) =>
      scene.segments.flatMap((segment) =>
        segment.shots.map((shot) => ({
          episodeId: episode.episodeId,
          text: [
            [shot.shotSize, shot.direction?.focus || shot.visual]
              .filter(Boolean)
              .join(" "),
            shot.direction?.focus && shot.visual,
            shot.action,
          ]
            .filter(Boolean)
            .join("\n"),
          characters: requestedAssets(scene, { ...segment, shots: [shot] })
            .filter((item) => item.kind === "character")
            .map((item) => item.name),
          props: shot.direction?.props,
          speaker: shot.dialogue
            ? visibleSpeakerName(shot.speaker ?? "")
            : undefined,
          location: locationIdentity(scene.location).name,
          important: [
            ...(shot.evidenceLayers?.map(({ prop }) => prop) ?? []),
            ...featuredProps(shot),
          ],
        }))
      )
    )
  );
  const byKey = new Map<string, NamedAsset>();
  for (const item of segments.flat()) {
    const key = assetNameKey(item);
    if (
      !byKey.has(key) ||
      (item.kind === "location" && !locationIdentity(item.name).period)
    )
      byKey.set(key, item);
  }
  const assets = [...byKey.values()].map((item) =>
    item.kind === "location"
      ? { ...item, name: locationIdentity(item.name).name }
      : item
  );
  const subjects = new Set(
    buildAssetDecisions(
      assets.filter((asset) => asset.kind !== "prop"),
      shots
    )
      .filter((item) => item.selected)
      .map(assetNameKey)
  );
  const priority = new Map(
    chooseContinuityAssets(assets, shots)
      .filter(
        (item) => item.kind === "prop" || subjects.has(assetNameKey(item))
      )
      .map((item, index) => [assetNameKey(item), index])
  );
  return segments.map((requested) =>
    requested
      .filter((item) => priority.has(assetNameKey(item)))
      .map((item) => byKey.get(assetNameKey(item))!)
      .sort(
        (a, b) =>
          priority.get(assetNameKey(a))! - priority.get(assetNameKey(b))!
      )
  );
}

// 逐镜只选本段已绑定、类型和名称唯一的图片，不从分镜文件接受外部素材 ID。
export function linkDirectedShots(
  episodes: TimedEpisode[],
  cards: VideoBoardCard[],
  byShot?: NamedAsset[][][]
) {
  const segments = episodes.flatMap((episode) =>
    episode.scenes.flatMap((scene) =>
      scene.segments.map((segment) => ({ scene, segment }))
    )
  );
  return cards.map((card, index) => {
    if (!card.direction) return card;
    const { scene, segment } = segments[index];
    const unique = new Map<string, string | null>();
    for (const ref of card.references) {
      if (ref.type !== "image" || !ref.kind) continue;
      const key = assetNameKey({ kind: ref.kind, name: ref.name });
      unique.set(key, unique.has(key) ? null : ref.id);
    }
    const shots = card.direction.shots.map((shot, i) => {
      const source = segment.shots[i];
      if (shot.referenceIds || !source) return shot;
      // 正文工作区已有逐镜清单时，即使本镜清单为空也不再从镜头文字猜测。
      const requests = byShot
        ? (byShot[index]?.[i] ?? [])
        : requestedAssets(scene, { ...segment, shots: [source] });
      const ids = requests
        .map((item) => unique.get(assetNameKey(item)))
        .filter((id): id is string => Boolean(id));
      return ids.length ? { ...shot, referenceIds: ids } : shot;
    });
    return { ...card, direction: { shots } };
  });
}

export function linkStoryboardFileAssets(
  episodes: TimedEpisode[],
  cards: VideoBoardCard[],
  catalog: AssetSetMember[],
  limit: number = VIDEO_BOARD_MAX_IMAGES
) {
  const requests = videoBoardAssetRequests(episodes);
  if (requests.length !== cards.length)
    throw new Error("制作段与片段数量不一致，请重新核对分镜。");
  const { cards: linked, warnings } = bindCatalog(
    cards,
    requests,
    catalog,
    limit
  );
  return { cards: linkDirectedShots(episodes, linked), warnings };
}

/** 只补导入时缺的素材。已有同名图片的卡、已有关联和正文都不改。 */
export function linkMissingAssets(
  cards: VideoBoardCard[],
  missing: EpisodeBoardSource["warnings"],
  catalog: AssetSetMember[],
  limit: number = VIDEO_BOARD_MAX_IMAGES
) {
  const requests = cards.map((card) => {
    const held = new Set(
      card.references.flatMap((ref) =>
        ref.type === "image" && ref.kind
          ? [assetNameKey({ kind: ref.kind, name: ref.name })]
          : []
      )
    );
    return missing.filter(
      (item) => item.cardId === card.id && !held.has(assetNameKey(item))
    );
  });
  const { cards: linked } = bindCatalog(cards, requests, catalog, limit);
  const added = linked.reduce(
    (sum, card, index) =>
      sum + card.references.length - cards[index].references.length,
    0
  );
  return {
    added,
    cards: linked.map((card, index) =>
      card.references.length === cards[index].references.length
        ? cards[index]
        : card
    ),
  };
}

function bindCatalog(
  cards: VideoBoardCard[],
  requests: NamedAsset[][],
  catalog: AssetSetMember[],
  limit: number
) {
  const warnings: EpisodeBoardSource["warnings"] = [];
  const available = new Map<string, AssetSetMember[]>();
  for (const member of catalog) {
    const key = assetNameKey(member);
    const group = available.get(key) ?? [];
    group.push(member);
    available.set(key, group);
  }
  const linked = cards.map((card, index) => {
    const references = [...card.references];
    const capacity =
      Math.min(limit, MUSE_VIDEO_MAX_REFERENCES) -
      (card.muse?.media.length ?? 0) -
      Number(!!card.predecessorCardId);
    for (const asset of requests[index]) {
      const warn = (message: string) =>
        warnings.push({
          kind: asset.kind,
          name: asset.name,
          cardId: card.id,
          message,
        });
      // 仅凭当前素材库的审核回执绑定，文件里的 assetId、套装和图片版本均不参与匹配。
      let matches = available.get(assetNameKey(asset)) ?? [];
      if (asset.kind === "location" && matches.length > 1) {
        // 同一空间优先复用原场景。库内只有时段版时，仍允许唯一的同名版本。
        const original = matches.filter(
          (item) => !locationIdentity(item.name).period
        );
        const exact = matches.filter(
          (item) => normalized(item.name) === normalized(asset.name)
        );
        if (original.length || exact.length)
          matches = original.length ? original : exact;
      }
      const member = matches[0];
      if (!member) {
        warn("没有同类同名素材，可在素材库补齐后重新导入。");
        continue;
      }
      const images = member.images.filter((image) => image.autoBind);
      if (matches.length > 1 || images.length > 1) {
        warn("有多个匹配项，请在本段手动选择参考图。");
        continue;
      }
      const image = images[0];
      if (!image) {
        warn("没有可自动关联的已审主图，请核对素材版本和审核状态。");
        continue;
      }
      try {
        const ref = allocateVideoBoardReference(references, {
          type: "image",
          manual: true,
          name: member.name,
          kind: member.kind,
          assetId: member.assetId,
          revisionId: member.revisionId,
          variantId: image.variantId,
          purpose: image.variantName,
          title: image.title,
          mediaId: image.mediaId,
          contentHash: image.contentHash,
          imageLayout: image.imageLayout,
        });
        if (references.some((item) => item.id === ref.id)) continue;
        if (
          compileVideoBoardPrompt("", [...references, ref]).attachments.length >
          capacity
        ) {
          warn("本段已达参考图上限，请手动替换图片或拆分片段。");
          continue;
        }
        references.push(ref);
      } catch (cause) {
        warn((cause as Error).message);
      }
    }
    return { ...card, references };
  });
  return { cards: linked, warnings };
}
