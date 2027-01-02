import type { CreationStage } from "./creation-production";
import type { SeriesVideoSource } from "./assistant-execution";
import type { CreationRun } from "./creation-agent";
import type { AssetDecision } from "./assets/importance";
import type { DirectorSession } from "./director";
import type { ChoiceReply, CreationQuestion } from "./creation-choices";

export const saveCanvasMessage = "保存剧本和文字档案到画布";

export const confirmMusePropsMessage = "确认道具主图及用途，关联 1-1 预览";
export const performancePreviewMessage = "重新编排 1-1 九镜 · 仅预览";
export const wholeQuoteMessage = "核对第 1 集整集报价，不提交视频";
export const prepareVideoMessage = "核对第 1 集参考图并核价";

export type CreationControl =
  | "confirm_muse_props"
  | "preview_muse_performance"
  | "prepare_video"
  | "quote_full_episode"
  | "save_canvas"
  | "confirm_requirements"
  | "skeleton"
  | "asset_analysis"
  | "asset_images"
  | "confirm_episode_assets"
  | "confirm_quote"
  | "production";

export type CreationCommand =
  | "screenplay"
  | "storyboard"
  | "edit_storyboard"
  | "assets"
  | "rewrite_script"
  | "video"
  | "export"
  | "status"
  | "retry"
  | "stop"
  | "series";
export type ScreenplayStage =
  | "requirements"
  | "skeleton"
  | "plan"
  | "script"
  | "review";
export type CreationIntent = {
  command: CreationCommand;
  screenplayStage?: ScreenplayStage;
  episode?: number;
  view?: "segments" | "remaining" | "rough-cut";
  budget?: number;
  previewOnly?: true;
  performancePreview?: true;
  episodeAssetHash?: string;
  episodeVideoHash?: string;
  wholeEpisode?: true;
  prepareStoryboard?: true;
  resumeVideoReceipt?: true;
  seriesCount?: number;
  seriesAction?:
    | "plan"
    | "confirm"
    | "stop"
    | "resume"
    | "status"
    | "reextract";
  seriesId?: string;
  edit?: { shot: number; field: "dialogue" | "visual"; value: string };
  assetDecisionIds?: string[];
  assetDecisionHash?: string;
  allSharedAssets?: true;
  assetKinds?: ("character" | "location" | "prop")[];
  assetNames?: string[];
  /** 只对本轮明确点名的档案新增候选，保留原图和人工选择。 */
  regenerate?: true;
  layout?: "sheet" | "single";
};

export type CreationShotReceipt = {
  order: number;
  source: SeriesVideoSource;
  status: "planned" | "submitted" | "completed" | "failed";
  references?: Array<{
    slot: number;
    kind: "character" | "location" | "prop";
    name: string;
  }>;
};

