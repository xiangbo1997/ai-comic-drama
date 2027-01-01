import { expect, it } from "vitest";
import {
  boardTableCsv,
  buildTimedEpisode,
  parseBoardTable,
  parseTraditionalScript,
  timedDefaults,
  type TimedEpisode,
} from "@/lib/timed-storyboard";
import {
  applyShotEdits,
  everySceneLocked,
  keepLockedScenes,
} from "@/lib/timed-storyboard-editing";

const source = parseTraditionalScript(
  "第1集\n1-1 米铺\n△陈米香掀开缸盖。\n陈米香：昨天还有半缸。\n赵明：妈，我拿去抵账了。\n1-2 巷口\n△她提着灯往外走。"
).episodes[0];
const build = (dynamic = false): TimedEpisode =>
  buildTimedEpisode(source, { ...timedDefaults, dynamic });
const lock = (board: TimedEpisode, id: string) =>
  applyShotEdits(
    board,
    { [id]: { locked: true, visual: "锁住的画面" } },
    false
  );

it("重做时有锁定镜头的场次整场不动，其余场次用新的，时间重新接上", () => {
  const old = lock(build(), "1-1/S1");
  const next = keepLockedScenes(
    buildTimedEpisode(source, { ...timedDefaults, rhythm: "quick" }),
    old
  );
  expect(next.scenes[0].segments[0].shots[0]).toMatchObject({
    visual: "锁住的画面",
    locked: true,
  });
  expect(next.scenes[1].segments[0].startMs).toBe(
    next.scenes[0].segments.at(-1)!.endMs
  );
  expect(everySceneLocked(old)).toBe(false);
  expect(everySceneLocked(lock(old, "1-2/S1"))).toBe(true);
});

it("锁定的场次在新分镜里没有了就停下，不悄悄丢掉", () => {
  const old = lock(build(), "1-2/S1");
  const next = build();
  expect(() =>
    keepLockedScenes({ ...next, scenes: next.scenes.slice(0, 1) }, old)
  ).toThrow("解锁后才能重做");
});

it("按规则拆的对白镜头写清谁对谁说", () => {
  const shots = build().scenes[0].segments.flatMap(({ shots }) => shots);
  expect(shots[1].visual).toContain("陈米香对赵明说话");
  expect(shots[2].visual).toContain("赵明对陈米香说话");
});

it("冒号前是一整句叙述时不当成人名，带说明的人名照常认", () => {
  const { lines } = parseTraditionalScript(
    "1-1 楼道\n小明醒来，发现猫不见了。他冲下楼，问邻居：“你看到我的猫了吗？”邻居摇头。\n赵明（低着头，不敢看她）：妈。"
  ).episodes[0].scenes[0];
  expect(lines.map(({ kind, speaker }) => [kind, speaker])).toEqual([
    ["action", undefined],
    ["speech", "赵明（低着头，不敢看她）"],
  ]);
});

it("分镜表格下载后能原样传回来", () => {
  const board = lock(build(), "1-1/S1");
  const [back] = parseBoardTable(boardTableCsv([board]));
  const read = (b: TimedEpisode) =>
    b.scenes.flatMap((scene) =>
      scene.segments.flatMap(({ shots }) =>
        shots.map((s) => [s.startMs, s.endMs, s.visual, s.speaker, s.dialogue])
      )
    );
  expect(read(back)).toEqual(read(board));
});
