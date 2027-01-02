import type {
  QualityCitation,
  QualityState,
  WritingQualityReport,
} from "./quality-review";
import type { SkeletonRevisionDetails } from "./skeleton-revision";
import type {
  WritingConfirmedRequirements,
  WritingStoryBrief,
  WritingStoryRequirements,
} from "./story-requirements";

import type { DramaTechnique } from "./techniques";
import type { WritingAgentId } from "./writing-agents";
import type {
  CatalogWritingSkillId,
  PlanningSkillId,
  WritingSkillModule,
  WritingSkillId,
  WritingSkillVersion,
} from "./skills";
import type {
  WritingSpecialRequirement,
  WRITING_REFERENCE_INTENTS,
} from "./tags";

export type WritingMedium = "short_drama" | "film" | "spoken_ad";
export type WritingSkillSnapshot = {
  id: string;
  name: string;
  content: string;
  version: number;
};
export type WritingSkillSelection = {
  skillIds?: WritingSkillId[];
  personalSkills?: WritingSkillSnapshot[];
};
export type WritingModuleSkills = {
  builtinIds?: CatalogWritingSkillId[];
  personalSkills?: WritingSkillSnapshot[];
};
export type WritingSkeletonSettings = {
  model?: { configId: string; modelId: string };
  skills?: WritingSkillSelection;
  storyDoctorEnabled?: boolean;
};
export type WritingPlanningSettings = {
  model?: { configId: string; modelId: string };
  skillId?: PlanningSkillId;
};
export interface WritingTagTemplate {
  id: string;
  name: string;
  tags: string[];
  description?: string;
  primaryConflictTag?: string;
  technique?: DramaTechnique;
  storyPositioning?: string;
  createdAt?: string;
  updatedAt?: string;
}
export type WritingSpecification =
  | {
      medium: "short_drama";
      episodeCount: number;
      targetEpisodeSeconds: number;
      secondsRange?: import("@/lib/creation-duration").SecondsRange;
    }
  | { medium: "film"; targetRuntimeSeconds: number; sceneCount: number }
  | {
      medium: "spoken_ad";
      targetSeconds: number;
      segmentCount: number;
      audience: string;
      productClaims: Array<{ id: string; claim: string; evidence: string }>;
      callToAction: string;
    };
export interface WritingSettings extends WritingSkillSelection {
  moduleSkills?: Partial<Record<WritingSkillModule, WritingModuleSkills>>;
  specification: WritingSpecification;
  writingAgentId?: WritingAgentId;
  technique?: DramaTechnique;
  skeletonSettings?: WritingSkeletonSettings;
  planSettings?: WritingPlanningSettings;
  commerceBrief?: Pick<
    Extract<WritingSpecification, { medium: "spoken_ad" }>,
    "audience" | "productClaims" | "callToAction"
  >;
  requirements: string;
  storyBrief?: WritingStoryBrief;
  tags: string[];
  primaryConflictTag?: string | null;
  tagStoryPositioning?: string;
  specialRequirements?: WritingSpecialRequirement[];
  referenceIntent?: (typeof WRITING_REFERENCE_INTENTS)[number];
  referencePrimaryId?: string;
  mustKeep: string;
  avoid: string;
  expression: string;
  minimize?: string;
  requirementsFormat?: 2;
  creationMode: "original" | "faithful_adaptation" | "authorized_adaptation";
  wordsPerUnit: number;
  configId: string;
  modelId: string;
  authorId: string | null;
  referenceIds: string[];
  style: string;
  aspectRatio: "9:16" | "16:9" | "1:1";
  /** 换文字模型、画风或画幅时记下最早的那份。已写好的稿子按它核对，不会因此过期。 */
  writtenWith?: Pick<
    WritingSettings,
    "configId" | "modelId" | "style" | "aspectRatio"
  >;
}
export type WritingArtifactKind =
  | "idea"
  | "skeleton"
  | "plan"
  | "outline"
  | "beats"
  | "script";