export type CreationReceipt = {
  writingApproval?: AgentWritingRequest;
  retryReport?: string;
  writingJobId?: string;
  sceneEdit?: import("./screenplay/scene-edit").SceneEditCard;
  editingScene?: boolean;
  shotEdit?: import("./storyboard-edit").ShotCard;
  topic?: import("./creation-research").TopicCard;
  acceptsRequest?: boolean;
  retryDecision?: boolean;
  storyProposal?: boolean;
  storyOptions?: import("./story-proposal").StoryProposal[];
  storySources?: import("./creation-agent").CreationBrief["storySources"];
  story?: import("./story-proposal").StoryProposal;
  candidate?: {
    id: string;
    episode: number;
    sourceVersion: number;
    sceneIds: string[];
    count: number;
    status: "pending" | "adopted" | "discarded";
    muse: boolean;
    repair?: "director_continuity";
  };
  clipQuestion?: {
    episode: number;
    sourceId: string;
    suggested: number;
    /** 现在的视频模型一次最多拍几秒。 */
    max?: number;
    retained?: number;
    confirmUsage?: boolean;
  };
  scriptReview?: {
    state: "required" | "reviewing" | "blocked" | "unknown";
    upstream?: "skeleton";
    unknownJob?: { id: string; createdAt: string };
    workspaceId: string;
    version: number;
  };
  text: string;
  writingAction?: "reviewing" | "generating";
  questions?: CreationQuestion[];
  canvasGoal?: "script" | "script_assets";
  nodeId?: string;
  href?: string;
  executionId?: string;
  exportTaskId?: string;
  openingProjectId?: string;
  exportAfterVideo?: boolean;
  deliveryId?: string;
  delivery?: import("./director-delivery").DeliveryReceipt;
  assetPlanIds?: string[];
  imageQuery?: { names?: string[]; kinds?: string[] };
  /** 资产提取 Agent 的只读方案。存在时仅展示方案，不代表已建档或扣费。 */
  decisions?: AssetDecision[];
  decisionSummary?: string;
  intent?: CreationIntent;
  pending?: CreationIntent;
  prepareVideo?: boolean;
  museRetry?: boolean;
  offerMusePerformance?: boolean;
  musePropKey?: string;
  museSourceVersion?: number;
  museStatus?: boolean;
  musePerformance?: import("./muse-performance").MusePerformancePreview;
  musePilot?: Array<{
    seconds: number;
    shots: Array<{
      id: string;
      mode: string;
      prompt: string;
      directorMs: number;
      generationMs: number;
      editMs: number;
    }>;
  }>;
  episodeImages?: { name: string; image: string; purpose: string }[];
  episodeBoard?: {
    projectId: string;
    revisionId: string;
    episode: number;
    /** 当前视频委托实际覆盖的场次。缺省表示整集。 */
    sceneIds?: string[];
  };
  /** 本集还缺参考图，由目标接着建档、核价。 */
  needsImages?: number;
  /** 导入即梦画布的卡片。进度由画板接口读取，不写进回执。 */
  jimengImport?: { projectId: string; episode: number };
  series?: {
    id: string;
    status: string;
    total: number;
    completed: number;
    credits: number;
    assetDecisions?: AssetDecision[];
    assetPlanSummary?: string;
    reextracting?: boolean;
    missingPropImages?: { id: string; name: string }[];
    episodes: Array<{
      episode: number;
      status: string;
      detail?: string;
      href?: string;
      download?: string;
      shots?: CreationShotReceipt[];
      projectId?: string;
      stage?: CreationStage;
      sceneCount?: number;
      checked?: number;
      retries?: number;
      repairRounds?: number;
      warnings?: string[];
      credits?: number;
      spent?: number;
      reserved?: number;
      parked?: boolean;
    }>;
  };
  suggestions?: Array<
    { label: string } & ({ message: string } | { href: string })
  >;
};

export type TaskMessage = {
  id: string;
  mode: "ask" | "supplement";
  message: string;
  state:
    | "queued"
    | "answering"
    | "answered"
    | "received"
    | "included"
    | "unused"
    | "unknown"
    | "failed";
  text: string;
};

export type CreationTurn = {
  during?: { storyboardEpisode?: number };
  messages?: TaskMessage[];
  writingAction?: keyof typeof writingRequestMessages;
  role?: "director";
  id: string;
  message: string;
  choiceReply?: ChoiceReply;
  topicAction?: import("./creation-research").TopicAction;
  clipSelection?: import("./segment-planning").ClipSelection;
  choicesExpired?: boolean;
  /** 续答失败时保留实际发送的短指令，编辑时还原完整问题。 */
  retryMessage?: string;
  proposalTurnId?: string;
  proposalNumber?: number;
  proposalAngle?: import("./story-proposal").StoryAngle;
  status: "queued" | "processing" | "ready" | "failed";
  longRunning?: boolean;
  elapsedSeconds?: number;
  elapsedMinutes?: number;
  attemptSeconds?: number;
  storyboardEpisode?: number;
  activity?: string;
  receipt?: CreationReceipt;
  /** 与项目助手共用的主导演计划，便于创作 Agent 展示当前阶段和确认门禁。 */
  director?: DirectorSession;
};

export type CreationNode = {
  id: string;
  title: string;
  type: "script" | "asset" | "storyboard" | "video" | "export";
  detail?: string;
  href?: string;
  image?: string;
  imageStatus?: string;
  assetKind?: string;
  originalAsset?: boolean;
  clips?: Array<{ order: number; url: string }>;
  episode?: number;
  dependsOn?: string[];
};

