import {
  formatStoryboardPrompt,
  storyboardPreviewText,
  storyboardVideoSlotDuty,
  type StoryboardPromptShot,
  type StoryboardVideoSlot,
} from "@/lib/storyboard-prompt-preview";
import type { TimedDirectionState } from "@/lib/timed-storyboard-direction";
import type { ProjectStoryboardShot } from "@/lib/video-storyboard";

export type StoryboardSegmentVideoPlan = {
  segmentId?: string;
  sourceFingerprint: string;
  sceneIds: string[];
  aspect: "9:16" | "16:9" | "1:1";
  duration: number;
  shots: { sceneId: string; shot: StoryboardPromptShot }[];
  references: StoryboardVideoSlot[];
  prompt: string;
  model?: string;
  issue?: string;
  warnings: string[];
};

export type StoryboardSegmentVideoTask = {
  id: string;
  status: "PROCESSING" | "COMPLETED" | "FAILED";
  sourceFingerprint: string;
  prompt: string;
  videoUrl?: string;
  duration?: number;
  error?: string;
};

export function formatStoryboardSegmentVideo(input: {
  shots: StoryboardPromptShot[];
  aspect: StoryboardSegmentVideoPlan["aspect"];
  duration: number;
  location: string;
  sceneDirection?: ProjectStoryboardShot["sceneDirection"];
  startState?: TimedDirectionState;
  endState?: TimedDirectionState;
  style?: string | null;
  characters: string[];
  props: string[];
  states: { shotId: string; changes: string[] }[];
  references: StoryboardVideoSlot[];
}) {
  const first = input.shots[0];
  const originMs = first?.startMs ?? 0;
  const last = input.shots.at(-1);
  const line = (value: string) =>
    storyboardPreviewText(value).replace(/\s+/g, " ").trim();
  const list = (
    values: string[],
    kind: NonNullable<StoryboardVideoSlot["kind"]>
  ) =>
    [...new Set(values.map(line).filter(Boolean))]
      .map((name) => {
        const slots = input.references
          .filter(
            (reference) => reference.kind === kind && reference.name === name
          )
          .map(({ slot }) => slot);
        return [name, ...slots].join(" ");
      })
      .join("、");
  const stateText = (state: TimedDirectionState) =>
    [
      ...state.characters
        .filter(({ name }) => input.characters.includes(name))
        .map(
          ({ name, position, facing, gaze, pose }) =>
            `${line(name)} · ${[position, facing, gaze, pose].map(line).join("，")}`
        ),
      ...state.props
        .filter(({ name }) => input.props.includes(name))
        .map(
          ({ name, position, holder, state }) =>
            `${line(name)} · ${[position, state, ...(holder ? [`由${holder}持有`] : [])].map(line).join("，")}`
        ),
      `光线与陈设 ${line(state.light)}，${line(state.background)}`,
    ].join("\n");
  const formatTake = formatStoryboardPrompt({
    shots: input.shots,
    originMs,
    aspect: input.aspect,
    references: input.references.map(
      (reference) =>
        `${reference.slot} ${reference.purpose} ${reference.name} · ${storyboardVideoSlotDuty(reference)}`
    ),
    soundMode: "post",
  });
  const continuity = input.shots.flatMap((shot, index) => {
    const changes =
      input.states.find(({ shotId }) => shotId === shot.id)?.changes ?? [];
    const details = [shot.continuity, ...changes]
      .filter((part): part is string => !!part?.trim())
      .map(line);
    return details.length
      ? [`镜头${index + 1} · ${[...new Set(details)].join("。")}`]
      : [];
  });
  const performance = input.shots.flatMap((shot, index) => {
    if (!shot.dialogue?.trim() || !shot.speaker?.trim()) return [];
    const speaker = line(shot.speaker);
    return [
      /电话|画外|旁白|\b(?:OS|VO)\b/iu.test(speaker)
        ? `镜头${index + 1} · ${speaker}是画外声，不生成说话人入画，只表现画内人物反应。`
        : `镜头${index + 1} · ${speaker}说话，其他人物只做对应反应。`,
    ];
  });
  const holdEnd = last && last.endMs - originMs < input.duration * 1000;
  return [
    [
      "【本段】",
      `生成一个 ${input.duration} 秒视频，在指定时间按顺序完成段内切镜。保持同一场戏的身份、光线、空间轴线和道具归属。`,
      input.style && `风格 ${line(input.style)}`,
      input.location && `场景 ${list([input.location], "location")}`,
      input.characters.length &&
        `人物 ${list(input.characters, "character")}。每镜仅出现该镜明确在场的人物。`,
      input.props.length && `道具 ${list(input.props, "prop")}`,
      input.sceneDirection?.anchor &&
        `空间锚点 ${line(input.sceneDirection.anchor)}`,
      input.sceneDirection?.axis &&
        `空间轴线 ${line(input.sceneDirection.axis)}`,
    ]
      .filter(Boolean)
      .join("\n"),
    input.startState
      ? `【初始站位与道具】\n${stateText(input.startState)}`
      : input.sceneDirection?.opening &&
        `【初始站位】\n${line(input.sceneDirection.opening)}`,
    formatTake,
    continuity.length && ["【连戏与道具状态】", ...continuity].join("\n"),
    [
      "【表演】",
      ...performance,
      "对白和字幕交由后期。画内说话人做自然表演。保持拍摄空间与人物关系清楚。",
    ].join("\n"),
    [
      "【结束状态】",
      input.endState
        ? stateText(input.endState)
        : "收在末镜动作完成时的人物与道具位置。",
      holdEnd && "短暂保持结束状态至段尾。",
    ]
      .filter(Boolean)
      .join("\n"),
  ]
    .filter(Boolean)
    .join("\n\n");
}
