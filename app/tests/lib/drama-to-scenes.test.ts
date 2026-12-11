import { describe, it, expect } from "vitest";
import {
  dramaScriptToScenes,
  scriptToInputText,
  resolveTransitionFromWord,
} from "@/lib/drama-to-scenes";
import type { DramaScriptArtifact, StoryboardTableArtifact } from "@/types";

function makeDoc(
  overrides: Partial<DramaScriptArtifact> = {}
): DramaScriptArtifact {
  return {
    filmTitle: "被删除的人",
    genre: "赛博悬疑",
    durationSec: 90,
    aspectRatio: "9:16",
    style: "cyberpunk",
    protagonist: "系统维护工程师",
    worldview: "AI 治理的城市",
    logline: "被系统抹除的工程师觉醒改写底层代码的能力",
    scenes: [
      {
        index: 1,
        title: "天幕之下",
        description: "雨夜天幕城的霓虹，大全景俯瞰",
        dialogue: null,
        narration: "这座城市由 AI 管理一切",
        emotion: "压抑",
        durationSec: 9,
      },
      {
        index: 2,
        title: "删除程序启动",
        description: "林烬盯着屏幕上自己的档案被逐行抹除",
        dialogue: "林烬：不……这不可能！",
        narration: null,
        emotion: "恐惧",
        durationSec: 11,
      },
    ],
    ...overrides,
  };
}

const storyboard: StoryboardTableArtifact = {
  cells: [
    {
      index: 1,
      sceneTitle: "天幕之下",
      shot: "大全景·高速俯冲",
      dialogue: null,
      closeup: "雨滴撞碎在霓虹灯牌上",
      transition: "淡入",
    },
    {
      index: 2,
      sceneTitle: "删除程序启动",
      shot: "中景→特写·快速推近",
      dialogue: "格内兜底对白",
      closeup: "瞳孔里倒映的红色警告",
      transition: "故障闪白",
    },
  ],
};

