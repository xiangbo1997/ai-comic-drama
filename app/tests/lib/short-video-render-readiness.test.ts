import { describe, expect, it } from "vitest";
import {
  resolvePlanningModel,
  renderPlanBlockers,
  type PlanningModel,
} from "@/lib/short-video/render-readiness";
const models: PlanningModel[] = [
  {
    id: "image",
    selectedModel: "draw",
    isDefault: true,
    provider: { category: "IMAGE" },
  },
  { id: "other", selectedModel: "other-draw", provider: { category: "IMAGE" } },
  {
    id: "tts",
    selectedModel: "voice",
    isDefault: true,
    provider: { category: "TTS" },
  },
];
const ready = {
  models,
  scriptId: "script",
  scriptDirty: false,
  renderMode: "motion" as const,
  image: "image",
  video: "",
  tts: "",
  ttsEnabled: false,
  budget: 100,
  busy: false,
};
describe("短视频计划前置条件", () => {
  it("只带入账号同类有效默认，不自动选择第一项", () => {
    expect(resolvePlanningModel(models, "IMAGE", undefined)).toBe("image");
    expect(resolvePlanningModel(models, "VIDEO", undefined)).toBe("");
    expect(
      resolvePlanningModel(
        models.map((m) => ({ ...m, isDefault: false })),
        "IMAGE",
        undefined
      )
    ).toBe("");
    expect(
      resolvePlanningModel(
        [{ ...models[0], selectedModel: "  " }],
        "IMAGE",
        undefined
      )
    ).toBe("");
  });
  it("默认值更新不覆盖手选或显式清空", () => {
    expect(resolvePlanningModel(models, "IMAGE", "other")).toBe("other");
    expect(resolvePlanningModel(models, "IMAGE", "")).toBe("");
  });
  it("无保存脚本和未保存修改给出明确处理动作", () => {
    expect(renderPlanBlockers({ ...ready, scriptId: "" })).toContainEqual(
      expect.objectContaining({
        key: "script",
        message: expect.stringContaining("保存为新版本"),
      })
    );
    expect(renderPlanBlockers({ ...ready, scriptDirty: true })).toContainEqual(
      expect.objectContaining({
        key: "script",
        message: expect.stringContaining("未保存"),
      })
    );
  });
  it("motion无需VIDEO，关闭配音无需TTS", () => {
    expect(renderPlanBlockers(ready)).toEqual([]);
  });
  it("模型缺失、失效、跨类别或未指定模型都不能继续", () => {
    for (const image of ["", "deleted", "tts"])
      expect(renderPlanBlockers({ ...ready, image })).toContainEqual(
        expect.objectContaining({ key: "image" })
      );
    expect(
      renderPlanBlockers({
        ...ready,
        models: [{ ...models[0], selectedModel: null }],
      })
    ).toContainEqual(expect.objectContaining({ key: "image" }));
    expect(
      renderPlanBlockers({ ...ready, renderMode: "video" })
    ).toContainEqual(expect.objectContaining({ key: "video" }));
    expect(renderPlanBlockers({ ...ready, ttsEnabled: true })).toContainEqual(
      expect.objectContaining({ key: "tts" })
    );
  });
  it("预算必须是0到100000整数，忙碌时不可重复请求", () => {
    for (const budget of [NaN, Infinity, -1, 0.5, 100001])
      expect(renderPlanBlockers({ ...ready, budget })).toContainEqual(
        expect.objectContaining({ key: "budget" })
      );
    for (const budget of [0, 100000])
      expect(renderPlanBlockers({ ...ready, budget })).toEqual([]);
    expect(renderPlanBlockers({ ...ready, busy: true })).toContainEqual(
      expect.objectContaining({ key: "busy" })
    );
  });
});