export type ProductionBatches = {
  sourceId: string;
  title: string;
  total: number;
  credits: number;
  quote?: string;
  missingProps: number;
  batches: Array<{
    workspaceId: string;
    first: number;
    last: number;
    credits: number;
    status: string;
    completed: number;
  }>;
};

export type FullScript = {
  workspaceId: string;
  title: string;
  total: number;
  episodeTitles?: string[];
  finalVersion?: number;
  finalRunId?: string;
};

export function fullScriptHref(workspaceId: string) {
  return `/screenplays/${encodeURIComponent(workspaceId)}?stage=script&view=full`;
}

export const writingRequestMessages = {
  adopt_script: "确认本版定稿",
  optimize_script: "按导演建议优化并复审",
  confirm_brief:
    "确认当前故事需求，在已有文字预算内审核并自动写到终审，保留已有正文。",
  recover_review:
    "请创作 Agent 核验并恢复当前稿已返回的审核报告，不发起新调用。",
  final_review: "请创作 Agent 在已有预算内对当前正文进行全剧终审。",
  reuse_script:
    "请创作 Agent 核验已返回的正文，保存为新版并复审，保留原稿，不重新调用模型改写。",
  retry_script:
    "请创作 Agent 从当前正文按审核意见和上限重新修订，校验通过后保存为新版并复审，在现有文字预算内继续单集剧本。",
  allow_retry: "我了解可能重复计费。请创作 Agent 重试这一步并接着写。",
  stop_unknown: "请创作 Agent 保留上次调用记录并停止写作。",
  ask: "请创作 Agent 按当前审核列出待定问题和选项，由我决定。只提问，不改稿。",
  repair:
    "请创作 Agent 按当前审核和我已提交的选择生成修订候选并复审，保留原稿。",
  recheck: "请创作 Agent 重新审核当前骨架修订候选，保留原稿。",
  adopt: "采用当前复审通过的骨架候选，请创作 Agent 继续完成单集剧本。",
  recheck_pictures:
    "请只重新核对本集画面，用 1 次文字调用，不改稿，不重做其他审核。",
  write_episode: "请只写所选这一集，保留前集和待核对意见。",
  resume: "请创作 Agent 在现有文字预算内继续完成单集剧本。",
  fix: "请按审核意见自动修好这一稿，复审后继续写作。",
  review_again: "请重新审核这一稿，通过后继续写作。",
  use_script: "就用这一版正文，去拆分镜。",
} as const;

/** 停下时的可选操作。第一项是推荐操作，没有 request 时用 href 打开对应页面。 */
export type AgentWritingOption = {
  label: string;
  hint: string;
  request?: AgentWritingRequest;
  href?: string;
  /** 直接替作者发送的一句话，由固定规则识别。 */
  message?: string;
};

export type AgentWritingRequest = {
  episode?: number;
  finalReviewId?: string;
  reportId?: string;
  scriptRecovery?: "reuse" | "rewrite";
  action: keyof typeof writingRequestMessages;
  jobId?: string;
  runId: string;
  workspaceId: string;
  version: number;
  revisionId?: string;
  reviewId?: string;
  choiceId?: string;
  candidateId?: string;
  candidateReviewId?: string;
};

export type WorkState = {
  episode: number;
  total: number;
  stage: import("@/services/director/episode-next").EpisodeStage;
  /** 还没有参考图的人物、场景和道具。 */
  missing?: string[];
};

export type EpisodeRow = Pick<WorkState, "episode" | "stage"> & {
  title: string;
  href: string;
  /** 仅用于展示本集审核状态，不作为制作或计费授权。 */
  scriptReview?: ReturnType<
    typeof import("./screenplay/desk").episodeScriptReview
  >;
  /** 已经有正文。 */
  written?: boolean;
  /** 还缺几张参考图。 */
  missing?: number;
  film?: { url?: string; changed: boolean };
  /** 已经开拍时，片段在哪看，存在哪个项目。 */
  video?: string;
  projectId?: string;
};

