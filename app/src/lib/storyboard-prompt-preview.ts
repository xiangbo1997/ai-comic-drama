import type { AssetKind } from "@/lib/assets/types";
import { storyboardReferenceDuty } from "./storyboard-reference-duty";
import {
  canContinueStoryboardShot,
  type ProjectStoryboardShot,
} from "@/lib/video-storyboard";

const assetLabels = { character: "角色", location: "场景", prop: "道具" };
type Reference = {
  name: string;
  kind: AssetKind;
  version: string;
  previewUrl?: string;
};
export type StoryboardVideoSlot = {
  slot: string;
  name: string;
  purpose: string;
  version: string;
  kind?: AssetKind;
  previewUrl?: string;
};

export function storyboardVideoSlotDuty(slot: StoryboardVideoSlot) {
  return storyboardReferenceDuty(slot.kind, slot.purpose === "运动起点");
}
export type StoryboardPromptShot = {
  id: string;
  startMs: number;
  endMs: number;
  visual: string;
  action?: string | null;
  shotSize?: string | null;
  camera?: string | null;
  lighting?: string | null;
  dialogue?: string | null;
  speaker?: string;
  sound?: string;
  continuity?: string;
  sourceLine?: number;
};

export function storyboardPreviewText(value: string) {
  return value.replace(
    /(?:https?:\/\/|\/\/|\/(?:api|storage)\/|data:[\w.+/-]+[;,])[^\s，。；、！？”」<>]+/gi,
    "[附件地址]"
  );
}

export function storyboardSegmentShots(
  selected: ProjectStoryboardShot,
  shots: ProjectStoryboardShot[]
) {
  const sourceKey = (shot: ProjectStoryboardShot) =>
    shot.source
      ? JSON.stringify([
          shot.source.scope,
          shot.source.version,
          shot.source.episodeId,
        ])
      : shot.sourceDocumentKey;
  const key = sourceKey(selected);
  if (!key || !selected.sourceSceneId || !selected.segmentId) return [selected];
  return shots.filter(
    (shot) =>
      sourceKey(shot) === key &&
      shot.sourceEpisodeId === selected.sourceEpisodeId &&
      shot.sourceSceneId === selected.sourceSceneId &&
      shot.segmentId === selected.segmentId
  );
}

export function storyboardProductionSegmentShots(
  selected: ProjectStoryboardShot,
  shots: ProjectStoryboardShot[]
) {
  const authored = storyboardSegmentShots(selected, shots);
  if (authored.length !== 1 || !selected.segmentId) return authored;
  const sameScene = shots
    .filter(
      (shot) =>
        canContinueStoryboardShot(selected, shot) &&
        shot.sourceDocumentKey === selected.sourceDocumentKey
    )
    .sort((a, b) => a.startMs - b.startMs);
  const sizes = new Map<string, number>();
  for (const shot of sameScene) {
    if (shot.segmentId)
      sizes.set(shot.segmentId, (sizes.get(shot.segmentId) ?? 0) + 1);
  }
  const connected = (
    left?: ProjectStoryboardShot,
    right?: ProjectStoryboardShot
  ) =>
    left?.segmentId &&
    right?.segmentId &&
    sizes.get(left.segmentId) === 1 &&
    sizes.get(right.segmentId) === 1 &&
    left.endMs === right.startMs;
  const index = sameScene.findIndex(
    (shot) => shot.sceneId === selected.sceneId
  );
  if (index < 0) return authored;
  let start = index;
  while (connected(sameScene[start - 1], sameScene[start])) start--;
  const first = index - ((index - start) % 2);
  const second = sameScene[first + 1];
  return connected(sameScene[first], second)
    ? [sameScene[first], second]
    : authored;
}

export function storyboardVideoSlots(
  protocol: string,
  first: { name: string; version: string; previewUrl?: string } | null,
  references: Reference[]
): StoryboardVideoSlot[] {
  const muse = protocol === "muse2api" || protocol === "jimeng-cli";
  return [
    ...(first
      ? [{ ...first, slot: muse ? "[图1]" : "首帧", purpose: "运动起点" }]
      : []),
    ...(muse
      ? references.map(({ name, kind, version, previewUrl }, index) => ({
          slot: `[图${index + (first ? 2 : 1)}]`,
          name: storyboardPreviewText(name),
          purpose: `${assetLabels[kind]}参考`,
          version,
          kind,
          ...(previewUrl && { previewUrl }),
        }))
      : []),
  ];
}

export function formatStoryboardPrompt({
  shots,
  originMs,
  references,
  aspect,
  soundMode = "post",
}: {
  shots: StoryboardPromptShot[];
  originMs: number;
  references: string[];
  aspect?: string;
  soundMode?: "post" | "native";
}) {
  const oneLine = (value: string) =>
    storyboardPreviewText(value).replace(/\s+/g, " ").trim();
  const narration = shots.map((shot, index) => {
    const visual = [
      shot.shotSize,
      shot.camera === "static" ? "固定机位" : shot.camera,
      shot.lighting,
      shot.visual,
      shot.action,
    ]
      .filter((part): part is string => !!part?.trim())
      .map(oneLine);
    const dialogue = shot.dialogue?.trim();
    // 去除画面描述里带引号的同一句台词，由声源方案决定是否写入模型正文。
    const details = [
      ...new Set(
        dialogue
          ? visual.map((text) =>
              [`「${dialogue}」`, `“${dialogue}”`, `"${dialogue}"`]
                .reduce(
                  (current, quoted) =>
                    current.replaceAll(storyboardPreviewText(quoted), ""),
                  text
                )
                .trim()
            )
          : visual
      ),
    ].filter(Boolean);
    if (soundMode === "native") {
      if (shot.sound) details.push(oneLine(shot.sound));
      if (dialogue)
        details.push(oneLine(`${shot.speaker || "画内人物"}：「${dialogue}」`));
    }
    return `镜头${index + 1}（${(shot.startMs - originMs) / 1000}–${(shot.endMs - originMs) / 1000}秒）：${details.join("，")}`;
  });
  return [
    `【参考】\n${(references.length ? references : ["参考素材待核对"]).map(oneLine).join("\n")}`,
    `【叙事】\n${narration.join("\n")}`,
    `【约束】\n${aspect ? `画幅 ${oneLine(aspect)}。` : ""}保持服装、道具和空间连续。按镜头动作收束，避免穿模、误印字幕或参考编号。`,
  ].join("\n\n");
}

export type ProductionPromptPreview = {
  segmentId?: string;
  originMs: number;
  sourceVersion?: number;
  sourceFingerprint: string;
  aspect: string;
  shots: {
    sceneId: string;
    shot: StoryboardPromptShot;
    duration: number;
    mode: string;
    model?: string;
    slots: StoryboardVideoSlot[];
    issue?: string;
    state?: string;
    warnings?: string[];
  }[];
};
