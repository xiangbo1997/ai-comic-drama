import { expect, it } from "vitest";
import { directorGuide } from "@/lib/director-guide";
import { type Stage, type ProductionState } from "@/lib/director-production";
// 先拆分镜，再出参考图。
const order: Stage[] = [
  "brief",
  "script",
  "board",
  "look",
  "sample",
  "video",
  "film",
];
function fixture(next?: Stage) {
  let done = true;
  return {
    stages: Object.fromEntries(
      order.map((target) => {
        if (target === next) done = false;
        return [
          target,
          {
            target,
            status: done ? "ready" : "missing",
            reason: "核对本阶段资料",
          },
        ];
      })
    ),
    episodes: [],
    inFlight: [],
    allowedActions: [],
    blockedActions: [],
    affected: [],
    decision: "等待选择",
    storage: true,
  } as unknown as ProductionState;
}
it.each([
  ["brief", "writing"],
  ["script", "writing"],
  ["board", "storyboard"],
  ["look", "assets"],
  ["sample", "review"],
  ["video", "review"],
  ["film", "delivery"],
  [undefined, "delivery"],
] as const)("导演交付引导从实际完成进度找到 %s 的下一步", (stage, action) => {
  const info = directorGuide(fixture(stage));
  expect(info.action).toBe(action);
  expect(info.label).toBeTruthy();
  expect(info.next).toBeTruthy();
});
it("导演交付引导优先处理原任务、过时镜头和审核决定，不能重复授权", () => {
  const state = fixture("video");
  state.inFlight = [{ id: "current", label: "正在拍摄" }];
  expect(directorGuide(state).next).toContain("正在拍摄");
  state.inFlight[0].unknown = true;
  expect(directorGuide(state).next).toContain("原任务");
  state.inFlight = [];
  state.stages.board.status = "stale";
  state.affected = ["第1镜"];
  expect(directorGuide(state).action).toBe("storyboard");
  expect(directorGuide(state).next).toContain("第1镜");
});
