import { defaultWritingSettings, WritingSettingsZ } from "./contracts";
import type { DramaScriptArtifact } from "@/types/drama";
import type { WritingSettings } from "./types";

export const dramaAgentWritingOperation = (projectId: string) =>
  `project-writing-${projectId}`;

export function dramaAgentWritingSettings(
  input: Pick<DramaScriptArtifact, "worldview" | "style" | "aspectRatio"> &
    Partial<Pick<DramaScriptArtifact, "filmTitle" | "genre" | "durationSec">>,
  episodeCount = 1,
  model?: { configId?: string; modelId?: string }
): WritingSettings {
  const base = defaultWritingSettings("short_drama");
  return WritingSettingsZ.parse({
    ...base,
    requirements: input.worldview.trim(),
    specification: {
      medium: "short_drama",
      episodeCount: Math.max(1, episodeCount),
      targetEpisodeSeconds: Math.max(10, Math.round(input.durationSec ?? 60)),
    },
    style: input.style,
    aspectRatio: input.aspectRatio as WritingSettings["aspectRatio"],
    configId: model?.configId ?? "",
    modelId: model?.modelId ?? "",
    storyBrief: {
      coreIdea: input.filmTitle,
      storyType: input.genre,
      background: input.worldview,
    },
    expression:
      "剧本 Agent 生成的结构化分集正文。每一步立即写入平台剧本工作区，沿用当前版本、审核报告和跨集上下文。",
  });
}
