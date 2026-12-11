import { describe, expect, it } from "vitest";
import {
  buildStoryboardSourceBasis,
  inspectStoryboardCoverage,
} from "@/lib/storyboard-coverage";
import { dramaScriptToScenes } from "@/lib/drama-to-scenes";
import { hookScript } from "../fixtures/drama-hooks";
import type { StoryboardTableArtifact } from "@/types/drama";

const script = () => hookScript();
const table = (): StoryboardTableArtifact => ({
  sourceBasis: buildStoryboardSourceBasis(script()),
  cells: [
    {
      index: 1,
      sourceSceneIndex: script().scenes[0].index,
      sceneTitle: script().scenes[0].title,
      shot: "特写·静止",
      dialogue: null,
      closeup: "来源镜头的特写",
      transition: "切",
    },
  ],
});

describe("九宫格来源覆盖与版本", () => {
  it("概览未展示的原镜仍保留，不把九格当完整生产计划", () => {
    const result = inspectStoryboardCoverage(script(), table());
    expect(result.status).toBe("current");
    expect(result.representedSceneIndices).toEqual([script().scenes[0].index]);
    expect(result.unrepresentedSceneIndices).toHaveLength(
      script().scenes.length - 1
    );
    expect(dramaScriptToScenes(script(), table())).toHaveLength(
      script().scenes.length
    );
  });
  it("更改台词后旧表变过期，直转不混入旧特写", () => {
    const changed = script();
    changed.scenes[0].dialogue = "这一次是新的台词";
    expect(inspectStoryboardCoverage(changed, table()).status).toBe("stale");
    expect(dramaScriptToScenes(changed, table())[0].description).toBe(
      changed.scenes[0].description
    );
  });
  it("无基准的历史表只能显示来源未核对", () => {
    const legacy = table();
    delete legacy.sourceBasis;
    expect(inspectStoryboardCoverage(script(), legacy).status).toBe("unknown");
  });
  it.each([999, -1, 1.5])(
    "无效来源镜号%s不能被视为覆盖",
    (sourceSceneIndex) => {
      const invalid = table();
      invalid.cells[0].sourceSceneIndex = sourceSceneIndex;
      expect(inspectStoryboardCoverage(script(), invalid).status).toBe(
        "invalid"
      );
    }
  );
  it("同一原镜的多个概览允许存在，但不能随机取一个合入生产", () => {
    const repeated = table();
    repeated.cells.push({ ...repeated.cells[0], index: 2 });
    const result = inspectStoryboardCoverage(script(), repeated);
    expect(result.status).toBe("current");
    expect(result.ambiguousSceneIndices).toEqual([script().scenes[0].index]);
    expect(dramaScriptToScenes(script(), repeated)[0].description).toBe(
      script().scenes[0].description
    );
  });
  it("重复概览格号或原镜号属于结构错误", () => {
    const repeated = table();
    repeated.cells.push({ ...repeated.cells[0] });
    expect(inspectStoryboardCoverage(script(), repeated).status).toBe(
      "invalid"
    );
    const duplicateSource = script();
    duplicateSource.scenes.push({ ...duplicateSource.scenes[0] });
    expect(inspectStoryboardCoverage(duplicateSource, table()).status).toBe(
      "invalid"
    );
  });
  it("引用同镜却移入别镜台词必须报告，不能作为兜底对白", () => {
    const changed = table();
    changed.cells[0].dialogue = "原稿不存在的新对白";
    expect(
      inspectStoryboardCoverage(script(), changed).issues.some(
        (i) => i.code === "DIALOGUE_NOT_IN_SOURCE"
      )
    ).toBe(true);
    const doc = script();
    doc.scenes[0].dialogue = null;
    changed.sourceBasis = buildStoryboardSourceBasis(doc);
    expect(dramaScriptToScenes(doc, changed)[0].dialogue).toBeNull();
  });
  it("JSON键顺序和审核结果不影响创作来源基准，动作变化会影响", () => {
    const a = script();
    const b = script();
    b.scenes[0] = Object.fromEntries(
      Object.entries(b.scenes[0]).reverse()
    ) as (typeof b.scenes)[0];
    expect(buildStoryboardSourceBasis(a)).toBe(buildStoryboardSourceBasis(b));
    b.scenes[0].actionBeat = "另一项动作";
    expect(buildStoryboardSourceBasis(a)).not.toBe(
      buildStoryboardSourceBasis(b)
    );
  });
  it("历史损坏结构不崩溃且不显示通过", () => {
    expect(
      inspectStoryboardCoverage({ scenes: null }, { cells: [null] }).status
    ).toBe("invalid");
    expect(inspectStoryboardCoverage(script(), null).status).toBe("unknown");
    expect(
      inspectStoryboardCoverage(script(), {
        sourceBasis: buildStoryboardSourceBasis(script()),
        cells: [],
      }).status
    ).toBe("invalid");
  });
  it("提前展示后段镜头再回原稿开头会报告顺序改变", () => {
    const reversed = table();
    reversed.cells[0].sourceSceneIndex = script().scenes.at(-1)!.index;
    reversed.cells.push({ ...table().cells[0], index: 2 });
    expect(
      inspectStoryboardCoverage(script(), reversed).issues.some(
        (i) => i.code === "SOURCE_ORDER_CHANGED"
      )
    ).toBe(true);
  });
});