export interface WritingStoryFact {
  id: string;
  kind: "character" | "timeline" | "finance" | "prop" | "event" | "setting";
  unitKey: string;
  path: string;
  value: string | Record<string, unknown>;
  evidence?: string;
  source: {
    kind:
      | "user_setting"
      | "confirmed_stage"
      | "ai_inference"
      | "pending_confirmation";
    artifactKind: WritingArtifactKind;
    revisionId: string;
    contentHash: string;
  };
  status: "confirmed" | "proposed" | "stale";
}
export interface WritingCausalLink {
  causeEventId: string;
  causeUnitKey: string;
  effectEventId: string;
  effectUnitKey: string;
  revisionId: string;
}
export interface WritingDependencyImpact {
  artifactKind: WritingArtifactKind;
  unitKey: string;
  revisionId: string;
  affectedUnitKeys: string[];
  characterIds: string[];
  eventIds: string[];
}
export type WritingAction =
  | "analyze_requirements"
  | "inspect_requirements"
  | "skeleton"
  | "plan"
  | "outline"
  | "beats"
  | "script"
  | "review"
  | "revise"
  | "polish"
  | "parse"
  | "final_review";
export interface WritingDimension {
  /** 新版报告明确区分通过引文失配与模型主动报告的信息缺口。 */
  unlocatedPass?: boolean;
  key: string;
  label: string;
  status: "assessed" | "unknown" | "not_applicable" | QualityState;
  score: number | null;
  weight?: number;
  reason: string;
  evidence: string[];
}
export interface WritingIssue {
  id?: string;
  requirementField?: import("./requirements-suggestions").WritingRequirementsSuggestionField;
  status?: Exclude<QualityState, "PASS" | "NOT_APPLICABLE">;
  citations?: QualityCitation[];
  why?: string;
  impact?: string;
  crossEpisode?: boolean;
  /** 涉及集数见 episodes。这里仅列真正要改的集，空数组表示范围未定。 */
  repairEpisodes?: number[];
  acceptance?: string;
  severity: "critical" | "warning" | "suggestion";
  dimensionKey?: string;
  priority?: "P0" | "P1" | "P2" | "P3";
  source?: "validation";
  followUp?: "readthrough" | "production";
  location: string;
  message: string;
  evidence: string;
  proposedChange: string;
  episodes?: number[];
  comparison?: { before: string; after: string } | null;
  repair?: "automatic" | "author" | "follow_up";
}
export interface WritingReview {
  id?: string;
  action?: "review" | "final_review";
  status: "pass" | "needs_review" | "unknown" | "stale";
  summary: string;
  dimensions: WritingDimension[];
  issues: WritingIssue[];
  contentHash: string;
  dependenciesHash: string;
  readManifest: Array<{
    id: string;
    hash: string;
    scope: "full" | "excerpt" | "summary";
    planUnitHash?: string;
    historical?: true;
  }>;
  model: string;
  editorialReviewer?: {
    type: "human" | "codex" | "creation_agent";
    name: string;
  };
  referenceManifest?: WritingEngineResult["referenceManifest"];
  quality?: WritingQualityReport;
  reviewSkill?: {
    id: string;
    version: string;
    digest: string;
    sourceRevisionId: string;
    coveredEpisodes?: number[];
    recheck?: Record<string, "clear" | "advisory" | "issues" | "unknown">;
  };
  /** 正文主审核已完成但独立读演仍待重试的通道。 */
  readthroughPending?: Array<"pictures" | "sound">;
  createdAt: string;
}
export interface WritingRepairSelection {
  reviewId: string;
  issueIds: string[];
}
export interface WritingCandidateSnapshot {
  requirementsRepair?: boolean;
  revisionId: string;
  revisionNumber?: number;
  contentHash?: string;
  text: string;
  content: Record<string, unknown>;
  batchRepair?: {
    batchId: string;
    reviewId: string;
    issueId: string;
    baseRevisionId: string;
    stale: boolean;
    review: WritingReview | null;
  };
  skeletonRevision?: SkeletonRevisionDetails & {
    stale: boolean;
    parentRevisionId?: string;
    parentReviewId?: string;
    review: WritingReview | null;
    plannedRepair?: boolean;
  };
  planningRevision?: { stale: boolean; review: WritingReview | null };
}
export interface WritingArtifactSnapshot {
  /** 同一原稿已按新依赖审过，等待补充证据；禁止自动重审未修改的原稿。 */
  evidencePending?: boolean;
  /** 服务端已核对当前结构和审读范围，仅允许带着原报告继续创作。 */
  directorCarryReviewId?: string;
  episodeBundleId?: string;
  authorProtected?: boolean;
  protectedScenes?: number[];
  id: string;
  kind: WritingArtifactKind;
  unitKey: string;
  revisionId: string;
  version: number;
  revisionNumber?: number;
  content: Record<string, unknown>;
  text: string;
  contentHash: string;
  dependenciesHash: string;
  locked: boolean;
  stale: boolean;
  confirmed: boolean;
  projectionStatus: "current" | "stale";
  review: WritingReview | null;
  planningImpact?: {
    changedUnits: string[];
    nextUnits: string[];
    characters: string[];
    storylines: string[];
    relationships: string[];
    threads: string[];
    continuity: string[];
  };
  automaticRevisionDepth?: number;
  automaticRevisionFailed?: boolean;
  candidate?: WritingCandidateSnapshot;
  skeletonCandidates?: Array<
    WritingCandidateSnapshot & { option: number; stale?: boolean }
  >;
}
export interface WritingUnitSnapshot {
  id: string;
  key: string;
  order: number;
  title: string;
  unitType: "episode" | "scene" | "segment";
  parentKey: string | null;
  summary: string;
}
export interface WritingJobSnapshot {
  /** 仅投影调度所需的布尔标记，不暴露完整任务快照。 */
  auto?: boolean;
  directorContinuation?: boolean;
  baseVersion?: number;
  resultRevisionId?: string | null;
  runEpoch?: number;
  pictureRecheck?: boolean;
  scriptSupplement?: boolean;
  scriptSupplementDimensions?: string[];
  rewriteScriptRevisionId?: string;
  reuseScriptRevisionId?: string;
  targetRevisionId?: string | null;
  confirmRequirements?: boolean;
  skills?: { id: string; label: string; version: string }[];
  repairSelection?: WritingRepairSelection;
  id: string;
  reviewCandidateRevisionId?: string;
  directRepair?: boolean;
  plannedRepair?: boolean;
  action: WritingAction;
  artifactKind: WritingArtifactKind;
  unitKey: string;
  status: string;
  error: string | null;
  /** 自动写作在这次任务后停下的原因。 */
  stop?: import("./stop-reason").WritingStop;
  createdAt: string;
  updatedAt: string;
}
export interface WritingReferenceSnapshot {
  id: string;
  title: string;
  purpose?: import("./reference-purpose").WritingReferencePurpose;
  notes?: string;
  length: number;
  hash: string;
  blocks: number;
  createdAt: string;
}
export interface WritingAuthorSnapshot {
  id: string;
  name: string;
  profile: string;
  version: number;
}
export interface WritingRunScope {
  planRevisionId: string;
  unitKeys: string[];
}
export interface WritingSnapshot {
  /** 旧画面材料确实缺字且只剩画面一项待核对。 */
  pictureRecheck?: {
    jobId: string;
    reviewId: string;
    revisionId: string;
    unitKey: string;
    episode: number;
  };
  /** 当前导演委托中需要同稿补评的维度。只在上一次审核及任务仍有效时提供。 */
  directorScriptSupplement?: {
    priorRepairReviewId?: string;
    jobId: string;
    revisionId: string;
    reviewId: string;
    dimensions: string[];
    requiredBudget: number;
    retry?: boolean;
  };
  /** 仅服务器核对原任务和已返回的整集正文后提供。 */
  directorScriptRecovery?: {
    jobId: string;
    candidateId: string;
    unitKey: string;
    mode: "reuse" | "rewrite";
    advice: string[];
    retried: boolean;
  };
  /** 原委托与当前报告一致，接续时沿用导演建议并保留原审核。 */
  directorCarryForward?: {
    jobId: string;
    reviewId: string;
    revisionId: string;
  };
  /** 审核没有指出哪里要改，意见记成提醒，接着写下一步。final 为全剧终审。 */
  directorReminder?: { revisionId: string; reviewId: string; final?: true };
  directorStructureCheck?: {
    jobId: string;
    reviewId: string;
    revisionId: string;
    evidence: string[];
  };
  /** 仅本轮导演自动写作的当前稿审核可以补写未展开的情节。 */
  directorDraftRepair?: {
    jobId: string;
    reviewId: string;
    revisionId: string;
    mode: "revise" | "rewrite";
  };
  /** 全剧终审发现可定位的结构稿矛盾时，绑定一次自动修订循环。 */
  directorFinalRepair?: {
    jobId: string;
    finalReviewId: string;
    revisionId: string;
    issueId: string;
    mode: "revise" | "rewrite";
  };
  /** 同版导演审核已有可定位的创作缺口，继续时修订，不重复审原稿。 */
  directorRepair?: {
    jobId: string;
    reviewId: string;
    candidateId?: string;
    candidateReviewId?: string;
  };
  id: string;
  title: string;
  version: number;
  /** 工作区运行代数。暂停、失败或作者改稿后递增，用于服务端幂等键隔离。 */
  runEpoch?: number;
  /**
   * 来源工作流。创作 Agent 生成的稿件仍使用同一写作工作区，
   * 但需要在界面中明确说明其上游审核状态，避免被误认为普通空白稿。
   */
  origin?: "writing_workspace" | "creation_agent";
  settings: WritingSettings;
  storyRequirements?: WritingStoryRequirements;
  requirementsAnalysis?: import("./requirements-suggestions").WritingRequirementsAnalysis;
  requirementsBaseline?: WritingConfirmedRequirements | null;
  /** 创作 Agent 的原始全剧规划，只能作为正式骨架生成的待核对资料。 */
  creationPlan?: {
    sourceTaskId: string;
    text: string;
    contentHash: string;
  };
  status: string;
  runMode: "step" | "auto";
  runScope?: WritingRunScope | null;
  budgetLimit: number;
  budgetUsed: number;
  activeJob: WritingJobSnapshot | null;
  error: string | null;
  units: WritingUnitSnapshot[];
  artifacts: WritingArtifactSnapshot[];
  factLedger?: WritingStoryFact[];
  causalLinks?: WritingCausalLink[];
  dependencyImpact?: WritingDependencyImpact[];
  finalReview?: WritingReview | null;
  references: WritingReferenceSnapshot[];
  jobs: WritingJobSnapshot[];
  updatedAt: string;
}
/** 本次完稿委托的创作要求，不代表作者对单条审核问题的选择。 */
export type DirectorWritingGuidance = { instruction: string; advice: string };

