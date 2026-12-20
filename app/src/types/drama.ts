/**
 * 短剧创作工作流类型定义
 *
 * 覆盖创作链：世界观→结构化脚本（阶段1）→ 九宫格分镜表（阶段2）→ 一键九宫格图（阶段3）。
 * 与 Scene（一镜一图执行单元）解耦，作为可反复打磨的创作态草稿。
 */

import type { HookType } from "@/types/series-bible";
import type { DramaMarketResearch } from "@/lib/drama-market-research";
import type { MarketGuidance } from "@/lib/market-guidance";

/** 生成结构化短剧脚本的输入（创作者提供世界观 + 参数） */
export interface DramaScriptInput {
  marketGuidance?: MarketGuidance;
  /** 世界观设定（必填，创作的源头） */
  worldview: string;
  /** 主角身份描述 */
  protagonist?: string;
  /** 已有角色名列表（让脚本与角色库对齐） */
  characterNames?: string[];
  /** 片名（可选，留空则由 AI 拟定） */
  filmTitle?: string;
  /** 类型，如「热血冒险」 */
  genre?: string;
  /** 时长（秒），默认 90 */
  durationSec?: number;
  /** 画幅，默认 9:16 */
  aspectRatio?: string;
  /** 风格，默认 anime */
  style?: string;
  /**
   * 前情提要（系列第 N>1 集时由服务端自动生成，见 lib/series.ts）。
   * 注入 prompt 让本集剧情承接上一集结尾；客户端不传此字段。
   */
  previousEpisodeRecap?: string;
  /** 服务端核实的研究快照；HTTP不接收客户端自报正文。 */
  marketResearch?: DramaMarketResearch;
  /** 服务端注入研究日，纳入制片人重试指纹，避免隔日沿用旧研究。 */
  researchAsOf?: string;
  /** 客户端仅选择本项目服务端已完成的研究任务。 */
  researchTaskId?: string;
}

/** 结构化脚本中的单个场景 */
export interface DramaSceneScript {
  /** 场景序号（从 1 起） */
  index: number;
  /** 场景标题 */
  title: string;
  /** 物理地点短标签；同地点跨镜复用，不能用剧情标题代替。旧脚本缺失时再标注。 */
  locationKey?: string | null;
  /** 画面描述 */
  description: string;
  /** 对白（可为空） */
  dialogue: string | null;
  /** 旁白（可为空） */
  narration: string | null;
  /** 情绪基调 */
  emotion: string;
  /** 本场景预估时长（秒） */
  durationSec: number;
  /**
   * 本镜画面中实际登场的角色名（与已有角色名对齐；空镜为 []）。
   * LLM 漏填时缺省——直转层回落场景文本子串匹配；显式声明能覆盖代词指代（"他/她"）。
   */
  characters?: string[];
  props?: string[];
  /**
   * 镜头语言字段（全部可选）：对齐手动小说解析路径（scenes 路由已支持落库）。
   * 制片人直转分镜时透传，让一键制片走 LLM 出图/视频 prompt 增强电影感。
   * LLM 漏填时缺省 —— 下游一律容错，缺省即回落无约束（零回归）。
   */
  /** 镜头角度（如"低角度仰拍""俯视"） */
  cameraAngle?: string;
  /** 光线（如"逆光""柔和侧光"） */
  lighting?: string;
  /** 构图（如"三分法""中心对称"） */
  composition?: string;
  /** 色调（如"冷蓝调""暖橙调"） */
  colorPalette?: string;
  /** 运动节拍：这一镜里"什么在动"（角色动作/表情/环境动态） */
  actionBeat?: string;
  /** 运镜（13 值枚举之一，与解析层 CAMERA_MOVEMENTS 对齐；非法值下游回落） */
  cameraMovement?: string;
  /**
   * 叙事节拍类型：impact（打击/冲突爆发）/ reveal（反转/揭秘）/ emotional（情绪高点）。
   * 驱动默认冲击效果与视频动作强度；也是 review-report 情绪断档检查的判据之一。
   */
  beatType?: string;
  /** 高潮镜标记（每集 1-2 镜）：出图夸张表情升 climax 档、生成侧豁免裁剪 */
  isClimax?: boolean;
  /** 金句花字标记：落 generationParams.emphasis 的 sceneId 数组，非 Scene 字段 */
  emphasis?: boolean;
  shotType?: string;
  linkNext?: boolean;
  screenSide?: Record<string, "left" | "right" | "center">;
  characterOutfits?: Array<{ name: string; outfit: string }>;
  sourceStart?: number;
  sourceEnd?: number;
}

export interface ScriptImportAnalysis {
  summary: string;
  sourceHash: string;
  sourceLength: number;
  characters: Array<{
    name: string;
    aliases: string[];
    gender: string;
    age: string;
    description: string;
    sourceQuote: string;
  }>;
  warnings: string[];
  fidelityStatus: "SOURCE_BOUND" | "UNVERIFIED";
  sourceSections?: Array<{
    sourceStart: number;
    sourceEnd: number;
    label: string;
  }>;
  review?: {
    status: "approved" | "needs_review";
    summary: string;
    issues: string[];
    rounds: number;
    repaired: boolean;
    validation?: {
      version: 1;
      stage: "json" | "schema";
      issues: Array<{
        path: string;
        code: string;
        receivedType?: string;
        stringLength?: number;
      }>;
    };
    /** 未通过结构/来源校验的候选，仅供审阅，不可用于制作。 */
    rejectedDraft?: string;
  };
}

