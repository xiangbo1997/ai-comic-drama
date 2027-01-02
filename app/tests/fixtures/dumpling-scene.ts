import type { TimedEpisode } from "@/lib/timed-storyboard";
import type { VideoBoardReference } from "@/lib/video-board";

type Spec = {
  size: string;
  cam: string;
  pos: string;
  v: string;
  a: string;
  vis: string[];
  props: string[];
  sfx: string;
  focus: string;
  b?: object[];
  e?: object[];
  acting?: object[];
  line?: [string, string, string];
};
const P = ["王秀莲", "周建军", "林春霞", "周建国"];
const cast = P.map((n, i) => ({ id: "c" + i, name: n, aliases: [] }));
const LIGHT = "白天日光从敞开的大门照进来，侧逆光";
const who: Record<string, object> = {
  王秀莲: {
    position: "供案前主位圈椅",
    facing: "面向八仙桌和大门",
    gaze: "看着林春霞",
    pose: "坐直",
  },
  林春霞: {
    position: "八仙桌另一侧桌角旁",
    facing: "面向八仙桌",
    gaze: "看着铁锅",
    pose: "俯身擦桌",
    rightHand: "抹布",
  },
  周建国: {
    position: "林春霞身旁半步",
    facing: "面向八仙桌",
    gaze: "低头避开铁锅",
    pose: "站立，双手垂在腹前",
  },
  周建军: {
    position: "八仙桌一侧长条板凳",
    facing: "面向八仙桌",
    gaze: "看着铁锅",
    pose: "歪坐",
  },
};
const side: Record<string, string> = {
  王秀莲: "center",
  林春霞: "right",
  周建国: "right",
  周建军: "left",
};
const person = (n: string, o = {}) => ({
  name: n,
  characterId: cast.find((c) => c.name === n)!.id,
  screenSide: side[n],
  anchorId: "hall",
  ...who[n],
  ...o,
});
const pot = (state: string, open: boolean) => ({
  name: "双耳黑铁铸铁锅",
  instanceId: "pot",
  holder: null,
  position: "八仙桌中央",
  state,
  isOpen: open,
});
const food = {
  name: "韭菜鸡蛋饺子",
  instanceId: "food",
  holder: null,
  position: "铁锅里",
  state: "满锅，冒热气",
};
const st = (characters: object[], props: object[]) => ({
  locationId: "hall",
  continuityGroupId: "g",
  characters,
  props,
  light: LIGHT,
  background: "周家堂屋，灰水泥地，深棕老木八仙桌，桌边有白瓷碗和竹筷",
});
const act = (
  name: string,
  e: string,
  face: string,
  eye: string,
  body: string
) => ({
  name,
  emotion: e,
  emotion_intensity: 0.6,
  facial_expression: face,
  eye_direction: eye,
  body_language: body,
  speaking_style: "慢条斯理，字字带刺",
  movement_speed: "慢",
  emotional_transition: "保持",
});
/** 五镜饺子戏。取自作者提供的样例，导演字段为手工填写。 */
export function dumplingEpisode(sec = [3, 3, 2, 4, 5.5]): TimedEpisode {
  let t = 0;
  const spec: Spec[] = [
    {
      size: "中景到特写",
      cam: "缓推",
      pos: "微俯拍，对着八仙桌中央锅口",
      v: "浓白雾气升起散开，露出满锅油亮的韭菜鸡蛋饺子",
      a: "王秀莲右手握住锅盖木柄掀开，把锅盖移出画面，热气散开，露出满锅韭菜鸡蛋饺子",
      vis: ["王秀莲"],
      props: ["双耳黑铁铸铁锅", "韭菜鸡蛋饺子"],
      b: [pot("盖着木锅盖", false)],
      e: [pot("锅盖已掀开", true), food],
      sfx: "掀锅盖的木沿摩擦声，饺子热气嘶声",
      focus: "锅口",
    },
    {
      size: "中近景",
      cam: "固定",
      pos: "平视，八仙桌侧面拍林春霞",
      v: "前景虚化的半碗热气",
      a: "林春霞擦桌角的右手猛地停住，抹布按在桌面上，往后退半步",
      vis: ["林春霞"],
      props: ["抹布"],
      acting: [
        act("林春霞", "惊慌", "瞳孔收紧，嘴唇紧抿", "盯着铁锅", "呼吸一滞"),
      ],
      sfx: "抹布骤停在桌面的轻响",
      focus: "林春霞的脸",
    },
    {
      size: "近景",
      cam: "固定",
      pos: "平视，桌侧微斜拍周建国",
      v: "日光斜照在脸上",
      a: "周建国双手在腹前来回搓",
      vis: ["周建国"],
      props: [],
      acting: [act("周建国", "局促", "眉心微皱", "避开铁锅", "双手互搓")],
      sfx: "手掌摩擦的轻响",
      focus: "周建国的脸和手",
    },
    {
      size: "中近景",
      cam: "缓推",
      pos: "微仰拍，桌前仰视主位圈椅",
      v: "铁锅热气掠过画面下缘",
      a: "王秀莲坐直，扫视桌边的人",
      vis: ["王秀莲"],
      props: [],
      acting: [
        act("王秀莲", "敲打", "嘴角牵起一丝笑", "扫过桌边的人", "颧骨紧绷"),
      ],
      line: ["王秀莲", "今儿这饺子，是我亲手包的。", "onscreen"],
      sfx: "铁锅热气声",
      focus: "王秀莲的脸",
    },
    {
      size: "近景",
      cam: "固定",
      pos: "平视，林春霞正面反应",
      v: "后景白石灰墙虚化",
      a: "林春霞咽了一下，肩颈绷直",
      vis: ["林春霞"],
      props: [],
      acting: [
        act("林春霞", "警觉", "双唇紧抿", "看着画外的王秀莲", "肩颈绷直"),
      ],
      line: ["王秀莲", "咱们周家有规矩，桌上的饭，谁都不能挑。", "offscreen"],
      sfx: "铁锅热气声",
      focus: "林春霞的脸",
    },
  ];
  const shots = spec.map((s, i) => {
    const ms = sec[i] * 1000,
      startMs = t;
    t += ms;
    const before = st(
        s.vis.map((n: string) => person(n)),
        s.b ?? []
      ),
      after = st(
        s.vis.map((n: string) =>
          person(
            n,
            i === 1 ? { position: "离桌角半步", movementReason: "后退" } : {}
          )
        ),
        s.e ?? []
      );
    const rag = {
      name: "抹布",
      instanceId: "rag",
      holder: "林春霞",
      hand: "right",
      position: "按在桌面",
      state: "半湿",
    };
    if (i === 1) {
      before.props.push(rag);
      after.props.push(rag);
    }
    return {
      id: "1-1/S" + (i + 1),
      startMs,
      endMs: t,
      shotSize: s.size,
      camera: s.cam,
      lighting: LIGHT,
      visual: s.v,
      action: s.a,
      sound: s.sfx,
      continuity: "",
      sourceLine: i + 1,
      castIdentities: cast,
      speaker: s.line?.[0],
      speakerId: s.line && "c0",
      dialogue: s.line?.[1],
      dialogueLines: s.line && [
        {
          id: "l" + i,
          sourceLine: i + 1,
          originalLabel: s.line[0],
          speakerId: "c0",
          text: s.line[1],
          delivery: s.line[2],
          lipSync: s.line[2] === "onscreen",
          listenerIds: ["c2"],
          startMs: 0,
          endMs: ms,
        },
      ],
      stateBefore: before,
      stateAfter: after,
      direction: {
        intent: "推进",
        focus: s.focus,
        framingReason: "看清",
        cameraPosition: s.pos,
        axisSide: "A",
        performance: s.a,
        cut: "硬切",
        role: "detail",
        lens: "50mm",
        composition: s.vis[0] + "入画",
        characters: s.vis.map((name: string) => ({
          name,
          framing: i === 0 ? "仅入画右手" : "主体",
        })),
        props: s.props,
        ...(s.acting && { acting: s.acting }),
        audio: {
          delivery: s.line?.[2] ?? "silent",
          ambient: "堂屋里安静",
          sfx: s.sfx,
          music: "无",
        },
        performanceMs: 1500,
        pauseMs: 0,
        speechRate: 3.5,
        audioMode: "native",
      },
    };
  });
  const scene = {
    id: "1-1",
    location: "周家堂屋",
    characters: P,
    props: ["双耳黑铁铸铁锅", "韭菜鸡蛋饺子"],
    anchor: "堂屋正中一张深棕老木八仙桌，锅在桌中央，桌边有白瓷碗和竹筷",
    opening:
      "王秀莲坐主位，周建军歪坐在板凳上，林春霞站在桌角擦桌，周建国站在林春霞身旁",
    axis: "",
    segments: [{ id: "g1", startMs: 0, endMs: t, shots }],
  };
  return { episodeId: "1", title: "第1集", scenes: [scene] } as never;
}

export const dumplingReferences = (): VideoBoardReference[] =>
  (
    [
      ["王秀莲", "character", "c0", "@王秀莲-常态"],
      ["周建军", "character", "c1", "@周建军-常态"],
      ["林春霞", "character", "c2", "@林春霞-常态"],
      ["周建国", "character", "c3", "@周建国-常态装"],
      ["周家堂屋", "location", "hall", "@周家堂屋-基础场景"],
      ["双耳黑铁铸铁锅", "prop", "p1", "@双耳黑铁铸铁锅"],
      ["韭菜鸡蛋饺子", "prop", "p2", "@韭菜鸡蛋饺子"],
    ] as const
  ).map(([name, kind, assetId, alias], i) => ({
    id: "r" + i,
    type: "image" as const,
    name,
    kind,
    assetId,
    alias,
    mediaId: "m" + i,
    contentHash: "h" + i,
    variantId: "v" + i,
    revisionId: "v" + i,
    purpose: "主参考",
  }));