export type AgentWritingNotice = {
  /** 已保存的成果和查看入口。先给成果，再给下一步。 */
  saved?: { text: string; link: string; href: string };
  /** 自动写作停下的原因，只读任务记录。 */
  stopReason?: string;
  /** 普通续写时由服务端给出的下一步，例如“生成正文”。 */
  nextOperation?: string;
  handoff?: {
    episode: number;
    total: number;
    confirmed: boolean;
    adoptedCount: number;
    summary: string;
    highlights?: string[];
    advice?: { scene: number; quote: string; problem: string; fix: string };
    adopt?: AgentWritingRequest;
    optimize?: AgentWritingRequest;
    optimizeBlocked?: string;
    blocked?: string;
    next?: string;
    report?: string;
  };
  /** 由本版审核或在途任务提供。提交时沿用绑定版本的 resume 请求。 */
  scriptSupplement?: boolean;
  scriptReceipt?: "reuse" | "rewrite";
  continueStage?: string;
  retryReview?: string;
  draftRepair?: string;
  stage?: "requirements" | "skeleton" | "plan" | "script" | "review";
  title: string;
  text: string;
  running?: boolean;
  request?: AgentWritingRequest;
  /** 没有 request 时第一项是主按钮，其余是备选。 */
  options?: AgentWritingOption[];
  /** 已有分镜时按产物给的下一步。交稿卡还在时单独显示，其余情况直接替换进度卡。 */
  production?: Pick<
    AgentWritingNotice,
    "title" | "text" | "options" | "running" | "quote"
  >;
  /** 有报价等作者同意，明细在对话里。 */
  quote?: true;
  /** 当前一集做到哪，页面进度线用。 */
  work?: WorkState;
  /** 多集作品每一集做到哪。 */
  episodes?: EpisodeRow[];
  /** 已经交代了要做到哪，正在做或等作者处理。 */
  making?: boolean;
  /** 先给 options 里的按钮，改写正文的 request 放在后面。 */
  optionsFirst?: boolean;
  askAgain?: AgentWritingRequest;
  selection?: string;
  issues?: { label: string; message: string; suggestion?: string }[];
  changes?: { before: string; after: string; reason: string }[];
  scriptStale?: boolean;
  stop?: AgentWritingRequest;
  call?: { model: string; submittedAt: string; budgetUnits: number };
};

export type CreationConversation = {
  currentScript?: {
    highlight?: { scene: number; quote: string; reason: string };
    text: string;
    version: number;
    state: ReturnType<typeof import("./screenplay/contracts").scriptStatus>;
    seconds: number;
    silent: boolean;
    /** 本集已有分镜，不再推荐拆分镜。 */
    boarded?: boolean;
  };
  production?: import("./director-production").ProductionState;
  writingNotice?: AgentWritingNotice;
  /** 当前画布按入库稿复核的略过档案。null 表示暂时无法筛选，空数组表示均保留。 */
  canvasSkippedAssetIds?: string[] | null;
  canvasDraft?: { turnId: string; key: string; title: string; assets: number };
  fullScript?: FullScript;
  productionBatches?: ProductionBatches;
  run: CreationRun | null;
  turns: CreationTurn[];
  sessions?: { id: string; label: string }[];
  busyElsewhere?: boolean;
  nodes: CreationNode[];
  projects: {
    id: string;
    thread: string;
    title: string;
    episodeCount: number;
    ready: boolean;
  }[];
  series?: CreationReceipt;
};

/** Current-task progress questions need persisted counts instead of historical discussion context. */
export function isScreenplayProgressQuestion(content: string) {
  const message = content.normalize("NFKC").replace(/\s+/gu, "").trim();
  if (!message) return false;
  if (
    /^(?:好了吗|现在好了吗|完成了吗|写完了吗|任务完成了吗|当前进度(?:如何|怎么样)?|现在(?:的)?(?:进度|状态)(?:如何|怎么样)?)[？?。！!]?$/u.test(
      message
    )
  )
    return true;
  return (
    /(?:剧本|正文|稿件|全剧)/u.test(message) &&
    /(?:在写|正在写|还在写|写到第几集|写完|写好|完成|定稿|保存|进度|几集|多少集)/u.test(
      message
    ) &&
    /(?:吗|么|呢|没有|没|[？?]|现在|已经|当前|还|已)/u.test(message)
  );
}

