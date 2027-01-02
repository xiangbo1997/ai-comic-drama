import type { VideoBoardCard } from "@/lib/video-board";

/** 三镜的客厅戏：小满站在左边，妈妈坐在右边沙发上。 */
export function stageCard(): VideoBoardCard {
  const people = [
    {
      name: "小满",
      characterId: "xm",
      screenSide: "left",
      position: "客厅左侧",
      facing: "面向妈妈",
      gaze: "看着妈妈",
      gazeTarget: "妈妈",
      pose: "站立",
    },
    {
      name: "妈妈",
      characterId: "mm",
      screenSide: "right",
      position: "客厅沙发上",
      facing: "面向小满",
      gaze: "看着小满",
      gazeTarget: "小满",
      pose: "坐着",
    },
  ];
  const state = {
    locationId: "room",
    characters: people,
    props: [
      {
        name: "怀表",
        instanceId: "watch",
        holder: "小满",
        hand: "right",
        position: "胸前",
        state: "合着",
      },
    ],
    background: "客厅，沙发靠墙，旁边有窗",
    light: "傍晚侧光",
  };
  const shot = (
    visible: string[],
    speaker: string,
    text: string,
    camera: object
  ) => ({
    seconds: 3,
    axis: "A",
    referenceIds: ["a", "b"],
    stateBefore: structuredClone(state),
    stateAfter: structuredClone(state),
    composition: "三分构图",
    light: "自然侧光",
    performance: "停半拍再开口",
    continuityPlan: {
      version: 1,
      cast: [
        { id: "xm", name: "小满", aliases: [] },
        { id: "mm", name: "妈妈", aliases: [] },
      ],
      visible,
      props: ["怀表"],
      speaker,
      speakerId: speaker === "小满" ? "xm" : "mm",
      dialogue: text,
      dialogueLines: [
        {
          id: text,
          sourceLine: 1,
          originalLabel: speaker,
          text,
          speakerId: speaker === "小满" ? "xm" : "mm",
          delivery: "onscreen",
          lipSync: true,
          listenerIds: [],
          startMs: 400,
          endMs: 2400,
        },
      ],
      action: `${speaker}看着对方说话`,
    },
    ...camera,
  });
  const reference = (id: string, name: string, kind: string) => ({
    id,
    type: "image",
    alias: `@${name}-1`,
    name,
    kind,
    assetId: id,
    mediaId: id,
    revisionId: id,
    variantId: id,
    contentHash: id.repeat(64),
  });
  return {
    id: "stage",
    title: "客厅对话",
    duration: 9,
    aspectRatio: "9:16",
    sourceSceneIds: [],
    references: [
      reference("a", "小满", "character"),
      reference("b", "妈妈", "character"),
      reference("c", "客厅", "location"),
    ],
    prompt:
      "镜头1（全景）：小满拿着怀表站在客厅，妈妈坐在沙发上。\n小满：这块表是谁的？\n镜头2（近景）：小满盯着妈妈。\n小满：你说话呀。\n镜头3（中景）：妈妈低头不看。\n妈妈：别问了。",
    direction: {
      shots: [
        shot(["小满", "妈妈"], "小满", "这块表是谁的？", {
          size: "全景",
          position: "平视",
          movement: "固定",
          lens: "35mm",
        }),
        shot(["小满"], "小满", "你说话呀。", {
          size: "近景",
          position: "平视，侧前方",
          movement: "固定",
          lens: "85mm 人像",
          focus: "小满",
        }),
        shot(["妈妈"], "妈妈", "别问了。", {
          size: "中景",
          position: "略俯拍",
          movement: "缓推",
          lens: "50mm 标准",
          focus: "妈妈",
        }),
      ],
    },
  } as unknown as VideoBoardCard;
}
