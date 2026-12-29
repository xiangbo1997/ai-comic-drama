import { it, expect } from "vitest";
import { stableHash } from "@/lib/stable-hash";
import { screenplayScenes, mergeOtherScenes } from "@/lib/screenplay/scenes";
import {
  touchesProtectedScene,
  composeScene,
  resolveScene,
  selectedEdits,
} from "@/services/screenplay/scene-range";
import type { WritingSnapshot } from "@/lib/screenplay/types";
const text =
  "《雾》\r\n场1-1 日内·厅\r\n△点灯。\r\n场1-3 夜外·桥\r\n△停。\r\n林：等等。\r\n场1-4 日内·店\r\n△关门。";
const draft = {
  id: "w",
  units: [
    { key: "episode-1", order: 1 },
    { key: "episode-2", order: 2 },
  ],
  artifacts: [{ kind: "script", revisionId: "v", text, unitKey: "episode-1" }],
} as WritingSnapshot;
const selection = resolveScene(draft, { scene: 3 })!;
it("场次改稿只替换第三场正文，标题、相邻场和 CRLF 不动", () => {
  expect(text.slice(selection.start, selection.end)).toBe(
    "△停。\r\n林：等等。"
  );
  const edit = composeScene(text, selection, {
    text: "△回头。\n林：慢！",
    impacts: [],
  });
  expect(selectedEdits(text, edit, [0])).toBe(text.replace("△停。", "△回头。"));
  expect(selectedEdits(text, edit, [0, 1])).toBe(
    text.replace("△停。", "△回头。").replace("等等。", "慢！")
  );
});
it("跨场、整集、伪造摘要或版本一律拒绝，选中几行按原文定位", () => {
  for (const raw of [text, screenplayScenes(text)[2].text, "场2-1 新场\n△起。"])
    expect(() => composeScene(text, selection, { text: raw })).toThrow();
  for (const patch of [
    { revisionId: "bad" },
    { digest: "bad" },
    { workspaceId: "other" },
    { start: 0 },
  ])
    expect(() =>
      resolveScene(draft, { selection: { ...selection, ...patch } })
    ).toThrow();
  const lines = {
    ...selection,
    start: text.indexOf("林"),
    digest: stableHash("林：等等。"),
  };
  expect(resolveScene(draft, { selection: lines })).toEqual(lines);
  expect(
    selectedEdits(text, composeScene(text, lines, { text: "林：走！" }), [0])
  ).toBe(text.replace("等等。", "走！"));
});

it("另场未保存时合并互不相交的改动，修改相同场时保留本地草稿等待处理", () => {
  const local = text.replace("点灯", "关灯");
  const revised = text.replace("等等", "走吧");
  expect(mergeOtherScenes(text, local, revised)).toBe(
    revised.replace("点灯", "关灯")
  );
  expect(
    mergeOtherScenes(text, local, text.replace("点灯", "吹灯"))
  ).toBeUndefined();
});

it("同一场号出现在多集时须指定集或固定选区", () => {
  const multi = {
    ...draft,
    artifacts: [
      ...draft.artifacts,
      {
        ...draft.artifacts[0],
        unitKey: "episode-2",
        revisionId: "second",
        text: text.replaceAll("场1-", "场2-"),
      },
    ],
  };
  expect(resolveScene(multi, { scene: 3 })).toBeUndefined();
  expect(resolveScene(multi, { scene: 3, episode: 2 })?.revisionId).toBe(
    "second"
  );
  expect(resolveScene(multi, { selection })).toEqual(selection);
});

it("保护点名场次及其审核意见，其他场自动修订不受阻", () => {
  const a = { ...draft.artifacts[0], protectedScenes: [3] };
  expect(touchesProtectedScene(a, text.replace("点灯", "吹灯"))).toBe(false);
  expect(touchesProtectedScene(a, text.replace("等等", "等等我"))).toBe(true);
  expect(
    touchesProtectedScene(
      { ...a, review: { issues: [{ location: "第3场" }] } as typeof a.review },
      text
    )
  ).toBe(true);
});
