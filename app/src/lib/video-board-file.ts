import { resolveIdentity } from "./episode-identity";
import { timedDirectionCuesSchema } from "@/lib/timed-storyboard-direction";
import type { TimedDocument, TimedShot } from "@/lib/timed-storyboard";
import type { VideoBoardCard, VideoBoardDocument } from "@/lib/video-board";
import {
  videoBoardDirectionSchema,
  type VideoBoardShot,
} from "@/lib/video-board-direction";

export function directedShot(
  shot: TimedShot,
  previousShotId?: string
): VideoBoardShot {
  const d = shot.direction;
  const cast = shot.castIdentities ?? [];
  const identity = (label: string) => resolveIdentity(label, cast)?.id ?? label;
  // 只把画内对象编进本镜指令。后续修改直接作用于结构化状态，不复写成第二份描述。
  const visible = (state?: TimedShot["stateBefore"]) =>
    !d || !state
      ? state
      : {
          ...state,
          characters: state.characters.filter((actor) =>
            d.characters.some(
              (item) => identity(item.name) === identity(actor.name)
            )
          ),
          props: state.props.filter((prop) => d.props.includes(prop.name)),
        };
  const offscreen = (state?: TimedShot["stateBefore"]) => {
    if (!state) return;
    const shown = visible(state)!;
    const characters = state.characters.filter(
      (x) => !shown.characters.includes(x)
    );
    const props = state.props.filter((x) => !shown.props.includes(x));
    return characters.length || props.length
      ? { ...state, characters, props }
      : undefined;
  };
  const result: VideoBoardShot = {
    ...(d && {
      continuityPlan: {
        version: 1 as const,
        cast,
        visible: d.characters.map((p) => p.name),
        props: d.props,
        speaker: shot.speaker || undefined,
        speakerId: shot.speakerId,
        dialogue: shot.dialogue || undefined,
        dialogueLines: shot.dialogueLines,
        characterReferences: [
          ...new Map(
            (shot.stateBefore?.characters ?? [])
              .filter(
                (actor) =>
                  actor.characterId &&
                  actor.identityReferenceIds?.length &&
                  actor.costumeReferenceIds?.length &&
                  actor.costumeId &&
                  actor.appearanceState
              )
              .map((actor) => [
                actor.characterId!,
                {
                  characterId: actor.characterId!,
                  identityReferenceIds: actor.identityReferenceIds!,
                  costumeReferenceIds: actor.costumeReferenceIds!,
                  costumeId: actor.costumeId!,
                  appearanceState: actor.appearanceState!,
                },
              ])
          ).values(),
        ],
        action: shot.action,
        offscreenBefore: offscreen(shot.stateBefore),
        offscreenAfter: offscreen(shot.stateAfter),
        visual: shot.visual,
        sound: shot.sound,
        ...(shot.evidenceLayers?.length && {
          evidenceLayers: shot.evidenceLayers,
        }),
        postText: shot.evidenceLayers?.map((x) => x.text),
        measuredSpeechMs: shot.measuredSpeechMs,
        performanceMs: d.performanceMs,
        pauseMs: d.pauseMs,
        speechRate: d.speechRate,
        audioMode: d.audioMode,
        sourceLine: shot.sourceLine,
        previousShotId,
        locationId: shot.stateBefore?.locationId,
        continuityGroupId: shot.stateBefore?.continuityGroupId,
      },
    }),
    seconds: (shot.endMs - shot.startMs) / 1000,
    size: shot.shotSize,
    movement: shot.camera,
    light: shot.lighting,
    stateBefore: visible(shot.stateBefore),
    stateAfter: visible(shot.stateAfter),
  };
  if (!d) return result;
  const cues = timedDirectionCuesSchema.parse(d);
  return {
    ...result,
    intent: [d.intent, d.framingReason, d.motion && `运镜幅度${d.motion}`]
      .filter(Boolean)
      .join("，"),
    focus: d.focus,
    lens: d.lens,
    composition: d.composition,
    position: d.cameraPosition,
    axis: d.axisSide,
    blocking: d.characters
      .map(({ name, framing }) => [name, framing].join(" "))
      .join("\n"),
    props: d.props
      .filter(
        (name) =>
          !result.stateBefore?.props.some((p) => p.name === name) &&
          !result.stateAfter?.props.some((p) => p.name === name)
      )
      .join("、"),
    ...(Object.keys(cues).length && { cues }),
    performance: [
      d.performance,
      d.performanceMs && `表演${d.performanceMs / 1000}秒`,
      d.pauseMs && `停顿${d.pauseMs / 1000}秒`,
      d.speechRate && `语速每秒${d.speechRate}字`,
    ]
      .filter(Boolean)
      .join("，"),
    cut: d.cut,
  };
}

