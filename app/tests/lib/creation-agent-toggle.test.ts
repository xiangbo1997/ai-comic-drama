import { describe, expect, it } from "vitest";
import {
  CREATION_AGENT_DISABLED_MESSAGE,
  creationAgentEnabled,
} from "@/lib/creation-agent-toggle";

describe("创作 Agent 开关", () => {
  it("未设置时保持开启", () => {
    expect(creationAgentEnabled({})).toBe(true);
  });

  it("只有显式 0 才关闭", () => {
    expect(creationAgentEnabled({ CREATION_AGENT_ENABLED: "0" })).toBe(false);
    expect(creationAgentEnabled({ CREATION_AGENT_ENABLED: "1" })).toBe(true);
    expect(CREATION_AGENT_DISABLED_MESSAGE).toBe("创作 Agent 已关闭");
  });
});
