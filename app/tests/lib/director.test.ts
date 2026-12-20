import { describe, expect, it } from "vitest";
import {
  createDirectorRequest,
  createDirectorSession,
  finishDirectorSession,
} from "@/lib/director";

const projectScope = {
  type: "project" as const,
  id: "project-1",
  projectId: "project-1",
};

describe("主导演请求与计划", () => {
  it("将自然语言制作请求归一为生产计划并要求预算确认", () => {
    const request = createDirectorRequest({
      requestId: "request-1",
      scope: projectScope,
      content:
        "从当前正文开始制作这一集视频，预算上限 300 积分，保持人物关系和专业连续性",
    });
    expect(request.mode).toBe("produce");
    expect(request.requestedOutput).toBe("media");
    expect(request.confirmation).toBe("needed");
    expect(request.constraints.budget).toBe(300);
    expect(request.constraints.preserve).toContain("人物关系和专业连续性");
  });

  it("把状态询问和创作讨论留在只读模式", () => {
    expect(
      createDirectorRequest({
        requestId: "request-2",
        scope: projectScope,
        content: "剧本现在生成到哪了？",
      }).mode
    ).toBe("inspect");
    expect(
      createDirectorRequest({
        requestId: "request-3",
        scope: projectScope,
        content: "你觉得这个结尾的反转够不够强？",
      }).mode
    ).toBe("discuss");
  });

  it("区分剧本重写候选与无需预算的配乐操作", () => {
    const rewrite = createDirectorRequest({
      requestId: "request-rewrite",
      scope: projectScope,
      content: "保留人物关系，重新创作整部剧本",
    });
    expect(rewrite.mode).toBe("mutate");
    expect(rewrite.requestedOutput).toBe("candidate");
    expect(rewrite.confirmation).toBe("needed");

    const bgm = createDirectorRequest({
      requestId: "request-bgm",
      scope: projectScope,
      content: "给这一集加背景音乐",
    });
    expect(bgm.mode).toBe("produce");
    expect(bgm.confirmation).toBe("none");
    expect(bgm.ambiguity).toEqual([]);
  });

  it("完成低风险工具调用并保留事件", () => {
    const session = createDirectorSession(
      createDirectorRequest({
        requestId: "request-4",
        scope: projectScope,
        content: "帮我检查当前剧情的冲突和节奏",
      })
    );
    const finished = finishDirectorSession(session, {
      toolCalls: ["read_project", "read_skill"],
    });
    expect(finished.plan.status).toBe("completed");
    expect(finished.plan.toolCalls).toEqual(["read_project", "read_skill"]);
    expect(finished.events.some((event) => event.type === "completed")).toBe(
      true
    );
  });

  it("制作计划完成后停在确认门", () => {
    const session = createDirectorSession(
      createDirectorRequest({
        requestId: "request-5",
        scope: projectScope,
        content: "生成当前集视频，最多 100 积分",
      })
    );
    const finished = finishDirectorSession(session, {
      toolCalls: ["plan_production"],
    });
    expect(finished.plan.status).toBe("awaiting_confirmation");
    expect(
      finished.plan.steps.find((step) => step.id === "confirm")?.status
    ).toBe("pending");
  });
});
