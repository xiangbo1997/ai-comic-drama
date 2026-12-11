import type { ProjectStoryboardContext } from "@/lib/video-storyboard";
import type { ProjectDetail } from "@/types";

export const projectId = "video-workspace";
export const modelId = "seedance-fast";
export const firstFrame = "/media/first-frame.gif";
export const videoUrl = "/media/candidate.mp4";
export const description =
  "场景：老店后厨。\n人物：秀兰、阿宁。\n道具：铜钥匙。\n中景固定，秀兰把钥匙推过木桌。阿宁抬头看她，双手仍停在桌沿。\n结束状态：钥匙停在阿宁面前，秀兰收回手。";

export function sampleProject(): ProjectDetail {
  return {
    id: projectId,
    title: "老店交接 · 第 1 集",
    status: "DRAFT",
    style: "cinematic",
    aspectRatio: "9:16",
    inputText: null,
    characters: [],
    scenes: [
      {
        id: "s1",
        order: 1,
        shotType: "中景",
        description,
        dialogue: "这把钥匙，现在交给你。",
        narration: null,
        emotion: "neutral",
        duration: 6,
        imageUrl: firstFrame,
        videoUrl: null,
        audioUrl: null,
        imageStatus: "COMPLETED",
        videoStatus: "PENDING",
        audioStatus: "PENDING",
      },
      {
        id: "s2",
        order: 2,
        shotType: "远景",
        description: "阿宁走出店门，把钥匙放进口袋。",
        dialogue: null,
        narration: null,
        emotion: "neutral",
        duration: 7,
        imageUrl: null,
        videoUrl: null,
        audioUrl: null,
        imageStatus: "PENDING",
        videoStatus: "PENDING",
        audioStatus: "PENDING",
      },
    ],
  };
}

const assetSetId = "shop-assets";
const source = { scope: "standalone:shop-board", version: 2, episodeId: "1" };

export const storyboard: ProjectStoryboardContext = {
  assetSet: {
    id: assetSetId,
    name: "老店本集素材",
    members: [
      { assetId: "xiulan", kind: "character", name: "秀兰" },
      { assetId: "key", kind: "prop", name: "铜钥匙" },
    ],
  },
  shots: [
    {
      sceneId: "s1",
      key: "shop-kitchen",
      episodeTitle: "第 1 集",
      shotId: "S01",
      location: "老店后厨",
      startMs: 0,
      endMs: 6000,
      characters: ["秀兰", "阿宁"],
      props: ["铜钥匙"],
      speaker: "秀兰",
      action: "秀兰把钥匙推过木桌",
      selectedIds: ["xiulan", "key"],
      unavailableIds: [],
      matchedAtSetId: assetSetId,
      source,
    },
    {
      sceneId: "s2",
      key: "storefront",
      episodeTitle: "第 1 集",
      shotId: "S02",
      location: "老店门外",
      startMs: 6000,
      endMs: 13000,
      characters: ["阿宁"],
      props: ["铜钥匙"],
      action: "阿宁把钥匙放进口袋",
      selectedIds: ["key"],
      unavailableIds: [],
      matchedAtSetId: assetSetId,
      source,
    },
  ],
};

export const modelConfigs = {
  configs: [
    {
      id: modelId,
      providerId: "seedance",
      provider: {
        id: "seedance",
        name: "Seedance",
        slug: "seedance",
        category: "VIDEO",
        models: [{ id: "seedance-2-fast", name: "Seedance 2.0 Fast" }],
      },
      selectedModel: "seedance-2-fast",
      isDefault: true,
      testStatus: "SUCCESS",
      isEnabled: true,
    },
  ],
};