describe("dramaScriptToScenes", () => {
  it("九宫格第9格终局不能污染原稿第9镜中段", () => {
    const doc = makeDoc({
      scenes: Array.from({ length: 20 }, (_, i) => ({
        index: i + 1,
        title: `厨房镜${i + 1}`,
        description: "厨房里母亲手持完整蛋糕盒",
        dialogue: null,
        narration: null,
        emotion: "neutral",
        durationSec: 3,
      })),
    });
    const table = {
      cells: [
        {
          ...storyboard.cells[0],
          index: 9,
          sceneTitle: "办公室终局",
          closeup: "银行卡落在办公室桌面",
        },
      ],
    };
    expect(dramaScriptToScenes(doc, table)[8].description).not.toContain(
      "银行卡"
    );
    Object.assign(table.cells[0], { sourceSceneIndex: 20 });
    const bound = dramaScriptToScenes(doc, table);
    expect(bound[8].description).not.toContain("银行卡");
    expect(bound[19].description).toContain("银行卡");
    expect(bound).toHaveLength(20);
  });

  it("无效或重复源镜绑定不合并，旧表仅在镜号与标题同时相符时兼容", () => {
    const doc = makeDoc();
    const base = storyboard.cells[0];
    const ambiguous = {
      cells: [
        { ...base, sourceSceneIndex: 1 },
        { ...base, index: 2, sourceSceneIndex: 1 },
      ],
    };
    expect(dramaScriptToScenes(doc, ambiguous)[0].description).toBe(
      doc.scenes[0].description
    );
    for (const sourceSceneIndex of [999, 0, -1, 1.5, null]) {
      const invalid = {
        cells: [{ ...base, sourceSceneIndex }],
      } as unknown as StoryboardTableArtifact;
      expect(dramaScriptToScenes(doc, invalid)[0].description).toBe(
        doc.scenes[0].description
      );
    }
    const mismatched = { cells: [{ ...base, sceneTitle: "另一个地点的终局" }] };
    expect(dramaScriptToScenes(doc, mismatched)[0].description).toBe(
      doc.scenes[0].description
    );
  });

  it("剧情标题不能直接充当地点，缺独立地点时交给地点标注", () => {
    const scenes = dramaScriptToScenes(makeDoc(), null);
    expect(scenes.map((scene) => scene.locationKey)).toEqual([null, null]);
  });
  it("同一物理地点跨不同剧情标题使用显式locationKey", () => {
    const doc = makeDoc();
    Object.assign(doc.scenes[0], { locationKey: "刑台" });
    Object.assign(doc.scenes[1], { locationKey: "刑台" });
    expect(
      dramaScriptToScenes(doc, null).map((scene) => scene.locationKey)
    ).toEqual(["刑台", "刑台"]);
  });
  it("无九宫格：逐场景映射基础字段", () => {
    const scenes = dramaScriptToScenes(makeDoc(), null);
    expect(scenes).toHaveLength(2);
    expect(scenes[0]).toMatchObject({
      shotType: null,
      description: "雨夜天幕城的霓虹，大全景俯瞰",
      dialogue: null,
      narration: "这座城市由 AI 管理一切",
      emotion: "压抑",
      // 时长改为对白/旁白驱动（断裂 C 修复）：旁白 9 汉字 + "AI" 1 词 ≈ 4s 朗读，
      // LLM 给的 9s 超出「空镜软上限」故不采信，校准为 4s。
      duration: 4,
    });
    expect(scenes[1].dialogue).toBe("林烬：不……这不可能！");
  });

  it("创作直转保留有动作依据的无对白长镜，不被开场/末镜模板覆盖", () => {
    const doc = makeDoc();
    for (const scene of doc.scenes)
      Object.assign(scene, {
        durationSec: 12,
        dialogue: null,
        narration: null,
        actionBeat: "右手缓缓移开蛋糕盒盖，停顿后推到桌沿，盒底保持接触桌面",
      });
    expect(
      dramaScriptToScenes(doc, null).map((scene) => scene.duration)
    ).toEqual([12, 12]);
  });

  it("有九宫格：shot 归一进 shotType、特写并入描述、按 index 对位", () => {
    const scenes = dramaScriptToScenes(makeDoc(), storyboard);
    // 复合值归一（景别静默丢弃修复）：此前原样落库「大全景·高速俯冲」，
    // 下游 SHOT_MAP / FRAMING_MAP / SHOT_TYPE_BASE 精确匹配全 miss 回落默认中景。
    expect(scenes[0].shotType).toBe("远景");
    expect(scenes[0].description).toBe(
      "雨夜天幕城的霓虹，大全景俯瞰\n特写要点：雨滴撞碎在霓虹灯牌上"
    );
    // 镜内景别变化取终点景别（静帧画落点），运镜由「快速推近」拆出
    expect(scenes[1].shotType).toBe("特写");
    expect(scenes[1].cameraMovement).toBe("dolly_in");
  });

  it("脚本对白优先，缺失时用九宫格格内对白兜底", () => {
    // 场景2 脚本有对白 → 保留脚本对白
    const scenes = dramaScriptToScenes(makeDoc(), storyboard);
    expect(scenes[1].dialogue).toBe("林烬：不……这不可能！");

    // 抹掉脚本对白 → 兜底格内对白
    const doc = makeDoc();
    doc.scenes[1].dialogue = null;
    const fallback = dramaScriptToScenes(doc, storyboard);
    expect(fallback[1].dialogue).toBe("格内兜底对白");
  });

  it("角色名出现在场景文本中时写入 characters", () => {
    const scenes = dramaScriptToScenes(makeDoc(), null, ["林烬", "苏离"]);
    expect(scenes[0].characters).toEqual([]);
    expect(scenes[1].characters).toEqual(["林烬"]);
  });

  it("LLM 声明登场角色优先并与文本子串匹配取并集去重", () => {
    const doc = makeDoc();
    // 场景2 文本能匹配到"林烬"；LLM 额外声明"苏离"（文本里以代词出现）+ 重复的"林烬"
    doc.scenes[1].characters = ["苏离", "林烬"];
    const scenes = dramaScriptToScenes(doc, null, ["林烬", "苏离"]);
    expect(scenes[1].characters).toEqual(["苏离", "林烬"]);
  });

  it("LLM 声明角色空白项被清洗，未声明时行为不变", () => {
    const doc = makeDoc();
    doc.scenes[0].characters = ["  ", ""];
    const scenes = dramaScriptToScenes(doc, null, ["林烬"]);
    expect(scenes[0].characters).toEqual([]);
    expect(scenes[1].characters).toEqual(["林烬"]);
  });

  it("时长校准：LLM 异常值被对白/旁白驱动的确定时长取代", () => {
    // 断裂 C 修复：durationSec 异常值不再简单 clamp，而是回落到对白/旁白朗读时长。
    // 全片节奏曲线叠加后（本 doc 只有 2 镜）：
    //   scene[0]：开场镜，压缩系数生效但不得截断旁白（9 汉字 + AI ≈ 4s）→ 仍为 4
    //   scene[1]：既是末镜（留白，≥2.5s 且 ×1.3），对白 7 汉字 ≈ 2.8s → 4
    const doc = makeDoc();
    doc.scenes[0].durationSec = 0;
    doc.scenes[1].durationSec = 999;
    const scenes = dramaScriptToScenes(doc, null);
    expect(scenes[0].duration).toBe(4);
    expect(scenes[1].duration).toBe(4);
  });

  it("九宫格 index 与场景错位时不串格", () => {
    const partial: StoryboardTableArtifact = {
      cells: [storyboard.cells[1]], // 只有 index=2 的格
    };
    const scenes = dramaScriptToScenes(makeDoc(), partial);
    expect(scenes[0].shotType).toBeNull();
    expect(scenes[1].shotType).toBe("特写");
  });

  it("空场景数组安全返回空", () => {
    expect(dramaScriptToScenes(makeDoc({ scenes: [] }), storyboard)).toEqual(
      []
    );
  });

  it("C4：镜头语言字段携带时透传到分镜草稿", () => {
    const doc = makeDoc();
    doc.scenes[0].cameraAngle = "低角度仰拍";
    doc.scenes[0].lighting = "冷调夜景";
    doc.scenes[0].composition = "三分法";
    doc.scenes[0].colorPalette = "冷蓝调";
    doc.scenes[0].actionBeat = "雨滴砸落，霓虹明灭";
    doc.scenes[0].cameraMovement = "dolly_in";
    const scenes = dramaScriptToScenes(doc, null);
    expect(scenes[0]).toMatchObject({
      cameraAngle: "低角度仰拍",
      lighting: "冷调夜景",
      composition: "三分法",
      colorPalette: "冷蓝调",
      actionBeat: "雨滴砸落，霓虹明灭",
      cameraMovement: "dolly_in",
    });
  });

  it("C4：镜头语言字段缺省时不出现在分镜草稿（向后兼容）", () => {
    // 未携带镜头语言的老脚本：这些键根本不该出现，保持产出对象干净
    const scenes = dramaScriptToScenes(makeDoc(), null);
    expect(scenes[0]).not.toHaveProperty("cameraAngle");
    expect(scenes[0]).not.toHaveProperty("lighting");
    expect(scenes[0]).not.toHaveProperty("cameraMovement");
    expect(scenes[0]).not.toHaveProperty("actionBeat");
  });
});

