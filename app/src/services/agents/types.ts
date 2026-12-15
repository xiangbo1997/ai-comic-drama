/**
 * Agent Pipeline 类型定义
 * Hybrid Plan-and-Execute 架构的核心类型系统
 */

import type { AIServiceConfig, ParsedScript, CharacterInfo } from "@/types";
import type { SceneCharacterInfo } from "@/services/generation/types";
import type { InferredCharacterBible } from "./schemas";

// ============ Agent 基础接口 ============

/** Agent 泛型接口 — 所有 Agent 必须实现 */
export interface Agent<TInput, TOutput> {
  readonly name: string;
  run(input: TInput, context: WorkflowContext): Promise<AgentResult<TOutput>>;
}

/** Agent 执行结果 */
export interface AgentResult<T> {
  success: boolean;
  data?: T;
  error?: string;
  /** Agent 的推理过程，可展示给用户 */
  reasoning?: string;
  attempts: number;
  tokensUsed: number;
}

// ============ Workflow 上下文 ============

/** 单个闭环的策略（P3.5） */
export interface ClosedLoopPolicy {
  /** 是否启用此闭环；false 时直接用首轮结果，不做评估/反思 */
  enabled: boolean;
  /** 最大反思轮次 */
  maxRounds: number;
  /** 通过阈值（0-100） */
  passThreshold: number;
}

/** 用户配置的各类 AI 服务 */
export interface WorkflowConfig {
  llm?: AIServiceConfig;
  image?: AIServiceConfig;
  video?: AIServiceConfig;
  tts?: AIServiceConfig;
  /** 全自动 or 逐步确认 */
  mode: "auto" | "step_by_step";
  /** 图像 Reflection 最大轮次（向后兼容；closedLoops.imageConsistency 存在时优先） */
  maxImageReflectionRounds: number;
  /** 图像生成风格 */
  style: string;
  /** Stage 1.10：用户可调的生成参数（来自 Project.generationParams） */
  generationParams?: {
    temperature?: number;
    topP?: number;
    styleStrength?: number;
    negativePreset?: string;
    customNegative?: string;
    /**
     * 混合出片策略：
     *   - "full"（缺省）：全部镜生成视频，行为完全不变；
     *   - "hybrid"：按 lib/render-mode 只对高动态/冲击/高潮镜生成视频，其余镜走图片运镜（零成本）。
     *   - "motion"：仅图片运镜与可选配音，不提交视频或视频评审。
     */
    renderStrategy?: "full" | "hybrid" | "motion";
  };
  /** P3.5：四闭环策略（可选，缺省用 DEFAULT_CLOSED_LOOP_POLICIES） */
  closedLoops?: {
    imageConsistency?: ClosedLoopPolicy;
    characterBible?: ClosedLoopPolicy;
    storyboard?: ClosedLoopPolicy;
    videoCoherence?: ClosedLoopPolicy;
  };
  /** P3.5：全局重试预算（所有闭环合计的额外生成次数上限），防成本失控 */
  globalRetryBudget?: number;
  /** P3.5：全局 token 预算，超限后闭环强制跳过反思 */
  globalTokenBudget?: number;
}

/** Workflow 运行时上下文 */
export interface WorkflowContext {
  workflowRunId: string;
  projectId: string;
  userId: string;
  config: WorkflowConfig;
  artifacts: ArtifactStore;
  isStopped?: () => Promise<boolean>;
  /** 发送实时事件（SSE） */
  emit: (event: WorkflowEvent) => void;
}

// ============ Artifact 系统 ============

export type ArtifactType =
  | "script"
  | "character_bible"
  | "storyboard"
  | "scene_image"
  | "scene_video"
  | "scene_audio"
  | "export"
  // 闭环评审结果（C6）：随 WorkflowRun.artifacts 持久化，供 WorkflowPanel 展示质量评审。
  // key 形如 review:characterBible / review:storyboard / review:videoCoherence。
  | "review";

/**
 * 闭环评审结果（C6）——持久化到 artifacts 供前端展示的最小形状。
 * 三处评审（角色圣经 / 分镜连贯 / 视频连贯）统一用此结构，避免各自发散。
 */
export interface ReviewArtifactData {
  /** 本次实际送评输入指纹；供后续报告识别素材编辑后的失效结果。 */
  inputFingerprint?: string;
  /** 评审对象人类可读标签（如"角色圣经"） */
  label: string;
  /** 0-100 综合评分 */
  score: number;
  /** 是否达标 */
  pass: boolean;
  /** 通过阈值 */
  passThreshold: number;
  /** 改进建议列表（可空） */
  suggestions: string[];
  /** 评审反馈文案（可空） */
  feedback?: string;
  /**
   * 分维度得分（维度名 → 0-100）。叙事评审有六维（narrative_flow /
   * character_continuity / visual_diversity / hook_strength / cliffhanger /
   * externalization）——只给总分无法定位是哪一维拖了后腿，故一并落库。
   * 纯函数评审（角色圣经）不产出维度时为空。
   */
  dimensions?: Record<string, number>;
  /** 闭环实际执行轮数（1 = 首轮即通过或未重生成） */
  rounds?: number;
}

