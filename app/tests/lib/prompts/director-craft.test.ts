import { describe, expect, it } from "vitest";
import { SCRIPT_PARSE_SYSTEM } from "@/lib/prompts/script-parse";
import { STORYBOARD_SYSTEM } from "@/lib/prompts/agent-prompts/storyboard";
import { DIRECTOR_CRAFT_RULES } from "@/lib/prompts/director-craft";
import {
  storyboardDirectorInput,
  storyboardDirectorPrompt,
} from "@/services/timed-storyboard-director";
import { directorV2Fixture } from "../../fixtures/timed-director-v2";

describe("导演制作契约", () => {
  it("把导演制作原则写成现有分镜字段的约束", () => {
    expect(DIRECTOR_CRAFT_RULES).toContain("故事功能");
    expect(DIRECTOR_CRAFT_RULES).toContain("起点→动作路径→结束状态");
    expect(DIRECTOR_CRAFT_RULES).toContain("反应镜");
    expect(DIRECTOR_CRAFT_RULES).toContain("连续性锚点");
    expect(DIRECTOR_CRAFT_RULES).not.toMatch(/家庭|伦理|视频号/u);
    expect(DIRECTOR_CRAFT_RULES).not.toContain("0.7–2 秒");
  });

  it.each([SCRIPT_PARSE_SYSTEM, STORYBOARD_SYSTEM])(
    "小说拆镜和分镜补全路径都加载导演制作契约",
    (prompt) => {
      expect(prompt).toContain("导演制作契约");
      expect(prompt).toContain("故事功能");
      expect(prompt).toContain("连续性锚点");
    }
  );

  it("时间分镜导演也加载同一契约，并保持现有字段合同", () => {
    const { board, episode, options } = directorV2Fixture();
    const input = storyboardDirectorPrompt(
      storyboardDirectorInput(board, episode, options),
      true
    );
    expect(input).toContain("导演制作契约");
    expect(input).toContain("direction.intent");
    expect(input).toContain("direction.performance");
  });
});
