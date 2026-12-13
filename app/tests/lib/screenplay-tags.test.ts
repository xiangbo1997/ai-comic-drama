import { describe, expect, it } from "vitest";
import { WritingTagTemplateInputZ } from "@/lib/screenplay/contracts";
import {
  RURAL_FAMILY_DRAMA_TEMPLATE,
  classifyWritingTags,
  recommendWritingTags,
  writingTagSelectionError,
  resolveWritingTagLabels,
  WRITING_TAG_OPTIONS,
} from "@/lib/screenplay/tags";
import {
  BUILTIN_WRITING_TAG_TEMPLATES,
  CARE_AND_DIGNITY_TAG_TEMPLATE,
} from "@/lib/screenplay/tag-presets";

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

it("represents the four settings and six emotion branches while preserving the old historical ID", () => {
  expect(WRITING_TAG_OPTIONS.get("world:imagination:过去历史")?.path).toContain(
    "历史与古代"
  );
  expect(WRITING_TAG_OPTIONS.has("world:reality:家庭伦理:家庭照护日常")).toBe(
    true
  );
  expect(WRITING_TAG_OPTIONS.has("payoff:emotion:婚姻家庭:付出被看见")).toBe(
    true
  );
  expect(WRITING_TAG_OPTIONS.has("payoff:suspense:证据反转")).toBe(true);
});

it("validates all presets and preserves all 23 emotion tags in the recommended template", () => {
  expect(
    new Set(BUILTIN_WRITING_TAG_TEMPLATES.map((item) => item.id)).size
  ).toBe(13);
  for (const item of BUILTIN_WRITING_TAG_TEMPLATES) {
    expect(WritingTagTemplateInputZ.safeParse(item).success, item.name).toBe(
      true
    );
  }
  const selection = classifyWritingTags(
    CARE_AND_DIGNITY_TAG_TEMPLATE.tags,
    CARE_AND_DIGNITY_TAG_TEMPLATE.primaryConflictTag
  );
  expect(selection.primaryConflict).toBe("conflict:family:养老照护责任");
  expect(selection.worlds).toEqual(["world:reality"]);
  expect(selection.background).toHaveLength(3);
  expect(selection.auxiliaryConflicts).toHaveLength(3);
  expect(selection.emotions).toHaveLength(23);
  expect(
    writingTagSelectionError(
      [...CARE_AND_DIGNITY_TAG_TEMPLATE.tags, "conflict:family:夫妻矛盾"],
      selection.primaryConflict
    )
  ).toContain("最多选择 3");
  expect(
    writingTagSelectionError(
      [...CARE_AND_DIGNITY_TAG_TEMPLATE.tags, "world:history"],
      selection.primaryConflict
    )
  ).toContain("世界观");
  expect(
    writingTagSelectionError(["world:history"], undefined)
  ).toBeUndefined();
});

it("recommends specific backgrounds and associated conflicts without selecting them", () => {
  const selected = ["world:reality:家庭伦理:家庭照护日常"];
  expect(recommendWritingTags(selected)).toEqual(
    expect.arrayContaining([
      "world:reality:家庭伦理:养老生活",
      "conflict:family:养老照护责任",
      "payoff:comeback",
      "payoff:emotion",
    ])
  );
  expect(selected).toHaveLength(1);
});
