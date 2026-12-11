import { beforeEach, describe, expect, it, vi } from "vitest";
import { StoryboardTableAgent } from "@/services/agents/storyboard-table-agent";
import { chatCompletion } from "@/services/ai";
import { hookScript } from "../../fixtures/drama-hooks";
import type { WorkflowContext } from "@/services/agents/types";
import { inspectStoryboardCoverage } from "@/lib/storyboard-coverage";
vi.mock("@/services/ai", () => ({ chatCompletion: vi.fn() }));
const cells = () =>
  Array.from({ length: 9 }, (_, i) => ({
    index: i + 1,
    sourceSceneIndex: Math.min(i + 1, 4),
    sceneTitle: "原稿镜头",
    dialogue: null,
    shot: "全景·静止",
    closeup: "原有画面",
    transition: "切",
  }));
const context = { config: {} } as WorkflowContext;
beforeEach(() => vi.clearAllMocks());
describe("生成概览的实际调用链校验来源", () => {
  it("错误来源交回修复，最终产物绑定真实来源", async () => {
    const bad = cells();
    bad[0].sourceSceneIndex = 999;
    vi.mocked(chatCompletion)
      .mockResolvedValueOnce(JSON.stringify({ cells: bad }))
      .mockResolvedValueOnce(JSON.stringify({ cells: cells() }));
    const result = await new StoryboardTableAgent().run(hookScript(), context);
    expect(result.success).toBe(true);
    expect(result.attempts).toBe(2);
    expect(inspectStoryboardCoverage(hookScript(), result.data).status).toBe(
      "current"
    );
    expect(
      vi.mocked(chatCompletion).mock.calls[1][0].at(-1)?.content
    ).toContain("无法定位");
  });
  it("重复格号不能在三轮重试后伪装成功", async () => {
    vi.mocked(chatCompletion).mockResolvedValue(
      JSON.stringify({ cells: cells().map((c) => ({ ...c, index: 1 })) })
    );
    expect(
      (await new StoryboardTableAgent().run(hookScript(), context)).success
    ).toBe(false);
    expect(chatCompletion).toHaveBeenCalledTimes(3);
  });
});