export interface Artifact<T = unknown> {
  id: string;
  type: ArtifactType;
  version: number;
  data: T;
  createdBy: string;
  quality?: QualityScore;
  createdAt: Date;
}

/** 质量评分 */
export interface QualityScore {
  /** 0-100 综合评分 */
  overall: number;
  /** 各维度评分 */
  dimensions: Record<string, number>;
  pass: boolean;
  feedback?: string;
}

/** Artifact 存取接口 */
export interface ArtifactStore {
  get<T>(type: ArtifactType, id?: string): Artifact<T> | undefined;
  set<T>(artifact: Artifact<T>): void;
  getAll<T>(type: ArtifactType): Artifact<T>[];
}

// ============ Workflow 步骤定义 ============

export type WorkflowStep =
  | "parse_script"
  | "build_character_bible"
  | "review_character_bible"
  | "build_storyboard"
  | "review_storyboard"
  | "generate_images"
  | "review_images"
  | "generate_videos"
  | "review_videos"
  | "synthesize_voice"
  | "export_project";

/** Workflow 步骤执行信息 */
export interface WorkflowStepInfo {
  step: WorkflowStep;
  status: "pending" | "running" | "completed" | "failed" | "skipped";
  agentName: string;
  attempts: number;
  tokensUsed: number;
  reasoning?: string;
  error?: string;
  startedAt?: Date;
  completedAt?: Date;
}

/** Workflow 运行状态 */
export type WorkflowRunStatus =
  | "PENDING"
  | "RUNNING"
  | "COMPLETED"
  | "FAILED"
  | "PAUSED";

/** Workflow 运行状态（完整） */
export interface WorkflowStatus {
  id: string;
  projectId: string;
  status: WorkflowRunStatus;
  currentStep: WorkflowStep | null;
  steps: WorkflowStepInfo[];
  progress: number;
  error?: string;
  startedAt?: Date;
  completedAt?: Date;
}

// ============ Workflow 事件（SSE） ============

export type WorkflowEventType =
  | "workflow:started"
  | "workflow:completed"
  | "workflow:failed"
  | "step:started"
  | "step:completed"
  | "step:failed"
  | "agent:thinking"
  | "agent:reflection"
  | "progress:update";

export interface WorkflowEvent {
  type: WorkflowEventType;
  workflowRunId: string;
  step?: WorkflowStep;
  data: Record<string, unknown>;
  timestamp: Date;
  /** Stage 2.4：单调递增序号（Redis PubSub 不保证顺序；客户端据此排序/去重） */
  seq?: number;
}

// ============ 各 Agent 的 Input/Output 类型 ============

/** ScriptParserAgent 输入 */
export interface ScriptParserInput {
  text: string;
  /**
   * 系列上下文（既定设定摘要，系列续集时由调用方注入）。
   * 见 lib/series.ts#buildSeriesMemoryDigest（stage 'script'）。非系列项目不传。
   */
  seriesContext?: string;
  /**
   * 全书事件地图块（调用方已用 buildEventMapBlock 拼好）。
   * 若调用方在压缩阶段已产出并传入，则 Agent 内部不再重复构建；非长篇/无事件卡时不传。
   */
  eventMap?: string;
}

/** ScriptParserAgent 输出 — 复用已有 ParsedScript 并扩展 */
export interface ScriptArtifact extends ParsedScript {
  /** 文本分段信息（超长文本分段解析时使用） */
  segments?: number;
}

/** CharacterBibleAgent 输入 */
export interface CharacterBibleInput {
  script: ScriptArtifact;
  /** 已有的角色数据（来自项目数据库） */
  existingCharacters?: CharacterInfo[];
}

/** 角色圣经 — 核心创新，确保跨场景一致性 */
export interface CharacterBible {
  characters: CharacterBibleEntry[];
}

export interface CharacterBibleEntry {
  name: string;
  /** 原始描述 */
  description: string;
  /** 标准化的图像生成提示词 — 所有场景复用 */
  canonicalPrompt: string;
  /** 结构化外貌（与已有 CharacterAppearance 对齐） */
  appearance: {
    gender: string;
    age: string;
    hairStyle: string;
    hairColor: string;
    faceShape: string;
    eyeColor: string;
    bodyType: string;
    skinTone: string;
    height: string;
    clothing: string;
    accessories: string;
  };
  /** 语音配置建议 */
  voiceProfile: {
    gender: string;
    age: string;
    tone: string;
  };
  /** 出场场景 ID 列表 */
  appearances: number[];
  /** 与节点schema同源，避免生产校验后保留的信息被类型或下游映射漏掉。 */
  speechFingerprint?: InferredCharacterBible["characters"][number]["speechFingerprint"];
  dramaticFunction?: InferredCharacterBible["characters"][number]["dramaticFunction"];
}