export function screenplayAuthorAction(message: string) {
  const text = message.trim();
  if (
    /^(?:确认|确认并继续|确认故事需求|我已经确认了|我确认)[。！!]?$/u.test(text)
  )
    return "confirm";
  if (/^生成故事骨架[。！!]?$/u.test(text)) return "skeleton";
}

export function screenplayProgressReceipt(
  run: CreationRun,
  savedOverride?: number
): CreationReceipt {
  const total = run.brief.episodeCount;
  const rawSaved =
    savedOverride ?? run.completedEpisodes ?? run.result?.episodes.length ?? 0;
  const saved = Number.isFinite(rawSaved) ? Math.max(0, rawSaved) : 0;
  const count = `已保存 ${saved}/${total} 集正文。`;
  switch (run.status) {
    case "queued":
      return { text: `剧本任务已排队，${count} 请等候后台接手。` };
    case "writing":
    case "saving":
      return { text: `剧本任务正在处理，${count}` };
    case "ready":
      return {
        text: run.serialProgress
          ? `${run.serialProgress} ${count}`
          : saved >= total
            ? run.serialReview
              ? `全剧 ${total} 集正文已保存，候选稿已完成逐集审读，${count}`
              : `全剧 ${total} 集正文已保存，当前候选稿尚无完整审读记录，${count}`
            : `当前剧本任务已结束，${count}`,
      };
    case "failed":
      return {
        text:
          `当前剧本任务已失败，${count}` +
          (saved === 0
            ? "历史讨论稿没有写入当前剧本任务，不能计作已保存正文。"
            : "") +
          (run.retry
            ? "可点击“继续剧本创作”从已保存进度恢复。"
            : "请刷新任务状态后再决定下一步。"),
      };
    case "stopped":
      return { text: `剧本任务已停止，${count}` };
    default:
      return { text: `暂时无法确认剧本任务状态，${count} 请刷新任务状态。` };
  }
}

const chineseEpisodes = [
  "",
  "一",
  "二",
  "三",
  "四",
  "五",
  "六",
  "七",
  "八",
  "九",
  "十",
];

const episodeReference =
  /(?:第\s*)?(\d{1,3}|[一二两三四五六七八九十]{1,3})\s*集/gu;
export const sharedImagesMessage =
  "只为提取方案保留的共享资产核算补图费用，人物使用四栏图";

export const reextractSeriesMessage = "重新提取资产并核价";

export function seriesConfirmation(message: string) {
  return message
    .normalize("NFKC")
    .trim()
    .match(
      /^确认全剧制作(?:\s*(?:预算|上限)?\s*(\d{1,5})\s*(?:个)?积分)?[。!]?$/u
    );
}

export function episodeNumber(value: string) {
  if (/^\d+$/u.test(value)) return Number(value);
  if (value === "两") return 2;
  const parts = value.split("十");
  if (parts.length === 1) {
    const number = chineseEpisodes.indexOf(value);
    return number > 0 ? number : undefined;
  }
  if (parts.length === 2) {
    const leading = parts[0] ? chineseEpisodes.indexOf(parts[0]) : 1;
    const trailing = chineseEpisodes.indexOf(parts[1]);
    if (leading > 0 && trailing >= 0) return leading * 10 + trailing;
  }
}

/** 作者说的总集数，例如“写两集”“分为上下两集”。“第 2 集”“前两集”“一集 90 秒”都不算。 */
export function askedEpisodeCount(message: string) {
  const text = message
    .normalize("NFKC")
    .replace(/\s+/gu, "")
    .replace(/上下(?=[两二2]集)|上中下(?=[三3]集)/gu, "");
  const counts = new Set<number>();
  for (const found of text.matchAll(
    /(\d{1,3}|[一二两三四五六七八九十]{1,3})集/gu
  )) {
    const before = text.slice(Math.max(0, found.index - 4), found.index);
    const count = episodeNumber(found[1]);
    if (
      !count ||
      count > 20 ||
      /[第前后头每几再下上这那到至~–—-]$|最后$|[不别甭]/u.test(before)
    )
      continue;
    // “一集大概 90 秒”说的是每集时长，只有明确说写一集才算总数。
    if (
      count === 1 &&
      !/(?:写|做|拍|共|只要?|就|改成|改为|总共)$/u.test(before)
    )
      continue;
    counts.add(count);
  }
  return counts.size === 1 ? [...counts][0] : undefined;
}

