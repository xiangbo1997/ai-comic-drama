import {
  buildTimedEpisode,
  emptyTimedDocument,
  parseTraditionalScript,
  type TimedOptions,
} from "@/lib/timed-storyboard";
import type { StoryboardReplan } from "@/lib/timed-storyboard-direction";

export const directorV2Source = [
  "第1集",
  "1-1 修理铺",
  "人物：林昭、周砚",
  "△林昭打开协议，纸页上写着“余款三万”。",
  "林昭：你签过字。",
  "△周砚的指尖停在桌沿。",
].join("\n");

export function directorV2Fixture() {
  const options: TimedOptions = {
    ...emptyTimedDocument.options,
    skill: "seedance_15",
    minSec: 15,
    maxSec: 15,
  };
  const episode = parseTraditionalScript(directorV2Source).episodes[0];
  const board = buildTimedEpisode(episode, options);
  const direction = {
    intent: "让观众读到签约金额",
    focus: "纸页中央",
    framingReason: "以纸面独占画面让数额可读",
    cameraPosition: "修理台南沿上方对准纸面",
    axisSide: "A" as const,
    performance: "林昭把纸页摊平，手指停在纸边",
    cut: "由纸页边缘切向桌对面的周砚",
    role: "detail" as const,
    characters: [{ name: "林昭", framing: "左下角仅入画右手" }],
    props: ["协议"],
    performanceMs: 1500,
    pauseMs: 400,
    motion: "小" as const,
  };
  const candidate: StoryboardReplan = {
    scenes: [
      {
        id: "1-1",
        anchor: "修理台在入口右侧，两人隔桌对坐",
        opening: "林昭右手按在协议上，周砚在桌对面",
        axis: "两人视线连线，摄影机在修理台南侧",
        rationale: "前四秒揭示，五秒留对白与反应，最后六秒分成两个落点。",
        cast: [
          {
            name: "林昭",
            look: "方脸短发，深灰外套，银色腕表",
            voice: "青年女声，低亮，平静每秒四字",
          },
          {
            name: "周砚",
            look: "长脸黑发，褐色皮夹克，黑框眼镜",
            voice: "中青年男声，偏低，每秒四字",
          },
        ],
        initial: {
          characters: [
            {
              name: "林昭",
              position: "修理台东侧",
              facing: "向西",
              gaze: "协议",
              pose: "站立按住纸页",
            },
            {
              name: "周砚",
              position: "修理台西侧",
              facing: "向东",
              gaze: "林昭",
              pose: "站立，手垂在桌边",
            },
          ],
          props: [
            {
              name: "协议",
              holder: "林昭",
              position: "修理台东端",
              state: "折合",
            },
          ],
          light: "右上方暖色工作灯",
          background: "窄门、长桌及桌后的工具架",
        },
        segments: [
          {
            hook: "秘密揭露",
            function: "信息",
            blocking: "周砚 → [长桌] ← 林昭",
            shots: [
              {
                units: ["1-1/S1"],
                durationMs: 4000,
                size: "特写",
                camera: "static",
                visual: "林昭右手翻开协议，纸页在画面中间铺平",
                sound: "纸页擦过木台",
                direction,
                changes: {
                  props: [
                    {
                      name: "协议",
                      holder: "林昭",
                      position: "修理台东端",
                      state: "已摊开",
                    },
                  ],
                },
                layers: [
                  {
                    prop: "协议",
                    sourceLine: 4,
                    text: "余款三万",
                    x: 0.3,
                    y: 0.4,
                    width: 0.45,
                    height: 0.15,
                    startMs: 1600,
                    endMs: 3600,
                  },
                ],
              },
              {
                units: ["1-1/S2"],
                durationMs: 5000,
                size: "近景",
                camera: "dolly_in",
                visual: "周砚在画面左侧，听见画外一句后目光从桌面抬起",
                sound: "桌外传来林昭的同期声，底层为室内环境声",
                direction: {
                  ...direction,
                  role: "reaction",
                  intent: "看见周砚在一句话后的迟疑",
                  focus: "周砚的眼睛",
                  framingReason: "近景记录眼睛抬起前的停顿",
                  cameraPosition: "修理台南沿，正对周砚侧脸",
                  performance: "眼神从桌面抬到桌对面，呼吸先止住一拍",
                  cut: "眼神停住后切到手指",
                  props: [],
                  characters: [{ name: "周砚", framing: "左侧三分线" }],
                  performanceMs: 500,
                  pauseMs: 800,
                  speechRate: 4,
                },
                layers: [],
              },
              {
                units: ["1-1/S3"],
                durationMs: 3500,
                size: "特写",
                camera: "static",
                visual: "周砚的指尖停在桌沿，手指仍悬在画面前景",
                sound: "轻微衣料摩擦和室内环境声",
                direction: {
                  ...direction,
                  role: "detail",
                  intent: "让桌沿动作留下疑问",
                  focus: "周砚的指尖",
                  cameraPosition: "修理台南沿靠西，和桌沿齐高",
                  performance: "指尖向桌沿移动，触碰前停住",
                  cut: "回到两人之间的距离",
                  props: [],
                  characters: [{ name: "周砚", framing: "前景只见右手" }],
                },
                layers: [],
              },
              {
                units: [],
                durationMs: 2500,
                size: "中景",
                camera: "static",
                visual: "周砚在左，林昭在右，修理台隔开两人",
                sound: "室内环境声",
                direction: {
                  ...direction,
                  role: "pause",
                  intent: "留出质疑后的空白",
                  focus: "横在两人中间的桌面",
                  cameraPosition: "修理台南沿退后两步",
                  framingReason: "用两人之间未缩短的距离结束场次",
                  performance: "两人在各自位置停住，等待对方先开口",
                  cut: "留在周砚的视线落点",
                  props: [],
                  performanceMs: 0,
                  characters: [
                    { name: "周砚", framing: "画面左侧" },
                    { name: "林昭", framing: "画面右侧" },
                  ],
                },
                layers: [],
              },
            ],
          },
        ],
      },
    ],
  };
  return {
    options,
    episode,
    board,
    candidate,
    document: {
      ...emptyTimedDocument,
      source: directorV2Source,
      boards: [board],
      options,
    },
  };
}