export function storyboardVideoCards(
  document: TimedDocument,
  defaults: VideoBoardDocument["defaults"]
): VideoBoardCard[] {
  const cards: VideoBoardCard[] = [];
  for (const board of document.boards) {
    let previousShotId: string | undefined;
    for (const scene of board.scenes) {
      for (const segment of scene.segments) {
        const directed = segment.shots.some(
          (shot) => shot.direction || shot.stateBefore || shot.stateAfter
        );
        const direction = directed
          ? videoBoardDirectionSchema.safeParse({
              shots: segment.shots.map((shot, i) =>
                directedShot(shot, i ? segment.shots[i - 1].id : previousShotId)
              ),
            })
          : undefined;
        previousShotId = segment.shots.at(-1)?.id;
        if (direction && !direction.success)
          throw new Error(
            "分镜中的导演设置过长，请精简本镜人物或道具状态后重新导入。"
          );
        const shotLines = segment.shots.map((shot, index) => {
          const start = (shot.startMs - segment.startMs) / 1000;
          const end = (shot.endMs - segment.startMs) / 1000;
          return [
            directed
              ? `镜头 ${index + 1}：`
              : `镜头 ${index + 1}（${start}–${end}秒）`,
            shot.visual,
            shot.action,
            !directed &&
              [shot.shotSize, shot.camera, shot.lighting]
                .filter(Boolean)
                .join("，"),
            !shot.dialogueLines?.length &&
              shot.dialogue &&
              [shot.speaker, shot.dialogue].filter(Boolean).join("："),
            shot.dialogueLines?.length &&
              shot.dialogueLines
                .map(
                  (line) =>
                    `${line.originalLabel}：${line.text}（${line.startMs}–${line.endMs}ms，${line.delivery}）`
                )
                .join("\n"),
            shot.sound,
            shot.continuity,
          ]
            .filter(Boolean)
            .join("\n");
        });
        const prompt = [
          scene.location,
          directed ? undefined : scene.characters.join("、"),
          directed ? undefined : scene.props.join("、"),
          scene.anchor,
          segment === scene.segments[0] && scene.opening,
          directed && scene.axis && `轴线：${scene.axis}`,
          segment.blocking,
          ...shotLines,
        ]
          .filter(Boolean)
          .join("\n\n");
        if (prompt.length > 48_000)
          throw new Error(
            "分镜中有制作段超过单张卡片的提示词长度，请拆分制作段后重新导出。"
          );
        const duration = Math.max(
          1,
          Math.ceil((segment.endMs - segment.startMs) / 1000)
        );
        if (duration > 60)
          throw new Error("分镜中有制作段超过 60 秒，请拆分制作段后重新导出。");
        const card: VideoBoardCard = {
          ...defaults,
          id: crypto.randomUUID(),
          title: `${board.title.slice(0, 120)} · ${cards.length + 1}`,
          prompt,
          ...(direction && { direction: direction.data }),
          duration,
          aspectRatio:
            segment.shots.find((shot) => shot.generation)?.generation?.aspect ??
            defaults.aspectRatio,
          references: [],
          sourceSceneIds: [],
          shotSources: segment.shots.map((shot) => ({
            episodeId: board.episodeId,
            sceneId: scene.id,
            segmentId: segment.id,
            shotId: shot.id,
            ...(shot.locked && { locked: true as const }),
            startMs: shot.startMs,
            endMs: shot.endMs,
            ...(document.screenplay && {
              revisionId: document.screenplay.revisionId,
            }),
            ...(document.sourceBasis && { sourceBasis: document.sourceBasis }),
          })),
        };
        cards.push(card);
        if (cards.length > 100)
          throw new Error("分镜文件超过 100 个制作段，请分集导出再导入。");
      }
    }
  }
  return cards;
}
