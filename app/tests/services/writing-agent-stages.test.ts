import { beforeEach, expect, it, vi } from "vitest";
import { defaultWritingSettings } from "@/lib/screenplay/contracts";
import {
  COMEDY_WRITING_AGENT as COMEDY,
  WECHAT_FAMILY_WRITING_AGENT as FAMILY,
  WRITING_AGENT_PROFILES,
} from "@/lib/screenplay/writing-agents";
import { chatCompletion } from "@/services/ai";
import { rewriteClipText } from "@/services/clip-text";
import { DramaScriptAgent } from "@/services/agents/drama-script-agent";
import {
  projectSkills,
  workAgentGuidance,
} from "@/services/screenplay/skill-selection";
import type { VideoBoardCard } from "@/lib/video-board";

const work = vi.hoisted(() => ({ settings: {} as Record<string, unknown> }));
vi.mock("@/lib/prisma", () => ({
  prisma: {
    systemConfig: { findMany: async () => [] },
    writingWorkspace: { findFirst: async () => work },
  },
}));
vi.mock("@/lib/ai-config", async (original) => ({
  ...(await original<typeof import("@/lib/ai-config")>()),
  getUserLLMConfig: async () => ({ model: "gpt-test", protocol: "openai" }),
}));
vi.mock("@/services/ai", () => ({
  chatCompletion: vi.fn(),
  LONG_FORM_LLM_TIMEOUT_MS: 300000,
}));
const chat = vi.mocked(chatCompletion);
const use = (writingAgentId?: string) => {
  work.settings = { ...defaultWritingSettings(), writingAgentId };
};
const from = { workspaceId: "w" };
beforeEach(() => vi.clearAllMocks());

it("家庭伦理审稿和拆分镜带自己的要求，通用编剧不带", async () => {
  const get = async (stage: "review" | "storyboard") =>
    (
      await projectSkills({
        userId: "u",
        ...from,
        ...(stage === "review"
          ? { kind: "script", action: "review" }
          : { storyboard: "motion_comic" }),
      })
    ).agentDirection;
  use(FAMILY);
  expect(await get("review")).toContain("家里人当面");
  expect(await get("storyboard")).toContain("优先拍人物关系");
  use();
  expect(await get("review")).toBe("");
  expect(await get("storyboard")).toBe("");
});

it("同一地点照第一次拍只给需要的类型", async () => {
  for (const { id, ...profile } of WRITING_AGENT_PROFILES) {
    use(id);
    const { agent, agentDirection } = await projectSkills({
      userId: "u",
      ...from,
      storyboard: "motion_comic",
    });
    expect(!!agent?.repeatsPlaces).toBe(agentDirection.includes("firstTake"));
    expect(agentDirection).toBe(profile.storyboard);
  }
});

it("改片段时带上这部剧类型的拍法", async () => {
  use(COMEDY);
  const agent = await workAgentGuidance("u", from);
  expect(agent).toContain("误会喜剧");
  chat.mockResolvedValue("他抱着车门");
  const card = {
    prompt: "他拆下车门",
    references: [],
  } as unknown as VideoBoardCard;
  await rewriteClipText("u", card, "换个说法", agent).catch(() => {});
  expect(chat.mock.calls[0][0][0].content).toContain(agent);
  use();
  expect(await workAgentGuidance("u", from)).toBe("");
});

it("讲完就收的规则放在留钩子规则后面，别的类型不带", async () => {
  chat.mockRejectedValue(new Error("停"));
  const system = async (writingAgentId?: string) => {
    chat.mockClear();
    await new DramaScriptAgent()
      .run({ worldview: "猫教机器人拍戏", writingAgentId }, {
        config: {},
      } as never)
      .catch(() => {});
    return chat.mock.calls[0][0][0].content as string;
  };
  const comedy = await system(COMEDY);
  expect(comedy.lastIndexOf("本集已讲完")).toBeGreaterThan(
    comedy.lastIndexOf("必须留钩")
  );
  expect(await system(FAMILY)).not.toContain("本集已讲完");
});