/** StoryboardAgent 输入 */
export interface StoryboardInput {
  script: ScriptArtifact;
  characterBible: CharacterBible;
  /**
   * 叙事评审回注的修订约束（闭环3）。首轮为空；评审不达标时由
   * reviewStoryboardCoherence 把 verdict.suggestions 汇总后传入，
   * 作为「必须修正的问题」置于分镜 prompt 顶部驱动重生成。
   */
  refinement?: string;
}

/** 补全后的分镜 */
export interface SceneArtifact {
  id: number;
  order: number;
  shotType: string;
  /** 增强后的画面描述（含构图细节） */
  description: string;
  /** 用于图像生成的完整提示词 */
  imagePrompt: string;
  characters: string[];
  dialogue: string | null;
  narration: string | null;
  emotion: string;
  duration: number;
  /** 镜头语言（LLM 解析产出，落库供出图 prompt 增强电影感） */
  cameraAngle?: string;
  lighting?: string;
  composition?: string;
  colorPalette?: string;
  /** 运镜方向（喂给视频模型） */
  cameraMovement?: string;
  /** 运动节拍：这一镜内"什么在动"（LLM 解析产出，喂视频 prompt） */
  actionBeat?: string;
  /** 地点标签：同一物理地点的分镜共用同一短标签（供场景锚定图分组） */
  locationKey?: string;
  /**
   * 分镜级换装标注：仅剧情非默认着装时出现，供场景定妆照换装。
   * [{name:角色名, outfit:服装短语}]
   */
  characterOutfits?: Array<{ name: string; outfit: string }>;
  /** 转场效果 */
  transition?: string;
}

export interface StoryboardArtifact {
  scenes: SceneArtifact[];
}

/** ImageConsistencyAgent 输入 */
export interface ImageGenerationInput {
  scene: SceneArtifact;
  characterBible: CharacterBible;
  /** 已有的参考图（如有） */
  existingReferenceImages?: Record<string, string>;
  /**
   * 本场景角色的 DB 解析结果（含真实 character.id / canonicalImageUrl / referenceImages / appearance）。
   * workflow-engine 在批次前一次性查库构建，避免 N+1；提供时优先于 characterBible 推断，
   * 让自动 workflow 出图能走 orchestrateImageGeneration 并真正注入三视图/定妆参考图。
   */
  resolvedCharacters?: SceneCharacterInfo[];
  /**
   * 该分镜在 DB 中的 Scene.id（字符串）。scene.id 是分镜序号（number），
   * 而 orchestrator 的 sceneId 用于缓存 key / 日志，需要真实 DB id。
   */
  sceneDbId?: string;
  /**
   * 项目级画幅（来自 Project.aspectRatio），透传给 orchestrator 保证横/竖屏一致。
   * 缺省时 orchestrator 走默认（视 provider 而定）。
   */
  aspectRatio?: "1:1" | "9:16" | "16:9";
  /** 负向提示词（来自项目生成参数），透传给 orchestrator。 */
  negativePrompt?: string;
  /**
   * 系列级统一色板（来自故事圣经 colorScript，出图前由 workflow 渲染）。
   * 用于色彩一致性门禁：出图 prompt 前置统一色板 + Observer 评审「色调一致性」维度。
   * 非系列项目 / 圣经无 colorScript 时为空，色板门禁自然退化为无约束。
   */
  seriesPalette?: string;
}

/** 图像生成结果 */
export interface ImageArtifact {
  sceneId: number;
  imageUrl: string;
  strategy: string;
  attempts: number;
  quality?: QualityScore;
}

/** ObserverAgent 评审输入 */
export interface ObserverInput {
  /** 被评审的内容类型 */
  contentType: "image" | "script" | "storyboard";
  /** 图像 URL（contentType=image 时） */
  imageUrl?: string;
  /** 对应的场景描述 */
  sceneDescription: string;
  /** 角色信息（用于一致性检查） */
  characterBible?: CharacterBible;
  /** 期望的情感/氛围 */
  expectedEmotion?: string;
  expectedShotType?: string;
  /**
   * 期望的全片统一主色板（来自故事圣经 colorScript）。
   * 提供时 Observer 评审「色调一致性」维度会拿它当基准，判断生成图主色调是否服从色板；
   * 缺省时该维度退化为一般色彩合理性判断（不阻塞）。
   */
  expectedPalette?: string;
}

/** ObserverAgent 评审结果 */
export interface ObserverVerdict {
  pass: boolean;
  score: QualityScore;
  /** 是否值得重试 */
  retryable: boolean;
  /** 改进建议（供 Reflection 使用） */
  suggestions: string[];
}