/** 编剧对本集承诺、兑现和下一集问题的可核对计划；镜号引用 scenes.index。 */
export interface DramaHookPlan {
  opening: {
    sceneIndices: number[];
    visibleConflict: string;
    audienceQuestion: string;
    promisedPayoff: string;
    firstThreeSeconds?: {
      sceneIndices: number[];
      visibleGoal: string;
      visibleObstacle: string;
      visibleStake: string;
      relationshipFact: string;
    };
  };
  escalation: Array<{
    sceneIndex: number;
    cause: string;
    action: string;
    consequence: string;
  }>;
  payoff: {
    sceneIndices: number[];
    observableResult: string;
    fulfillsPromise: string;
  };
  conflictPlan?: {
    actorGoals: Array<{
      character: string;
      goal: string;
      leverage: string;
      failureCost: string;
    }>;
    contestedProp: string;
    choice: string;
    immediateResult: string;
    changedStake: string;
    conflictLevel: 1 | 2 | 3 | 4;
    irreversibleActionSceneIndex: number;
    consequenceSceneIndex: number;
    emotionalReversal?: {
      setupSceneIndex: number;
      reversalSceneIndex: number;
      reversalAction: string;
      newLeverage: string;
    };
  };
  ending: {
    sceneIndex: number;
    triggerSceneIndex?: number;
    nextQuestion: string;
    causedByResult: string;
    carryOverFact?: string;
    lastFiveSeconds?: {
      sceneIndex: number;
      visibleCrisis: string;
      affectedCharacter: string;
      nextAction: string;
    };
  };
}

export type DramaHookDimension =
  | "opening_conflict"
  | "causal_escalation"
  | "promise_payoff"
  | "ending_bridge"
  | "shootability";
export interface DramaHookEvidence {
  sceneIndex: number;
  field: "description" | "actionBeat" | "dialogue" | "narration";
  quote: string;
}
export interface DramaHookDimensionReview {
  dimension: DramaHookDimension;
  score: number;
  verdict: "PASS" | "NEEDS_REVISION" | "UNKNOWN";
  reason: string;
  evidence: DramaHookEvidence[];
  suggestions: string[];
}
export interface DramaHookReview {
  version: 1;
  status: "PASS" | "NEEDS_REVISION" | "UNKNOWN";
  pass: boolean;
  inputFingerprint: string;
  reviewedAt: string;
  model: string | null;
  dimensions: DramaHookDimensionReview[];
  summary: string;
  issues: string[];
  /** 仅为当前脚本文本审核，不代表实际成片、完整听审或流量效果。 */
  scope: "script_text";
}

/**
 * 结构化短剧脚本产物（阶段1 LLM 输出）
 *
 * 对应创作者手动流程第 3 步：根据世界观生成含片名/类型/时长/画幅/风格/主角身份/世界观/分场景的完整脚本。
 */
export interface DramaScriptArtifact {
  marketGuidance?: MarketGuidance;
  importAnalysis?: ScriptImportAnalysis;
  marketResearch?: DramaMarketResearch;
  filmTitle: string;
  genre: string;
  durationSec: number;
  aspectRatio: string;
  style: string;
  protagonist: string;
  worldview: string;
  /** 一句话故事梗概 */
  logline: string;
  /**
   * 本集结尾钩子类型（爆款方法论，五分类）。
   * 可选：老数据 / LLM 漏填时为 undefined；与 series-bible HOOK_TYPES 同源，
   * 供史官（chronicler）直接读取沉淀到故事圣经。
   */
  hookType?: HookType;
  /** 历史脚本可缺省，新生成须通过独立审核后才可认为钩子设计通过。 */
  hookPlan?: DramaHookPlan;
  hookReview?: DramaHookReview;
  /**
   * 节拍表（beat sheet）：强制 LLM「先规划后落笔」的中间产物。
   * 爆款短剧的剧本交付物里，节拍表与正文同等重要——制片人验收先看节拍表，
   * 因为它能一眼看出爽点分布是否均匀、有没有 20 秒空窗。
   * beat 取值：钩子 / 立局 / 施压 / 爽点 / 爆发 / 余波 / 断口。
   * 可选：老数据 / LLM 漏填时为 undefined。
   */
  beatSheet?: Array<{ atSec: number; beat: string; note: string }>;
  scenes: DramaSceneScript[];
}

/** 九宫格分镜表的单格（阶段2） */
export interface StoryboardCell {
  /** 格序号 1-9 */
  index: number;
  /** 原稿镜号；概览格号不是源镜号，缺失时仅允许同镜号且同标题的旧表兼容。 */
  sourceSceneIndex?: number;
  /** 场景标题 */
  sceneTitle: string;
  /** 镜头语言（景别 + 运镜） */
  shot: string;
  /** 对白（可为空） */
  dialogue: string | null;
  /** 特写要点 */
  closeup: string;
  /** 转场效果 */
  transition: string;
  /** 可选关联缩略图 URL */
  thumbnailUrl?: string;
}

/** 九宫格分镜表产物（阶段2，存 ShortDramaScript.storyboard） */
export interface StoryboardTableArtifact {
  cells: StoryboardCell[];
  /** 服务端保存的创作来源内容；用于精确比较版本，不是客户端自报审核。 */
  sourceBasis?: string;
}
