import { describe, expect, it } from "vitest";
import { eyeline } from "@/lib/eyeline";
import { newStaging, stageShot } from "@/lib/shot-staging";
import type { VideoBoardShot } from "@/lib/video-board-direction";

type Person = [name: string, side?: string, gaze?: string, after?: string];
const shot = (
  people: Person[],
  {
    speaker,
    action = "动作",
    position = "正面，平视",
    cast = people.map(([name]) => name),
  }: {
    speaker?: string;
    action?: string;
    position?: string;
    cast?: string[];
  } = {}
) => {
  const state = (end: boolean) => ({
    light: "日光",
    background: "现场",
    props: [],
    characters: people.map(([name, side, gaze = "待核对", after]) => ({
      name,
      position: "待核对",
      facing: gaze,
      gaze,
      pose: "站立",
      ...((end ? (after ?? side) : side) && {
        screenSide: end ? (after ?? side) : side,
      }),
      ...(after && { movementReason: "走过去" }),
    })),
  });
  return {
    seconds: 4,
    position,
    stateBefore: state(false),
    stateAfter: state(true),
    continuityPlan: {
      version: 1,
      cast: cast.map((name) => ({ id: "id-" + name, name, aliases: [] })),
      visible: people.map(([name]) => name),
      props: [],
      action,
      ...(speaker && {
        speaker,
        speakerId: "id-" + speaker,
        dialogue: "台词。",
      }),
    },
  } as VideoBoardShot;
};
const play = (...shots: VideoBoardShot[]) => {
  const scene = newStaging();
  return shots.map((s) => stageShot(s, scene));
};

describe("任何剧本都先定好站位和视线", () => {
  it("职场两人：只写正面也会面对面，反打左右不换", () => {
    const cast = ["林总", "小周"];
    const [ask, answer] = play(
      shot([["林总", "left"], ["小周"]], { speaker: "林总", cast }),
      // 反打时出镜顺序反过来，左右仍和前一镜一致。
      shot([["小周"], ["林总"]], { speaker: "小周", cast })
    );
    expect(eyeline(ask).text).toBe(
      "林总在画左，小周在画右，两人面对面，看着对方，不看镜头"
    );
    expect(ask.position).toBe("从小周肩后拍林总，小周只露肩背");
    expect(eyeline(answer).text).toContain("小周在画右，林总在画左");
    expect(answer.position).toBe("从林总肩后拍小周，林总只露肩背");
    expect(answer.blocking).toContain("两人面对面");
  });

  it("单人近景对画外的人说话，方向和全景对得上", () => {
    const cast = ["阿宁", "陈警官"];
    const [, close] = play(
      shot(
        [
          ["阿宁", "right"],
          ["陈警官", "left"],
        ],
        {
          speaker: "陈警官",
          cast,
        }
      ),
      shot([["阿宁"]], { speaker: "阿宁", cast })
    );
    expect(eyeline(close).text).toBe(
      "阿宁在画右，面朝画左外的陈警官，看着陈警官，不看镜头"
    );
    expect(close.position).toBe("阿宁斜前方");
  });

  it("三人同框：每人各有位置，都看着说话的人", () => {
    const [s] = play(
      shot([["掌门", "center"], ["师兄", "left"], ["师妹"]], {
        speaker: "师兄",
      })
    );
    expect(eyeline(s).text).toBe(
      "掌门在画中看着师兄；师兄在画左看着掌门；师妹在画右看着师兄，不看镜头"
    );
    expect(s.position).toBe("正面，平视");
  });

  it("独白看着东西，没有依据时不编视线", () => {
    const [look, blank] = play(
      shot([["沈月", "center", "桌上的旧照片"]], { speaker: "沈月" }),
      shot([["沈月"]], { speaker: "沈月" })
    );
    expect(eyeline(look).text).toBe("沈月在画中，看着桌上的旧照片，不看镜头");
    expect(eyeline(blank).text).toBe("");
    expect(blank.stateBefore!.characters[0].gaze).toBe("待核对");
  });

  it("走动换边写在镜末，下一镜从新位置开始", () => {
    const cast = ["老赵", "小孙"];
    const [walk, next] = play(
      shot(
        [
          ["老赵", "left", "小孙", "right"],
          ["小孙", "center", "老赵"],
        ],
        {
          cast,
        }
      ),
      shot([["老赵"], ["小孙"]], { speaker: "老赵", cast })
    );
    expect(walk.stateAfter!.characters[0].screenSide).toBe("right");
    expect(next.stateBefore!.characters[0].screenSide).toBe("right");
  });

  it("避开目光不写成对视，直播才看镜头", () => {
    const [away, live] = play(
      shot(
        [
          ["儿子", "right", "低头避开母亲"],
          ["母亲", "left", "儿子"],
        ],
        {
          speaker: "母亲",
        }
      ),
      shot([["主播", "center", "镜头"]], {
        speaker: "主播",
        action: "主播看着镜头介绍商品",
      })
    );
    expect(eyeline(away).facing).toBe(false);
    expect(eyeline(away).text).toContain("儿子在画右，低头避开母亲");
    expect(eyeline(live).text).toBe("");
    expect(live.position).toBe("正面，平视");
  });

  it("作者定好的过肩机位、左右和锁定镜头不改", () => {
    const scene = newStaging();
    const own = shot(
      [
        ["甲", "right", "乙"],
        ["乙", "left", "甲"],
      ],
      {
        speaker: "甲",
        position: "乙过肩，正面拍甲",
      }
    );
    expect(stageShot(own, scene).position).toBe("乙过肩，正面拍甲");
    const locked = shot([["甲"], ["乙"]], { speaker: "乙" });
    expect(stageShot(locked, scene, true)).toBe(locked);
  });
});

it("模型把画面侧写成中文时认得，含糊的写法不猜", async () => {
  const { normalizeScreenSide } =
    await import("@/lib/timed-storyboard-direction");
  const { ScreenSideSchema } = await import("@/services/agents/schemas");
  expect(
    ["画左", "画面右侧前景", "画中", "画外", "left"].map(normalizeScreenSide)
  ).toEqual(["left", "right", "center", "out", "left"]);
  expect(normalizeScreenSide("从画左走到画右")).toBe("从画左走到画右");
  expect(ScreenSideSchema.parse({ 掌门: "画左", 师兄: "right" })).toEqual({
    掌门: "left",
    师兄: "right",
  });
});

it("这一镜里转了视线时写先后，起画图只写开头", () => {
  const s = shot([
    ["师兄", "right", "低头看着地面"],
    ["师妹", "left", "看着师兄"],
  ]);
  s.cues = {
    acting: [
      { name: "师兄", eye_direction: "看向师妹" },
      { name: "师妹", eye_direction: "看着师兄" },
    ],
  } as unknown as VideoBoardShot["cues"];
  const { text, start } = eyeline(s);
  expect(text).toContain("师兄在画右，先低头看着地面，再看向师妹");
  expect(text).not.toContain("看着师兄，再");
  expect(start).not.toContain("再看向");
});
