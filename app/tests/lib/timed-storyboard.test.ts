import { describe, expect, it } from "vitest";
import {
  assertBoardTiming,
  buildTimedEpisode,
  exportTimedAssets,
  parseBoardTable,
  parseInteractiveScript,
  parseTraditionalScript,
  planFromStoryboard,
  searchTimedStoryboard,
  timedDefaults,
} from "@/lib/timed-storyboard";
import { writingTechnique } from "@/lib/screenplay/techniques";

const script = `第一集
1-1 内 夜 店里
人物：林秀兰、吴婶
道具：文件、钥匙。
△林秀兰接过文件。她把钥匙放到桌上。
吴婶（电话）：店里的人都走了，我在等您回来。你记得把钥匙取下来。
1-2
场景：店外
△风吹动招牌。
第二集
2-1
场景：总店后厨
△她放下行李箱。`;

describe("多集时间分镜", () => {
  it("保留创作 Agent 场号和行号，集首资料与集尾标识不参与表演", () => {
    const source = [
      "第2集 回家",
      "预计时长：80—90秒",
      "出场人物：甲、乙",
      "主要道具：钥匙",
      "场2-1　日内·厨房",
      "△甲拿起钥匙。",
      "场2-2　次日早晨·门厅",
      "乙（电话）：听得见吗？",
      "【画面骤黑】",
      "第二集完",
    ].join("\n");
    const { episodes, issues } = parseTraditionalScript(source);
    expect(episodes[0].scenes.map((s) => s.id)).toEqual(["2-1", "2-2"]);
    expect(
      episodes[0].scenes.flatMap((s) => s.lines.map((l) => l.line))
    ).toEqual([6, 8, 9]);
    expect(issues).toEqual([]);
  });

  it("集标题前的剧名不单独成集，场内出场人物不当成对白", () => {
    const { episodes, issues } = parseTraditionalScript(
      "《雨夜退婚》\n类型：都市\n\n第1集\n1-1 宴会厅\n出场人物：林知夏、陆承\n△她放下信封。"
    );
    expect(episodes.map((item) => item.title)).toEqual(["第1集"]);
    expect(episodes[0].scenes[0].characters).toEqual(["林知夏", "陆承"]);
    expect(episodes[0].scenes[0].lines.map((item) => item.line)).toEqual([7]);
    expect(issues.join("")).toContain("没有排入分镜");
    // 正文写在集标题前时仍要保留。
    expect(
      parseTraditionalScript(
        "△她推开门。\n第2集\n2-1 家中\n△她坐下。"
      ).episodes.map((item) => item.id)
    ).toEqual(["1", "2"]);
  });

  it("制作注及分镜提示词留在原稿，按原行号生成可拍正文", () => {
    const source = [
      "第1集 开门",
      "1-1 老店",
      "△她打开门。",
      "制作注（不口播）：核对实景及道具。",
      "林秀兰：门开了。",
      "【AI真人视频生成分镜提示词】",
      "1-2 店外",
      "镜头一：从门内跟拍。",
      "△提示词中的动作也不重复排入正片。",
      "第2集 回家",
      "2-1 家中",
      "林秀兰：这句话是对白。",
      "【分镜提示词】",
      "镜头一｜横移。",
    ].join("\r\n");
    const parsed = parseTraditionalScript(source);
    expect(parsed.issues).toEqual([]);
    expect(parsed.episodes.map((episode) => episode.scenes.length)).toEqual([
      1, 1,
    ]);
    expect(
      parsed.episodes.flatMap((episode) =>
        buildTimedEpisode(episode, timedDefaults).scenes.flatMap((scene) =>
          scene.segments.flatMap((segment) =>
            segment.shots.map((shot) => shot.sourceLine)
          )
        )
      )
    ).toEqual([3, 5, 12]);
  });

  it("在 60–80 秒内重排有停顿余量的原稿，保留对白和动作", () => {
    const source = parseTraditionalScript(
      `第1集\n1-1 老店\n${"△她拿起钥匙。\n".repeat(22)}林秀兰：等门开了再把钥匙交给我，我们一起进去。`
    ).episodes[0];
    const preferred = buildTimedEpisode(source, {
      ...timedDefaults,
      minSec: 1,
      maxSec: 600,
    });
    const fitted = buildTimedEpisode(source, timedDefaults);
    const content = (board: typeof fitted) =>
      board.scenes.flatMap((scene) =>
        scene.segments.flatMap((segment) =>
          segment.shots.map(({ sourceLine, action, dialogue }) => ({
            sourceLine,
            action,
            dialogue,
          }))
        )
      );
    expect(preferred.durationMs).toBeGreaterThan(80000);
    expect(fitted.durationMs).toBe(80000);
    expect(content(fitted)).toEqual(content(preferred));
    expect(fitted.warnings).toEqual([]);
    expect(() => assertBoardTiming(fitted)).not.toThrow();
  });

  it("在留白允许时达到最短时长，内容过长时报告实际偏差", () => {
    const episode = (count: number) =>
      parseTraditionalScript(
        `第1集\n1-1 老店\n${"△她拿起钥匙。\n".repeat(count)}`
      ).episodes[0];
    expect(buildTimedEpisode(episode(18), timedDefaults).durationMs).toBe(
      60000
    );
    const tooLong = buildTimedEpisode(episode(30), timedDefaults);
    expect(tooLong.warnings.join(" ")).toContain(
      `超出目标上限 ${(tooLong.durationMs - 80000) / 1000} 秒`
    );
    expect(
      tooLong.scenes.flatMap((scene) =>
        scene.segments.flatMap((segment) => segment.shots)
      )
    ).toHaveLength(30);
  });

  it("保存集场、动作和原对话，动作可以拆分而反转不会提前", () => {
    const result = parseTraditionalScript(script);
    expect(result.issues).toEqual([]);
    expect(result.episodes.map((episode) => episode.id)).toEqual(["1", "2"]);
    const board = buildTimedEpisode(result.episodes[0], {
      ...timedDefaults,
      minSec: 60,
      maxSec: 80,
    });
    expect(board.scenes).toHaveLength(2);
    const segments = board.scenes.flatMap((scene) => scene.segments);
    expect(
      segments.every((segment) => segment.endMs - segment.startMs <= 15000)
    ).toBe(true);
    expect(segments[0].startMs).toBe(0);
    expect(segments.at(-1)?.endMs).toBe(board.durationMs);
    expect(segments[0].shots[0].sourceLine).toBe(5);
    expect(planFromStoryboard(board)).toContain(
      "吴婶（电话）：店里的人都走了，我在等您回来。你记得把钥匙取下来。"
    );
    expect(
      board.warnings.some((warning) => warning.includes("比目标下限少"))
    ).toBe(true);
  });
  it("可搜索未生成集并按章节聚合资产", () => {
    const input = parseTraditionalScript(script);
    const board = buildTimedEpisode(input.episodes[0], timedDefaults);
    expect(
      searchTimedStoryboard(input.episodes, [board], "行李箱")[0]
    ).toMatchObject({ episodeId: "2", kind: "原文" });
    expect(
      exportTimedAssets([board]).find((asset) => asset.name === "钥匙")?.scenes
    ).toEqual(["1-1"]);
  });
  it("导入分镜表可反向整理，报告镜头重叠", () => {
    const csv = `集,场次,场景,开始,结束,画面,说话人,台词\n1,1-1,店里,0,4,盖上箱子,林秀兰,明天还开。`;
    const result = parseBoardTable(csv);
    expect(planFromStoryboard(result[0])).toContain("△盖上箱子");
    expect(() => parseBoardTable(`${csv}\n1,1-1,店里,3,5,开门,,,`)).toThrow(
      /时间/
    );
  });
  it("互动稿保留选择，报告未知目标和循环", () => {
    const graph = parseInteractiveScript(
      JSON.stringify({
        start: "a",
        nodes: [
          {
            id: "a",
            script,
            choices: [
              { text: "继续", target: "b" },
              { text: "未知", target: "x" },
            ],
          },
          {
            id: "b",
            script: "△她关门。",
            choices: [{ text: "回去", target: "a" }],
          },
        ],
      })
    );
    expect(graph.issues.join(" ")).toMatch(/未知.*循环|循环.*未知/);
    expect(graph.choices.a[0]).toEqual({ text: "继续", target: "b" });
  });
  it("编剧策略按媒介区分，并提供剧中产品证据规则", () => {
    expect(writingTechnique("short_drama", "motion_comic").draft).toContain(
      "轮廓"
    );
    expect(writingTechnique("short_drama", "commerce_story").review).toContain(
      "证据"
    );
    expect(writingTechnique("spoken_ad").id).toBe("commerce_story");
  });
});

describe("分镜设置的生效范围", () => {
  it("加强动作时保留对白估时，并给关闭运镜的镜头使用固定机位参数", () => {
    const episode = parseTraditionalScript(
      "第1集\n1-1 老店\n△她快步跨过门槛。\n秀兰：我拿到了钥匙。"
    ).episodes[0];
    const options = { ...timedDefaults, minSec: 1, maxSec: 600 };
    const baseline = buildTimedEpisode(episode, options);
    const revised = buildTimedEpisode(episode, {
      ...options,
      dynamic: true,
      camera: false,
      lighting: false,
    });
    const shots = (board: typeof baseline) =>
      board.scenes[0].segments.flatMap((segment) => segment.shots);
    const speechLength = (board: typeof baseline) =>
      shots(board)
        .filter((shot) => shot.dialogue)
        .map((shot) => shot.endMs - shot.startMs);
    expect(speechLength(revised)).toEqual(speechLength(baseline));
    expect(revised.durationMs).toBeLessThan(baseline.durationMs);
    expect(shots(revised).every((shot) => shot.camera === "static")).toBe(true);
    expect(
      shots(revised).every((shot) => shot.lighting === "沿用场景基础光")
    ).toBe(true);
  });
});
