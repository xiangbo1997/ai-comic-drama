import type { VideoBoardCard } from "@/lib/video-board";
import type { MuseV2DialogueLine } from "@/lib/muse-v2-contract";

export function pilot() {
  const lines: Record<string, MuseV2DialogueLine[]> = {};
  const sheet = new Set(["兰", "丽", "国", "芬"]);
  const actors = ["兰", "国", "丽", "丽", "兰", "国", "芬", "兰", "兰"];
  const dialogue = [
    "哥，妈手术费三万，你去交吧。",
    "",
    "",
    "我们攒的钱得提前还房贷。妈跟你住，你先垫。",
    "",
    "听你嫂子的。",
    "秀兰，你先给妈垫上吧。",
    "",
    "妈，你的退休金呢？",
  ];
  let start = 0;
  const cards = [4150, 1550, 1500, 4777, 1400, 2800, 4200, 2650, 2882].map(
    (ms, i) => {
      const name = actors[i],
        text = dialogue[i],
        shotId = "1-1/S" + (i + 1),
        startMs = start;
      start += ms;
      const state = {
        locationId: "room",
        continuityGroupId: "ward",
        background: "病房",
        light: "日光",
        characters: [
          {
            name,
            characterId: name,
            screenSide: "left",
            position: "床边",
            gaze: "缴费单",
          },
        ],
        props: [
          {
            instanceId: "bill",
            name: "缴费单",
            holder: "兰",
            hand: "right",
            position: "胸前",
            state: "持单",
          },
        ],
      };
      lines[shotId] = text
        ? [
            {
              id: shotId,
              sourceLine: i + 1,
              speakerName: name,
              speakerId: name,
              delivery: "onscreen",
              text,
              lipSync: true,
            },
          ]
        : [];
      const references = [name, "room"].map((id) => ({
        id: id + i,
        kind: id === "room" ? "location" : "character",
        assetId: id,
        name: id,
        type: "image",
        mediaId: id,
        revisionId: "rev",
        variantId: "v",
        contentHash: "a".repeat(64),
      }));
      return {
        id: i === 5 ? "card4" : "card" + i,
        prompt: "原稿",
        aspectRatio: "9:16",
        duration: 5,
        references,
        shotSources: [
          {
            episodeId: "1",
            sceneId: "1-1",
            revisionId: "revision",
            shotId,
            startMs,
            endMs: start,
          },
        ],
        direction: {
          shots: [
            {
              seconds: ms / 1000,
              axis: "A",
              size: "近景",
              movement: "固定",
              composition: "承接S5，968毫秒开口",
              referenceIds: references.map((r) => r.id),
              stateBefore: structuredClone(state),
              stateAfter: state,
              cues: {
                audio: {
                  speechStartMs: [0, 0, 0, 0, 0, 968, 1042, 0, 0][i],
                  speechEndMs: [3285, 0, 0, 4577, 0, 2450, 3950, 0, 2382][i],
                },
              },
              continuityPlan: {
                version: 1,
                sourceLine: i + 1,
                visible: [name],
                cast: [{ name, id: name, aliases: [] }],
                props: ["缴费单"],
                action: i === 2 ? "丽推回缴费单。" : name + "看向缴费单。",
                speaker: text ? name : undefined,
                speakerId: text ? name : undefined,
                dialogue: text || undefined,
                pauseMs: [250, 350, 150, 200, 400, 350, 250, 950, 500][i],
              },
            },
          ],
        },
      } as unknown as VideoBoardCard;
    }
  );
  return { cards, lines, sheet };
}
