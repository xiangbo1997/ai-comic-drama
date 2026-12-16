import { describe, expect, it } from "vitest";
import { resolveCreationIntent } from "@/lib/creation-conversation";

describe("创作对话指令", () => {
  it("承接上一轮分镜动作，并在缺少集号时等待回答", () => {
    const first = resolveCreationIntent("第9集分镜");
    expect(first).toMatchObject({ command: "storyboard", episode: 9 });
    expect(resolveCreationIntent("10集", first)).toMatchObject({
      command: "storyboard",
      episode: 10,
    });
    expect(
      resolveCreationIntent("第5集", undefined, { command: "export" })
    ).toMatchObject({ command: "export", episode: 5 });
  });

  it("仅将当前待确认的预算用于该集，并保留用户更低的明确上限", () => {
    const pending = { command: "video", episode: 5, budget: 68 } as const;
    expect(resolveCreationIntent("确认", undefined, pending)).toEqual(pending);
    expect(resolveCreationIntent("预算 35 积分", undefined, pending)).toEqual({
      ...pending,
      budget: 35,
    });
    expect(
      resolveCreationIntent("确认", undefined, { command: "video" })
    ).toBeUndefined();
    expect(resolveCreationIntent("先别生成第5集视频")).toBeUndefined();
    expect(resolveCreationIntent("生成第5集、第6集视频")).toBeUndefined();
  });
});
