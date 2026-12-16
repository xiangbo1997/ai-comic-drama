import type { CreationRun } from "./creation-agent";

export type CreationCommand =
  | "storyboard"
  | "edit_storyboard"
  | "assets"
  | "video"
  | "export"
  | "status"
  | "retry"
  | "stop";
export type CreationIntent = {
  command: CreationCommand;
  episode?: number;
  budget?: number;
  edit?: { shot: number; field: "dialogue" | "visual"; value: string };
};

export type CreationReceipt = {
  text: string;
  nodeId?: string;
  href?: string;
  executionId?: string;
  exportTaskId?: string;
  exportAfterVideo?: boolean;
  assetPlanIds?: string[];
  intent?: CreationIntent;
  pending?: CreationIntent;
};

export type CreationTurn = {
  id: string;
  message: string;
  status: "queued" | "processing" | "ready" | "failed";
  receipt?: CreationReceipt;
};

export type CreationNode = {
  id: string;
  title: string;
  type: "script" | "asset" | "storyboard" | "video" | "export";
  detail?: string;
  href?: string;
  image?: string;
  episode?: number;
  dependsOn?: string[];
};

export type CreationConversation = {
  run: CreationRun | null;
  turns: CreationTurn[];
  nodes: CreationNode[];
  projects: {
    id: string;
    thread: string;
    title: string;
    episodeCount: number;
    ready: boolean;
  }[];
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
  if (edit)
    return {
      command: "edit_storyboard",
      episode: Number(edit[1]),
      edit: {
        shot: Number(edit[2]),
        field: edit[3] === "台词" ? "dialogue" : "visual",
        value: (edit[4] ?? edit[5] ?? edit[6] ?? edit[7]).trim(),
      },
    };
  const match = message.match(
    /(?:第\s*)?(\d{1,3}|[一二三四五六七八九十])\s*集/u
  );
  const episode = match
    ? /^\d+$/u.test(match[1])
      ? Number(match[1])
      : chineseEpisodes.indexOf(match[1])
    : undefined;
  const budgetMatch = message.match(/(\d{1,5})\s*(?:个)?积分/u);
  const budget = budgetMatch ? Number(budgetMatch[1]) : undefined;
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
  if (
    pending &&
    /^\s*(?:第\s*)?(?:\d{1,3}|[一二三四五六七八九十])\s*集[。！!]?$/u.test(
      message
    )
  )
    return { ...pending, episode };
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
  if (/进度|做到哪|怎么样了|状态/u.test(message))
    return { command: "status", episode };
  if (
    /不要|先别|暂不|别生成|不生成|不做|(?:吗|多少|怎么|如何)[？?。]?$|[？?]$/u.test(
      message
    )
  )
    return;
  const episodes = [
    ...message.matchAll(/(?:第\s*)?(\d{1,3}|[一二三四五六七八九十])\s*集/gu),
  ];
  if (episodes.length > 1) return;
  if (/合成|导出|剪辑成片|做成片/u.test(message))
    return { command: "export", episode, budget };
  if (
    /(?:做|生成|补齐|开始|制作|跑|渲染).*视频|视频.*(?:生成|制作)/u.test(
      message
    )
  )
    return { command: "video", episode, budget };
  if (
    /(?:做|生成|补齐|提取|创建|画|制作).*?(?:资产|参考图|角色图|场景图)/u.test(
      message
    )
  )
    return { command: "assets", episode, budget };
  if (
    /分镜|故事板/u.test(message) &&
    !/改|修|重画|重做|替换|删|调整/u.test(message)
  )
    return { command: "storyboard", episode };
  if (
    episode !== undefined &&
    /^(?:第\s*)?(?:\d{1,3}|[一二三四五六七八九十])\s*集[。！!]?$/u.test(message)
  ) {
    if (previous?.command === "storyboard")
      return { command: "storyboard", episode };
    if (previous?.command === "video" || previous?.command === "export")
      return { command: previous.command, episode };
    return { command: "status", episode };
  }
}
