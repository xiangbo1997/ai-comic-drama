import { describe, expect, it } from "vitest";
import {
  buildTimedEpisode,
  emptyTimedDocument,
  parseTraditionalScript,
  type TimedDocument,
} from "@/lib/timed-storyboard";
import { compareTimedDocuments } from "@/lib/timed-storyboard-compare";
import {
  interactiveTiming,
  MAX_INTERACTIVE_PATHS,
} from "@/lib/timed-storyboard-paths";

const source =
  "第1集\n1-1 老店\n△她拿起钥匙。\n秀兰：来。\n第2集\n2-1 门口\n△她推门离开。";
const document = (): TimedDocument => ({
  ...emptyTimedDocument,
  source,
  boards: parseTraditionalScript(source).episodes.map((episode) =>
    buildTimedEpisode(episode, emptyTimedDocument.options)
  ),
});

describe("分镜版本对比", () => {
  it("内容相同时没有变化", () => {
    expect(compareTimedDocuments(document(), document())).toMatchObject({
      sourceChanged: false,
      episodes: [],
    });
  });

  it("列出改动、增删的镜头和集，后移的起点不算改动", () => {
    const before = document();
    const after = document();
    const shots = after.boards[0].scenes[0].segments.flatMap(
      (segment) => segment.shots
    );
    const [first] = shots;
    first.visual = "特写钥匙";
    first.endMs += 1000;
    first.locked = true;
    for (const shot of shots.slice(1)) {
      shot.startMs += 1000;
      shot.endMs += 1000;
    }
    after.boards[0].durationMs += 1000;
    after.boards.pop();
    const result = compareTimedDocuments(before, after);
    expect(result.episodes.map(({ kind }) => kind)).toEqual([
      "changed",
      "removed",
    ]);
    expect(result.episodes[0].shots).toHaveLength(1);
    expect(result.episodes[0].shots[0].fields.map((f) => f.label)).toEqual([
      "画面",
      "时长",
      "锁定",
    ]);
    expect(result.afterMs - result.beforeMs).toBe(
      1000 - before.boards[1].durationMs
    );

    const renamed = document();
    renamed.boards[0].scenes[0].segments[0].shots[0].id = "new-id";
    expect(
      compareTimedDocuments(before, renamed)
        .episodes[0].shots.map(({ kind }) => kind)
        .sort()
    ).toEqual(["added", "removed"]);
  });
});

const graph = (
  nodes: Record<string, string[]>,
  start = Object.keys(nodes)[0]
) =>
  JSON.stringify({
    start,
    nodes: Object.entries(nodes).map(([id, targets]) => ({
      id,
      script: "1-1 老店\n△她转身。",
      choices: targets.map((target) => ({ text: `去${target}`, target })),
    })),
  });

describe("互动剧路径时长", () => {
  it("按路径相加，缺分镜的路径标为待定", () => {
    const result = interactiveTiming(
      graph({ a: ["b", "c"], b: ["d"], c: ["d", "e"], d: [], e: [], x: [] }),
      new Map([
        ["a", 10_000],
        ["b", 5_000],
        ["c", 20_000],
        ["d", 1_000],
      ])
    );
    expect(result.shortest).toMatchObject({
      nodes: ["a", "b", "d"],
      durationMs: 16_000,
    });
    expect(result.longest).toMatchObject({ durationMs: 31_000 });
    expect(result.endings).toEqual([
      { nodeId: "d", paths: 2, minMs: 16_000, maxMs: 31_000, pending: false },
      { nodeId: "e", paths: 1, minMs: null, maxMs: null, pending: true },
    ]);
    expect(result.paths.at(-1)?.pending).toEqual(["e"]);
    expect(result.unreachable).toEqual(["x"]);
  });

  it("循环和断链单独列出，不影响其他路径", () => {
    const result = interactiveTiming(
      graph({ a: ["b", "z"], b: ["a", "c"], c: [] }),
      new Map([
        ["a", 1000],
        ["b", 1000],
        ["c", 1000],
      ])
    );
    expect(result.loops).toEqual(["b→a"]);
    expect(result.missingTargets).toEqual(["a→z"]);
    expect(result.paths).toHaveLength(1);
    expect(result.longest?.durationMs).toBe(3000);
  });

  it("分支过多时停在上限并注明，不误报走不到的节点", () => {
    const nodes: Record<string, string[]> = {};
    for (let i = 0; i < 12; i++) {
      nodes[`n${i}`] = [`l${i}`, `r${i}`];
      nodes[`l${i}`] = nodes[`r${i}`] = [`n${i + 1}`];
    }
    nodes.n12 = [];
    const result = interactiveTiming(graph(nodes), new Map());
    expect(result.paths).toHaveLength(MAX_INTERACTIVE_PATHS);
    expect(result.truncated).toBe(true);
    expect(result.unreachable).toEqual([]);
  });
});