/** 已收到但不能用的回执，后台可带更正要求自动重试一次。 */
export type WritingOutputRetry = "truncated" | "invalid_json";
export interface AudienceFeedback {
  episode: number;
  biggestDrop: { from: number; to: number; loss: number } | null;
  completedPercent?: number;
  /** 3 秒以上播放率 */
  threeSecondPercent?: number;
  averageWatchSeconds?: number;
  interactionPercent?: number;
  sharePercent?: number;
  recommendation: string;
  change?: string;
}

export interface WritingGenerationContext {
  /** 只写进长度日志的任务编号。 */
  traceId?: string;
  /** 作者不要的名字，以及写出来时换成什么。不影响恢复已返回的报告。 */
  nameSwaps?: import("./rejected-names").NameSwap[];
  /** 覆盖环境开关，供对比工具固定精简前后两种写法。 */
  trimContext?: boolean;
  outputRetry?: WritingOutputRetry;
  scriptSupplement?: string[];
  scriptRewriteAdvice?: string[];
  separateEpisodeSteps?: boolean;
  comparisonFeedback?: { keep: string[]; reasons: string[] };
  compactEpisode?: boolean;
  compactFinal?: boolean;
  directorDraftRepair?: NonNullable<
    WritingSnapshot["directorDraftRepair"]
  >["mode"];
  directorFinalRepair?: NonNullable<WritingSnapshot["directorFinalRepair"]>;
  /** 服务端核对上一版候选及其复审后，允许联动修订一次、重写一次。 */
  skeletonContinuation?: "sync" | "rewrite";
  directorGuidance?: DirectorWritingGuidance;
  settings: WritingSettings;
  storyRequirements?: WritingStoryRequirements;
  requirementsBaseline?: Pick<
    WritingConfirmedRequirements,
    "revisionId" | "contentHash"
  >;
  creationPlan?: {
    sourceTaskId: string;
    text: string;
    contentHash: string;
  };
  workspaceTitle?: string;
  legacyCharacterNotes?: string;
  builtinSkills?: WritingSkillVersion[];
  personalSkills?: WritingSkillSnapshot[];
  action: WritingAction;
  artifactKind: WritingArtifactKind;
  unitKey: string;
  unit: WritingUnitSnapshot | null;
  artifacts: WritingArtifactSnapshot[];
  storyFacts?: WritingStoryFact[];
  /** 作者录入的已发布分集留存，每集取最近一次。 */
  audienceFeedback?: AudienceFeedback[];
  units: WritingUnitSnapshot[];
  author: { name: string; profile: string } | null;
  referenceExcerpts: Array<{
    id: string;
    hash: string;
    block: number;
    start: number;
    end: number;
    text: string;
    isEnding?: boolean;
    title?: string;
    purpose?: import("./reference-purpose").WritingReferencePurpose;
    notes?: string;
  }>;
  target: WritingArtifactSnapshot | null;
  review: WritingReview | null;
  /** 仅终审结构修订使用的当前全剧终审报告。 */
  finalReview?: WritingReview | null;
  priorRepairReview?: WritingReview;
  storyDoctorEnabled?: boolean;
  skeletonOptionCount?: number;
  /** 仅创作 Agent 从原问题和作者提交的回合恢复，用于本版修订和候选复审。 */
  agentAnswer?: string;
  /** 作者针对当前正文提出的具体修改要求，只作为本次候选的约束。 */
  revisionInstruction?: string;
  revisionAdvice?: string;
  /** 仅服务端交稿卡经终审绑定的自动修订，不接受客户端任意值。 */
  handoffOptimization?: {
    finalReviewId: string;
    reportId: string;
    episode: number;
    revisionId: string;
    reviewId: string;
  };
  revisionIssueNumbers?: number[];
  repairSelection?: WritingRepairSelection;
  reviewingSkeletonCandidate?: SkeletonRevisionDetails;
  skeletonRepairChanges?: SkeletonRevisionDetails;
  originalSkeleton?: WritingArtifactSnapshot;
  revisionMemory?: Array<{
    revisionId: string;
    changes: string[];
    pending: string[];
    review?: { status: WritingReview["status"]; summary: string };
  }>;
}
export interface WritingEngineResult {
  comparison?: {
    votes: (import("./comparison").RevisionVote | null)[];
    hold?: string;
    retried?: boolean;
  };
  episodeDrafts?: Array<{
    kind: "plan" | "outline" | "beats";
    unitKey: string;
    content: Record<string, unknown>;
    text: string;
  }>;
  episodeReviews?: Array<{
    kind: "plan" | "outline" | "beats";
    revisionId: string;
    review: WritingReview;
  }>;
  episodeFinal?: boolean;
  content: Record<string, unknown>;
  text: string;
  skeletonAlternatives?: Array<
    Pick<WritingCandidateSnapshot, "content" | "text">
  >;
  review?: Omit<WritingReview, "id">;
  units?: Array<{
    key: string;
    order: number;
    title: string;
    unitType: "episode" | "scene" | "segment";
    parentKey: string | null;
    summary: string;
  }>;
  projectionStatus?: "current" | "stale";
  skeletonRevision?: SkeletonRevisionDetails;
  referenceManifest?: Array<{
    id: string;
    hash: string;
    block: number;
    start: number;
    end: number;
  }>;
}
export interface WritingJobRequest {
  /** 首稿校验失败时，仅可在导演委托内从已确认的上游重写本集一次。 */
  rewriteScriptRevisionId?: string;
  selection?: import("./scene-edit").SceneSelection;
  /** 仅供服务端持久化作者确认过的完稿委托。 */
  completeAfterConfirmation?: boolean;
  preserveScript?: boolean;
  /** 只重试当前正文尚未完成的独立读演，不重复主审核。 */
  readthroughOnly?: boolean;
  /** 仅限服务端按原任务、原范围和当前审核核实的单次画面复核。 */
  pictureRecheck?: WritingSnapshot["pictureRecheck"];
  /** 仅供换集数时使用。上一轮的调用已叫停，新任务排在它后面。 */
  replacesActive?: boolean;
  directorContinuation?: boolean;
  directorGuidance?: DirectorWritingGuidance;
  reviewAfterParse?: boolean;
  /** 仅由创作 Agent 绑定已核验的原调用回执。 */
  reuseScriptRevisionId?: string;
  action: WritingAction;
  artifactKind: WritingArtifactKind;
  unitKey: string;
  idempotencyKey: string;
  expectedVersion: number;
  auto?: boolean;
  budgetLimit?: number;
  repairBaseReviewId?: string;
  reviewCandidateRevisionId?: string;
  /** 仅创作 Agent 从原问题和作者提交的回合恢复，用于本版修订和候选复审。 */
  agentAnswer?: string;
  revisionInstruction?: string;
  revisionAdvice?: string;
  /** 仅服务端交稿卡经终审绑定的自动修订，不接受客户端任意值。 */
  handoffOptimization?: {
    finalReviewId: string;
    reportId: string;
    episode: number;
    revisionId: string;
    reviewId: string;
  };
  revisionIssueNumbers?: number[];
  repairSelection?: WritingRepairSelection;
  scope?: WritingRunScope | null;
  skeletonOptionCount?: number;
  /** 作者已明确授权，当前需求审核通过后自动确认基准。 */
  confirmRequirements?: boolean;
}
