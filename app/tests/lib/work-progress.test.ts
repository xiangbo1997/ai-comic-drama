import { expect, it } from "vitest";
import { workSteps } from "@/lib/work-progress";

const states = (...args: Parameters<typeof workSteps>) =>
  workSteps(...args)
    .map((s) => s.state)
    .join();

it("按本集产物标出做完、正在做和没开始，缺图时列出名字", () => {
  const steps = workSteps(
    { episode: 1, total: 1, stage: "images", missing: ["老太太", "红布袋"] },
    []
  );
  expect(steps.map((s) => s.type).join()).toBe(
    "script,storyboard,asset,video,export"
  );
  expect(steps.map((s) => s.state).join()).toBe("done,done,now,todo,todo");
  expect(steps[2].note).toBe("还缺 2 张：老太太、红布袋。");
  expect(steps[3].note).toContain("参考图备齐后");
});

it("待定稿时停在剧本，做完时全部完成，旧作品只看已保存的内容", () => {
  const work = { episode: 1, total: 1, stage: "storyboard" as const };
  expect(states(work, [], true)).toBe("now,todo,todo,todo,todo");
  expect(states(work, [])).toBe("done,now,todo,todo,todo");
  expect(states({ ...work, stage: "done" }, [])).toBe(
    "done,done,done,done,done"
  );
  expect(states(undefined, [{ type: "video" }])).toBe(
    "done,done,done,now,todo"
  );
  expect(states(undefined, [])).toBe("now,todo,todo,todo,todo");
});
