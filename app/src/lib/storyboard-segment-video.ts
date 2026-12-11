import {
  formatStoryboardPrompt,
  storyboardPreviewText,
  type StoryboardPromptShot,
  type StoryboardVideoSlot,
} from "@/lib/storyboard-prompt-preview";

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
  const list = (values: string[]) => [...new Set(values.map(line))].join("、");
  const formatTake = formatStoryboardPrompt({
    shots: input.shots,
    originMs,
    aspect: input.aspect,
    references: input.references.map(
      ({ slot, purpose, name }) => `${slot} ${purpose} ${name}`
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
      input.location && `场景 ${line(input.location)}`,
      input.characters.length &&
        `涉及人物 ${list(input.characters)}。每镜仅出现该镜明确在场的人物。`,
      input.props.length && `道具 ${list(input.props)}`,
      "按镜头一的画面和资产入镜状态起画。按各镜描述完成视线、站位和道具交接。",
    ]
      .filter(Boolean)
      .join("\n"),
    formatTake,
    continuity.length && ["【连戏与道具状态】", ...continuity].join("\n"),
    [
      "【表演与收尾】",
      ...performance,
      "对白和字幕交由后期。画内说话人做自然表演。保持拍摄空间与人物关系清楚。",
      `收在末镜动作完成时的人物与道具位置。${holdEnd ? "短暂保持结束状态至段尾。" : ""}`,
    ].join("\n"),
  ]
    .filter(Boolean)
    .join("\n\n");
}
