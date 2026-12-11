import { describe, expect, it } from "vitest";
import { WritingTagTemplateInputZ } from "@/lib/screenplay/contracts";
import {
  RURAL_FAMILY_DRAMA_TEMPLATE,
  resolveWritingTagLabels,
  WRITING_TAG_OPTIONS,
} from "@/lib/screenplay/tags";

describe("剧本体裁标签", () => {
  it("保留旧的选项 ID，具体小类携带完整路径进入生成", () => {
    expect(
      resolveWritingTagLabels([
        "world:reality:家庭伦理",
        "world:reality:家庭伦理:普通家庭生活",
        "payoff:emotion:女性成长",
        "legacy-tag",
      ])
    ).toEqual([
      "现实生活 / 家庭伦理 / 普通家庭生活",
      "关系与情绪 / 女性成长",
      "legacy-tag",
    ]);
  });

  it("乡村家庭伦理预设全部来自标签库，且有完整三模块", () => {
    const { tags } = RURAL_FAMILY_DRAMA_TEMPLATE;
    expect(tags.every((id) => WRITING_TAG_OPTIONS.has(id))).toBe(true);
    expect(new Set(tags.map((id) => id.split(":")[0]))).toEqual(
      new Set(["world", "conflict", "payoff"])
    );
    expect(tags).toContain("conflict:wealth:拆迁补偿分配");
    expect(tags).not.toContain("conflict:wealth:财产争夺");
  });

  it("模板边界拒绝空白与陌生标签，合并重复项和重叠大类", () => {
    const name = "  乡村剧  ";
    const tag = "world:reality:乡村社会:当代村庄";
    expect(
      WritingTagTemplateInputZ.parse({
        name,
        tags: [tag, "world:reality", tag, "world:reality:乡村社会"],
      })
    ).toEqual({ name: name.trim(), tags: [tag] });
    expect(WritingTagTemplateInputZ.safeParse({ name, tags: [] }).success).toBe(
      false
    );
    expect(
      WritingTagTemplateInputZ.safeParse({ name, tags: ["unlisted"] }).success
    ).toBe(false);
  });
});