describe("resolveTransitionFromWord — 九宫格转场词映射（批2）", () => {
  it("闪白类 → fadewhite 0.15s", () => {
    for (const w of ["闪白", "故障闪白", "白闪", "flash white"]) {
      expect(resolveTransitionFromWord(w)).toEqual({
        type: "fadewhite",
        duration: 0.15,
      });
    }
  });

  it("闪黑 / 黑场 / 淡出 → fadeblack 0.15s", () => {
    for (const w of ["闪黑", "黑场", "淡出"]) {
      expect(resolveTransitionFromWord(w)).toEqual({
        type: "fadeblack",
        duration: 0.15,
      });
    }
  });

  it("叠化 / 溶解 / dissolve → dissolve 0.4s", () => {
    for (const w of ["叠化", "溶解", "cross dissolve"]) {
      expect(resolveTransitionFromWord(w)).toEqual({
        type: "dissolve",
        duration: 0.4,
      });
    }
  });

  it("淡入 → fadeblack 0.4s（片头淡入近似黑场淡入）", () => {
    expect(resolveTransitionFromWord("淡入")).toEqual({
      type: "fadeblack",
      duration: 0.4,
    });
  });

  it("硬切 / 直切 / cut → none 0s", () => {
    for (const w of ["硬切", "直切", "hard cut"]) {
      expect(resolveTransitionFromWord(w)).toEqual({
        type: "none",
        duration: 0,
      });
    }
  });

  it("空 / 未命中 → null", () => {
    expect(resolveTransitionFromWord(null)).toBeNull();
    expect(resolveTransitionFromWord("")).toBeNull();
    expect(resolveTransitionFromWord("   ")).toBeNull();
    expect(resolveTransitionFromWord("莫名其妙的词")).toBeNull();
  });
});

