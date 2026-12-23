import type { CreationStage } from "./creation-production";
import type { SeriesVideoSource } from "./assistant-execution";
import type { CreationRun } from "./creation-agent";
import type { AssetDecision } from "./assets/importance";
import type { DirectorSession } from "./director";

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
  text: string;
  nodeId?: string;
  href?: string;
  executionId?: string;
  exportTaskId?: string;
  exportAfterVideo?: boolean;
  assetPlanIds?: string[];
  /** 资产提取 Agent 的只读方案。存在时仅展示方案，不代表已建档或扣费。 */
  decisions?: AssetDecision[];
  decisionSummary?: string;
  intent?: CreationIntent;
  pending?: CreationIntent;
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

export type CreationTurn = {
  id: string;
  message: string;
  status: "queued" | "processing" | "ready" | "failed";
  longRunning?: boolean;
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

export type CreationConversation = {
  fullScript?: { workspaceId: string; title: string; total: number };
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
const episodeSelection =
  /^(?:第\s*)?(?:\d{1,3}|[一二两三四五六七八九十]{1,3})\s*集[。！!]?$/u;

const productionProblem =
  /失败|出错|报错|卡住|受阻|有问题|没通过|未通过|没成功|没动静|没反应|异常|无法|不动了|哪里错|排查/u;
const scriptRewrite =
  /(?:重新|重写|重做|再)(?:创作|生成|写|做)(?:一下|一版|一次)?(?:当前|这个|本)?(?:的)?(?:剧本|脚本)|(?:剧本|脚本)(?:重新|重写|重做|再)(?:创作|生成|写|做)/u;
const question =
  /查看|看一下|看下|看看|请问|能否|能不能|是不是|可否|可不可以|是否|有没有|已经生成|已生成|生成了|生成的|完成了|有哪些|几个|几段|几条|多久|多少|怎么|为什么|如何|建议|推荐|下一步|[？?]|吗[。！!]?$/u;

/**
 * 剧本入口只负责把用户带入正式剧本工作区。
 * 带有视频、成片或分镜制作目标的消息仍由原有制作解析处理。
 */
export function isScreenplayWorkspaceRequest(content: string) {
  const message = content.normalize("NFKC").trim();
  if (!message || question.test(message)) return false;
  if (/视频|成片|MP4|分镜|故事板|资产|参考图|出图|导出|剪辑/u.test(message))
    return false;
  return /剧本撰写|完整剧本|剧本工作区|只(?:写|做|生成|创作)(?:一部|完整)?(?:第\s*[\d一二三四五六七八九十]+\s*集)?(?:剧本|脚本)|(?:先|仅仅?)写(?:一部|完整)?(?:第\s*[\d一二三四五六七八九十]+\s*集)?(?:剧本|脚本)|(?:帮我)?(?:写|创作)(?:一部|一个)?短剧剧本/u.test(
    message
  );
}

/** 现有剧本工作区的阶段导航也由主 Agent 统一识别，避免重新创建作品。 */
export function screenplayStageRequest(
  content: string
): ScreenplayStage | undefined {
  const message = content.normalize("NFKC").trim();
  if (
    !message ||
    /视频|成片|MP4|分镜|故事板|资产|参考图|出图|导出|剪辑/u.test(message)
  )
    return;
  const navigation =
    /打开|进入|查看|跳到|前往|填写|编辑|继续|处理|审核|下载|定位/u.test(
      message
    );
  if (
    !navigation &&
    !/^故事需求$|^骨架(?:与|和)?人物$|^全剧规划$|^分集写作$|^审阅与下载$/u.test(
      message
    )
  )
    return;
  if (/故事需求/u.test(message)) return "requirements";
  if (/骨架(?:与|和)?人物/u.test(message)) return "skeleton";
  if (/全剧规划/u.test(message)) return "plan";
  if (/分集(?:写作|习作)|正文/u.test(message)) return "script";
  if (/审阅|下载/u.test(message)) return "review";
}

export function declinedCreationAction(message: string) {
  return /不要|先别|别(?:再|做|生成|制作|继续|停|把|给|开始|导出|合成|确认|提交)|暂不|不(?:做|生成|确认|制作|继续|同意|想|用|需要|允许|开始|必|导出|合成|提交)|禁止|无需/u.test(
    message
  );
}

/** 讨论只返回建议。模型回复不能反过来成为执行、修改或确认指令。 */
export function isCreationDiscussion(message: string) {
  if (productionProblem.test(message) || /进度|状态|积分|预算/u.test(message))
    return false;
  return (
    /讨论|聊聊|商量|给点创作建议|你觉得|你怎么看/u.test(message) ||
    (question.test(message) &&
      /故事|设定|题材|人设|主角|人物|角色|台词|反转|情节|剧情|冲突|动机|结局|节奏|画风|风格|镜头语言/u.test(
        message
      ))
  );
}

export function isAssetExtractionPlanRequest(message: string) {
  const normalized = message.normalize("NFKC").trim();
  return (
    /(?:资产提取|提取资产|关键资产|值得提取|提取方案|美术资产).*(?:分析|看看|哪些|什么|方案|建议|先提取)/u.test(
      normalized
    ) ||
    /(?:哪些|什么)(?:资产|.*资产).*提取|资产.*值得提取/u.test(normalized) ||
    /(?:精简|筛选|去掉多余的?|减少)(?:一下)?(?:全剧)?资产|资产(?:是不是)?太多/u.test(
      normalized
    ) ||
    /(?:先|请|帮我)?提取(?:一下)?(?:关键|主要|可复用)?资产/u.test(normalized)
  );
}

export function isAssetImageGenerationRequest(message: string) {
  const normalized = message.normalize("NFKC");
  return (
    /(?:生成|制作|画|出|补齐).*(?:资产|主图|参考图|角色图|场景图)/u.test(
      normalized
    ) || /资产.*(?:出图|生图|主图)/u.test(normalized)
  );
}

export const reextractSeriesMessage = "重新提取资产并核价";

export function seriesConfirmation(message: string) {
  return message
    .normalize("NFKC")
    .trim()
    .match(
      /^确认全剧制作(?:\s*(?:预算|上限)?\s*(\d{1,5})\s*(?:个)?积分)?[。!]?$/u
    );
}

function episodeNumber(value: string) {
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

export function resolveCreationIntent(
  content: string,
  previous?: CreationIntent,
  pending?: CreationIntent
): CreationIntent | undefined {
  const message = content.normalize("NFKC").trim();
  const edit = content
    .trim()
    .match(
      /^(?:请|帮我)?(?:把)?第\s*(\d{1,3})\s*集(?:分镜|故事板)\s*[,，、]?\s*(?:的)?第\s*(\d{1,3})\s*镜(?:的)?(台词|画面)(?:改为|改成|改作)[：:]?\s*(?:「([^」]+)」|“([^”]+)”|"([^"]+)"|(.+))$/u
    );
  if (edit && !(edit[7] && /(?:[?？]|吗[。！!]?)$/u.test(message)))
    return {
      command: "edit_storyboard",
      episode: Number(edit[1]),
      edit: {
        shot: Number(edit[2]),
        field: edit[3] === "台词" ? "dialogue" : "visual",
        value: (edit[4] ?? edit[5] ?? edit[6] ?? edit[7]).trim(),
      },
    };
  const episodes = [...message.matchAll(episodeReference)];
  const episode = episodes[0] ? episodeNumber(episodes[0][1]) : undefined;
  const screenplayStage = screenplayStageRequest(message);
  if (screenplayStage) return { command: "screenplay", screenplayStage };
  if (isScreenplayWorkspaceRequest(message)) return { command: "screenplay" };
  if (scriptRewrite.test(message)) {
    // 询问只读取当前任务，不应因为包含“重新生成”而启动新的创作任务。
    if (question.test(message))
      return { command: "status", ...(episode !== undefined && { episode }) };
    return {
      command: "rewrite_script",
      ...(episode !== undefined && { episode }),
    };
  }
  // 多个报价或小数不能截取末尾数字作为可用预算。
  const budgets = [
    ...message.matchAll(/([+-]?\d+(?:[.,]\d+)*)\s*(?:个)?积分/gu),
  ];
  const budget =
    budgets.length === 1 && /^\d{1,5}$/u.test(budgets[0][1])
      ? Number(budgets[0][1])
      : undefined;
  // 只有服务端当前待确认的计划能被确认。新计划不能从历史对话继承授权。
  const seriesConfirm = seriesConfirmation(message);
  if (pending?.command === "series") {
    if (seriesConfirm && pending.seriesId?.trim())
      return {
        ...pending,
        seriesAction: "confirm",
        ...(seriesConfirm[1] && { budget: Number(seriesConfirm[1]) }),
      };
    // 禁止后面的单集预算和集号补全逻辑把“继续”“10集”变成对整剧的授权。
    pending = undefined;
  }
  if (/^确认全剧制作/u.test(message) || declinedCreationAction(message)) return;

  const range = message.match(
    /(?:第\s*)?(\d{1,3}|[一二两三四五六七八九十]{1,3})\s*集?\s*(?:到|至|-|~|—)\s*(?:第\s*)?(\d{1,3}|[一二两三四五六七八九十]{1,3})\s*集/u
  );
  if (
    range &&
    (episodeNumber(range[1]) !== 1 ||
      message.replace(range[0], "").match(episodeReference))
  )
    return;
  const whole =
    /全剧|整剧|全流程|整个流程|整部剧|整套流程|所有集|全部集数|每集|逐集|全程自动/u.test(
      message
    );
  const output = /视频|成片|MP4/iu.test(message);
  // “第10集”是序号，“10集都做成片”是总量，不能把两个不连续的集号当范围。
  const quantity = episodes.length === 1 && !episodes[0][0].startsWith("第");
  const count = range
    ? episodeNumber(range[2])
    : quantity
      ? episode
      : undefined;
  const endToEnd =
    /从(?:创意|创作|故事|构思|剧本|脚本|零).*?(?:到|直至)(?:成片|交付|导出|视频|剪辑)|(?:自主|自动|全程|全部|完整|整个).*?(?:漫剧|短剧)制作/u.test(
      message
    ) ||
    (/(?:制作|生成|做成|做一部|创作|拍一部|交付|产出).*?漫剧/u.test(message) &&
      !/只(?:写|做)|漫剧(?:的)?(?:剧本|脚本|大纲|分镜|故事板|设定|方案)/u.test(
        message
      ));
  const series =
    !!range ||
    (endToEnd && (!episodes.length || quantity)) ||
    (whole && (output || /制作|进度|全流程|整个流程|状态/u.test(message))) ||
    (quantity && (output || /集(?:都|全部).*制作/u.test(message))) ||
    (output && /全部|所有/u.test(message) && !episodes.length);
  if (series) {
    if (
      question.test(message) ||
      // 故事里的挫折并非任务报错。明确创作漫剧时只核对制作相关的报错。
      (productionProblem.test(message) &&
        (!endToEnd ||
          /(?:制作|生成|出图|视频|导出|提交|审核|任务|成片)(?:时|又|一直|已)?(?:失败|异常|出错|报错|卡住|没通过)/u.test(
            message
          ))) ||
      isCreationDiscussion(message) ||
      /进度|状态|查询|哪个|哪些|剩余|还剩|几集|做到哪|好了没|做完了/u.test(
        message
      )
    )
      return { command: "series", seriesAction: "status" };
    if (
      /^(?:请|帮我)?(?:停止|暂停|取消)(?:全剧|整剧)(?:制作|视频制作|成片制作)?[。!]?$/u.test(
        message
      )
    )
      return { command: "series", seriesAction: "stop" };
    if (
      /^(?:请|帮我)?(?:继续|恢复|重试)(?:全剧|整剧)(?:制作|视频制作|成片制作)?[。!]?$/u.test(
        message
      )
    )
      return { command: "series", seriesAction: "resume" };
    if ((!range && episodes.length > 1) || /取消|停止|暂停/u.test(message))
      return;
    return {
      command: "series",
      seriesAction: "plan",
      ...(count !== undefined && { seriesCount: count }),
      ...(budget !== undefined && { budget }),
    };
  }
  if (episodes.length > 1 || (episodes.length && episode === undefined)) return;
  if (
    pending &&
    budget !== undefined &&
    /^(?:(?:确认|同意|预算|上限|用|最多)\s*)*\d{1,5}\s*(?:个)?积分[。！!]?$/u.test(
      message
    )
  ) {
    return { ...pending, budget };
  }
  if (
    pending &&
    pending.budget !== undefined &&
    /^(?:确认|同意|开始|可以|继续)[。！!]?$/u.test(message)
  )
    return pending;
  // 仅补全集号，不能把上一次对其他集的报价视为本次授权。
  if (pending && episodeSelection.test(message))
    return { command: pending.command, episode };
  if (
    /^(?:(?:请|帮我)\s*)?(?:停止|暂停|取消)(?:制作|任务|后续步骤)?[。！!]?$/u.test(
      message
    )
  )
    return { command: "stop" };
  if (
    /^(?:(?:请|帮我)\s*)?(?:重试|恢复|继续)(?:失败(?:任务|步骤)?|制作|任务)[。！!]?$/u.test(
      message
    )
  )
    return { command: "retry" };

  const videoOperation =
    /(?:做|生成|补齐|开始|制作|跑|渲染).*(?:视频|片段)|(?:视频|片段).*(?:生成|制作)/u.test(
      message
    );
  const view = /粗剪/u.test(message)
    ? "rough-cut"
    : /剩余|还剩|剩下|还缺|没完成|还有什么/u.test(message)
      ? "remaining"
      : /片段|分段/u.test(message)
        ? "segments"
        : undefined;
  const asking = question.test(message) || isCreationDiscussion(message);
  const issue = productionProblem.test(message);
  const requestsVideo =
    videoOperation &&
    /^(?:(?:请|帮我|给我|把|为|先|再|继续)\s*)*(?:生成|补齐|做|开始|制作|跑|渲染)(?!的|了|过)/u.test(
      message.replace(episodeReference, "").trimStart()
    );
  if (
    /进度|做到哪|怎么样了|状态/u.test(message) ||
    (episode !== undefined && isCreationDiscussion(message)) ||
    view === "rough-cut" ||
    (view && (!requestsVideo || asking)) ||
    (issue &&
      (previous ||
        episode !== undefined ||
        /制作|任务|视频|全剧|导出|分镜|资产|画板|审核/u.test(message))) ||
    (asking &&
      /制作|生成|视频|剪辑|推荐|建议|下一步|分镜|故事板|资产|参考图|角色图|场景图|合成|导出|成片/u.test(
        message
      ))
  )
    return {
      command: "status",
      episode: episode ?? (view || issue ? previous?.episode : undefined),
      ...(view && { view }),
    };
  if (
    /不要|先别|暂不|别生成|不生成|不做|(?:吗|多少|怎么|如何)[？?。]?$|[？?]$/u.test(
      message
    )
  )
    return;
  if (/合成|导出|剪辑成片|做成片/u.test(message))
    return { command: "export", episode, budget };
  if (videoOperation) return { command: "video", episode, budget };
  if (
    /(?:做|生成|补齐|提取|创建|画|制作).*?(?:资产|参考图|角色图|场景图)/u.test(
      message
    )
  )
    return { command: "assets", episode, budget };
  if (/资产.*(?:出图|生图|主图)/u.test(message))
    return { command: "assets", episode, budget };
  if (
    /分镜|故事板/u.test(message) &&
    !/改|修|重画|重做|替换|删|调整/u.test(message)
  )
    return { command: "storyboard", episode };
  if (episode !== undefined && episodeSelection.test(message)) {
    if (previous?.command === "storyboard")
      return { command: "storyboard", episode };
    if (previous?.command === "video" || previous?.command === "export")
      return { command: previous.command, episode };
    return { command: "status", episode };
  }
}