/** 只接明确要求写完多集正文的祈使句。单集、询问、规划和成片均留在原入口。 */
export function serialEpisodeCount(content: string) {
  const normalized = content.normalize("NFKC").replace(/\s+/gu, "");
  const clauses = normalized
    .replace(/^(?:可以|好的?),/u, "")
    .split(/[,;。!]+/u)
    .filter(Boolean);
  if (
    clauses.length > 1 &&
    /^(?:请|你)?先(?:搜索|查一下|联网检索)(?:受众|观众|市场|实际|的|喜好|偏好|吧)*$/u.test(
      clauses[0]
    )
  )
    clauses.shift();
  const [message, ...qualifiers] = clauses;
  if (!message || !/写|创作|完成|生成/u.test(message)) return;
  // 附带的审核及受众要求送给主 Agent，疑问、暂缓或混合制作指令留给对话处理。
  if (qualifiers.length) {
    const followup = qualifiers.join("，");
    if (
      /[?吗么]|是否|能否|可不可以|多久|大纲|如果|假如|讨论|暂停|停止|取消|别写|先别|暂不|先不|不(?:要|用|许)?写|等我|等确认|先等|只写|先审|第.{0,3}集|[0-9一二三四五六七八九十两]集|视频(?!号)|分镜|生图|报价|预算|拍摄|成片|制作|发布|导出/u.test(
        followup
      )
    )
      return;
    const requirement =
      /审读|审核|复审|自检|检查|修复|修订|完善|返修|修改|搜索|喜好|偏好|剧情|冲突|家长里短|[sS]级|中老年|视频号|女频|下沉|家庭伦理|法律|流程/u;
    if (qualifiers.some((q) => !requirement.test(q))) return;
  }
  const command = message.replace(
    /^(?:请)?(?:让|盯着|交给)(?:创作|主|编剧)(?:agent|智能体)/iu,
    ""
  );
  const match = command.match(
    /^(?:可以|好的?)?(?:请|帮我)?(?:现在|直接)?(?:开始|继续)?(?:把|将)?(?:写完|写|创作完|创作|完成|生成)?(\d{1,3}|[一二两三四五六七八九十]{1,3})集(?:全部|都)?(?:写完|创作完|创作|写|完成|生成)?(?:的)?(?:完整|全部)?(?:剧本|脚本|正文)(?:全部|都)?(?:写完|创作完|完成|创作)?(?:吧)?$/u
  );
  if (!match || !/写|创作|完成|生成/u.test(command)) return;
  const count = episodeNumber(match[1]);
  return count && count > 1 ? count : undefined;
}

export function directorEpisode(message: string) {
  const matches = [...message.normalize("NFKC").matchAll(episodeReference)];
  if (matches.length === 1 && matches[0][0].startsWith("第"))
    return episodeNumber(matches[0][1]);
}

/** 拆集指令中的原稿集号与目标集号分开，多个来源时保留全剧上下文。 */
export function splitSourceEpisode(message: string) {
  const sources = [
    ...message
      .normalize("NFKC")
      .matchAll(
        /(?:将|把)\s*(?:现有|当前|原稿|原来)?(?:的)?\s*第\s*(\d{1,3}|[一二两三四五六七八九十]{1,3})\s*集(?:的)?(?:素材|内容|原稿|剧本|正文)?\s*(?:拆分|拆成|拆为|拆开)/gu
      ),
  ];
  if (sources.length === 1) return episodeNumber(sources[0][1]);
}

