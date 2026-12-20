import { describe, expect, it } from "vitest";
import {
  dramaAgentWritingOperation,
  dramaAgentWritingSettings,
} from "@/lib/screenplay/drama-agent-platform";

describe("drama agent platform adapter", () => {
  it("uses the project writing operation and preserves the creative brief", () => {
    expect(dramaAgentWritingOperation("project-1")).toBe(
      "project-writing-project-1"
    );
    const settings = dramaAgentWritingSettings(
      {
        worldview: "婆婆为保住老宅，拿出房产证阻止儿媳卖房。",
        style: "anime",
        aspectRatio: "9:16",
        filmTitle: "老宅风波",
        genre: "家庭伦理",
        durationSec: 67,
      },
      10,
      { configId: "llm-config", modelId: "model-a" }
    );

    expect(settings.requirements).toContain("房产证");
    expect(settings.storyBrief?.storyType).toBe("家庭伦理");
    expect(settings.specification).toEqual({
      medium: "short_drama",
      episodeCount: 10,
      targetEpisodeSeconds: 67,
    });
    expect(settings.configId).toBe("llm-config");
    expect(settings.modelId).toBe("model-a");
  });
});