describe("dramaScriptToScenes — 转场映射透传（批2）", () => {
  it("九宫格 transition 命中时下传 transition + transitionDuration", () => {
    const scenes = dramaScriptToScenes(makeDoc(), storyboard);
    // cell[0].transition='淡入' → fadeblack 0.4；cell[1].transition='故障闪白' → fadewhite 0.15
    expect(scenes[0]).toMatchObject({
      transition: "fadeblack",
      transitionDuration: 0.4,
    });
    expect(scenes[1]).toMatchObject({
      transition: "fadewhite",
      transitionDuration: 0.15,
    });
  });

  it("无九宫格 / transition 未命中时不出现 transition 键（向后兼容）", () => {
    const scenes = dramaScriptToScenes(makeDoc(), null);
    expect(scenes[0]).not.toHaveProperty("transition");
    expect(scenes[0]).not.toHaveProperty("transitionDuration");
  });

  it("透传叙事节拍字段（scene-rebuild 按同名落库）", () => {
    const doc = makeDoc();
    doc.scenes[1] = {
      ...doc.scenes[1],
      beatType: "reveal",
      isClimax: true,
    } as (typeof doc.scenes)[number];

    const scenes = dramaScriptToScenes(doc, null);
    expect(scenes[1].beatType).toBe("reveal");
    expect(scenes[1].isClimax).toBe(true);
  });

  it("isClimax 显式 false 也要透传——真值判断会把它当缺席丢弃", () => {
    const doc = makeDoc();
    doc.scenes[0] = {
      ...doc.scenes[0],
      isClimax: false,
    } as (typeof doc.scenes)[number];

    const scenes = dramaScriptToScenes(doc, null);
    expect(scenes[0]).toHaveProperty("isClimax");
    expect(scenes[0].isClimax).toBe(false);
  });

  it("脚本未产出节拍字段时不出现该键（向后兼容）", () => {
    const scenes = dramaScriptToScenes(makeDoc(), null);
    expect(scenes[0]).not.toHaveProperty("beatType");
    expect(scenes[0]).not.toHaveProperty("isClimax");
  });
});

describe("scriptToInputText", () => {
  it("拼装标题 + logline + 逐场景（对白/旁白按有无输出）", () => {
    const text = scriptToInputText(makeDoc());
    expect(text).toContain("《被删除的人》");
    expect(text).toContain("场景1 天幕之下");
    expect(text).toContain("旁白：这座城市由 AI 管理一切");
    expect(text).toContain("对白：林烬：不……这不可能！");
    // 场景1 无对白 → 不输出空行
    expect(text).not.toContain(
      "场景1 天幕之下\n雨夜天幕城的霓虹，大全景俯瞰\n对白"
    );
  });
});
