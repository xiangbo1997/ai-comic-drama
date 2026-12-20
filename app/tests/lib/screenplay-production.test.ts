import { expect, it } from "vitest";
import { writingProductionManifest } from "@/lib/screenplay/production-manifest";
import { defaultWritingSettings } from "@/lib/screenplay/contracts";
import {
  buildTimedEpisode,
  parseTraditionalScript,
  assertBoardTiming,
  timedOptionsSchema,
  timedDefaults,
} from "@/lib/timed-storyboard";
import type {
  WritingArtifactSnapshot,
  WritingSnapshot,
} from "@/lib/screenplay/types";

const unit = { key: "episode-2", order: 2, title: "钥匙" };
const script: WritingArtifactSnapshot = {
  id: "script",
  kind: "script",
  unitKey: unit.key,
  version: 3,
  revisionId: "script3",
  contentHash: "body",
  dependenciesHash: "deps",
  locked: false,
  confirmed: true,
  stale: false,
  projectionStatus: "current",
  content: { estimatedSeconds: 27 },
  review: null,
  text: "第2集 钥匙\n2-1 内 日\n场景：老店\n人物：林秀兰\n道具：钥匙\n△林秀兰举起钥匙。\n林秀兰（冷淡）说：谁换了锁？\n林秀兰（OS）：难道是他？\n旁白：门开了。\n2-2 外 夜\n场景：路口\n周明（电话）：妈，我在门外。",
};
const settings = defaultWritingSettings("short_drama");
const context: Pick<
  WritingSnapshot,
  "id" | "version" | "artifacts" | "requirementsBaseline" | "settings"
> = {
  id: "book",
  version: 7,
  settings,
  artifacts: [
    {
      ...script,
      id: "plan",
      kind: "plan",
      revisionId: "p1",
      unitKey: "global",
    },
    {
      ...script,
      id: "beats",
      kind: "beats",
      revisionId: "other",
      unitKey: "episode-1",
    },
    script,
  ],
};
it("生产清单按集引用版本、归并同一人物，保留原文和声音通道", () => {
  const m = writingProductionManifest(script, unit, context);
  expect(m.source).toMatchObject({
    workspaceId: "book",
    dependenciesHash: "deps",
    revisionId: "script3",
    upstream: [{ kind: "plan", revisionId: "p1" }],
  });
  expect(m.assets.characters).toEqual(["林秀兰"]);
  expect(m.assets.props).toEqual(["钥匙"]);
  expect(m.audioPlan.map((x) => x.channel)).toEqual([
    "dialogue",
    "os",
    "vo",
    "phone",
  ]);
  expect(m.audioPlan[0]).toMatchObject({
    speaker: "林秀兰",
    line: 7,
    text: "谁换了锁？",
  });
  expect(m.scenes[0].lines[1].speaker).toBe("林秀兰（冷淡）说");
  expect(m.scenes[0].actionRefs).toEqual([
    { line: 6, text: "林秀兰举起钥匙。" },
  ]);
  expect(m.scenes[1].characters).toEqual([]);
  expect(m.blockers).toEqual([]);
  expect(m.minimumSpeechSeconds).toBeGreaterThan(0);
});
it("过时稿及未解析稿不会继承人工放行，缺少审核时给出下一步", () => {
  for (const update of [
    { stale: true },
    { projectionStatus: "stale" as const },
    { confirmed: false },
    { text: "" },
  ]) {
    const m = writingProductionManifest(
      { ...script, ...update },
      unit,
      context
    );
    expect(m.blockers.length).toBeGreaterThan(0);
    expect(m.review.humanConfirmed).toBe(false);
  }
});
it("时间分镜可采用 Muse 的四档计划上限，历史档位可读", () => {
  for (const clipSec of [5, 6, 8, 10, 15, 30])
    expect(
      timedOptionsSchema.safeParse({ ...timedDefaults, clipSec }).success
    ).toBe(true);
  expect(
    timedOptionsSchema.safeParse({ ...timedDefaults, clipSec: 0 }).success
  ).toBe(false);
});

it("各档时间分镜切段不越界，不漏掉长对白", () => {
  const text =
    "我只是回来取钥匙，谁把门上的锁换了？别以为这把锁能拦得住我。".repeat(3);
  const { episodes } = parseTraditionalScript(
    "第2集 锁\n2-1 门口\n林秀兰：" + text
  );
  for (const clipSec of [5, 6, 8, 10] as const) {
    const board = buildTimedEpisode(episodes[0], { ...timedDefaults, clipSec });
    assertBoardTiming(board);
    const segments = board.scenes[0].segments;
    expect(segments.every((s) => s.endMs - s.startMs <= 1000 * clipSec)).toBe(
      true
    );
    expect(
      segments.flatMap((s) => s.shots.map((shot) => shot.dialogue)).join("")
    ).toBe(text);
  }
});