// 下一步不需要作者选择时，按钮一律叫“继续”（文档 A18 第 3 条）。
const continueActions: readonly AgentWritingRequest["action"][] = [
  "resume",
  "reuse_script",
  "retry_script",
  "repair",
  "recheck",
  "recover_review",
  "final_review",
];
export const continuesWriting = (request: AgentWritingRequest) =>
  continueActions.includes(request.action);

export const READTHROUGH_RETRY = "画面和声音";
/** 按钮旁说明这次“继续”具体做什么、用几次文字调用。 */
export function writingNextStep(
  notice: AgentWritingNotice,
  request: AgentWritingRequest
): string | undefined {
  if (!continuesWriting(request)) return undefined;
  const step = (action: string, calls?: string) =>
    `接下来${action}。${calls ?? "按已有文字额度进行，文字模型可能计费"}。`;
  switch (request.action) {
    case "recover_review":
      return step("保存已返回的审核报告", "不使用文字调用");
    case "final_review":
      return step("检查全剧", "用 1 次文字调用");
    case "reuse_script":
      return step("保存已返回的正文，再自动复审", "复审用 1 次文字调用");
    case "retry_script":
      return step("按审核意见修订正文，再自动复审", "各用 1 次文字调用");
    case "repair":
      return step("生成修改稿，再自动复审，原稿保留", "各用 1 次文字调用");
    case "recheck":
      return step("复审修改稿", "用 1 次文字调用");
  }
  if (request.scriptRecovery === "reuse")
    return step("保存已有正文，再审核", "审核用 1 次文字调用");
  if (request.scriptRecovery === "rewrite")
    return step("重写本集正文，再审核", "各用 1 次文字调用");
  if (notice.scriptSupplement)
    return step(
      (notice.retryReview ? "重试" : "") + "补评正文，不改稿，再继续写作",
      "补评用 1 次文字调用，读演另计"
    );
  if (notice.continueStage) return step("写" + notice.continueStage);
  if (notice.draftRepair)
    return step(notice.draftRepair + "，再自动复审", "各用 1 次文字调用");
  if (notice.retryReview === READTHROUGH_RETRY)
    return step("补上没做成的检查，再往下写", "最多用 4 次文字调用");
  if (notice.retryReview)
    return step("重新审核" + notice.retryReview, "用 1 次文字调用");
  if (request.jobId && !request.reviewId)
    return step("恢复审核报告，再继续写作", "恢复不使用文字调用");
  if (request.reviewId)
    return step(
      (request.candidateId ? "按复审意见修订骨架" : "修订骨架") +
        "，再自动复审",
      "各用 1 次文字调用"
    );
  return step(notice.nextOperation ?? "接着写剧本");
}

export const requestLabels = {
  adopt_script: ["确认本版定稿", "正在确认本版定稿…"],
  optimize_script: ["按导演建议优化并复审", "正在优化并复审…"],
  confirm_brief: ["按这版写到终审", "正在确认需求并启动写作…"],
  recover_review: ["恢复已返回的审核报告", "正在核验并恢复审核报告…"],
  final_review: ["开始全剧终审", "正在提交全剧终审…"],
  reuse_script: ["保存已返回的正文并复审", "正在提交已返回的正文…"],
  retry_script: ["按上限重修正文并继续", "正在提交正文修订…"],
  allow_retry: ["允许重试并接着写", "正在重试…"],
  stop_unknown: ["保留记录并停止", "正在停止写作…"],
  ask: ["让创作 Agent 提问", "正在请创作 Agent 提问…"],
  repair: ["生成修订候选并复审", "正在提交修订与复审…"],
  adopt: ["采用候选并继续剧本", "正在采用候选并继续…"],
  recheck: ["重新复审候选", "正在提交复审…"],
  recheck_pictures: ["重新核对本集画面", "正在提交画面复核…"],
  write_episode: ["只写这一集", "正在提交本集写作…"],
  resume: ["继续完成单集剧本", "正在接续剧本…"],
  fix: ["自动修好并继续", "正在提交修改…"],
  review_again: ["重新审核并继续", "正在提交审核…"],
  use_script: ["就用这一版，去拆分镜", "正在采用这一版…"],
};
