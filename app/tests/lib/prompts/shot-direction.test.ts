import { describe, expect, it } from "vitest";
import { SCRIPT_PARSE_SYSTEM } from "@/lib/prompts/script-parse";
import { SCRIPT_PARSER_SYSTEM } from "@/lib/prompts/agent-prompts/script-parser";
import { DRAMA_SCRIPT_SYSTEM } from "@/lib/prompts/agent-prompts/drama-script";
import { buildScriptDirection } from "@/lib/short-video/script-direction";
import { buildCreationPrompt } from "@/lib/short-video/creation";

const motionIntent = [
  "首帧",
  "结束状态",
  "持物",
  "接触",
  "一个主动作",
  "前景",
  "光源",
];
describe("可制作镜头指导在各写稿入口保持一致", () => {
  it.each([SCRIPT_PARSE_SYSTEM, SCRIPT_PARSER_SYSTEM, DRAMA_SCRIPT_SYSTEM])(
    "小说与短剧路径都区分单帧和动作过程",
    (prompt) => {
      for (const detail of motionIntent) expect(prompt).toContain(detail);
      expect(prompt).toContain("actionBeat");
      expect(prompt).toContain("description");
    }
  );
  it("杯子示例首帧保持完整，碎裂结果只留在动作字段", () => {
    const example = SCRIPT_PARSE_SYSTEM.slice(
      SCRIPT_PARSE_SYSTEM.indexOf('"id": 18')
    );
    const scene = JSON.parse(
      example
        .slice(0, example.indexOf("\n}") + 2)
        .replace(/^"id": 18/, '{"id": 18')
    );
    expect(scene.description).toContain("完整");
    expect(scene.description).not.toContain("碎片");
    expect(scene.composition).not.toContain("shattered");
    expect(scene.actionBeat).toContain("触地炸裂");
  });
  it("完整视频脚本要求具体动作，图片模式保留执行能力边界", () => {
    const video = buildScriptDirection("video");
    for (const detail of motionIntent) expect(video).toContain(detail);
    expect(video).toContain("imagePrompt");
    expect(video).toContain("videoPrompt");
    expect(video).not.toContain("当前没有视频模型");
    const motion = buildScriptDirection("motion");
    expect(motion).toContain("当前没有视频模型");
    expect(motion).toContain("单张");
  });
  it("外部创作导出也包含单帧、时序与连续性制作要求", () => {
    const prompt = buildCreationPrompt({
      title: "关门",
      brief: "角色关上半掩木门",
      scriptText: "",
    }).text;
    for (const detail of motionIntent) expect(prompt).toContain(detail);
  });
});
