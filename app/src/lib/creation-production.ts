import type { AssistantExecutionKind } from "./assistant-execution";
import type { CreationReceipt } from "./creation-conversation";

export type CreationStage =
  | AssistantExecutionKind
  | "script"
  | "storyboard"
  | "cast"
  | "audit"
  | "export"
  | "delivery";

// 阶段来自持久任务及镜头回执。界面和对话只解释已经发生的调度，不从文案反推执行权限。
export const specialists = {
  script: {
    role: "编剧与审稿",
    task: "逐集写稿，核对冲突、兑现和结尾承接",
    recovery: "打开剧本，核对当前稿及审核意见",
  },
  storyboard: {
    role: "分镜导演",
    task: "核对正文版本、镜头节奏和出场角色",
    recovery: "核对最新正文、导演分镜和手工锁",
  },
  cast: {
    role: "角色设计",
    task: "核对全剧共用的角色造型卡",
    recovery: "在资产中核对人物主图和生成回执",
  },
  prepare: {
    role: "制片统筹",
    task: "核对模型、制作范围和费用上限",
    recovery: "核对模型可用性和账户余额",
  },
  location: {
    role: "场景设计",
    task: "按地点准备可复用的场景参考",
    recovery: "检查场景参考与地点是否匹配",
  },
  image: {
    role: "美术",
    task: "按分镜和角色参考准备关键帧",
    recovery: "检查缺图镜头和角色、道具参考",
  },
  inspect: {
    role: "场记",
    task: "检查人物站位、道具和相邻画面连续性",
    recovery: "按问题镜号检查相邻画面，修正后重新核对",
  },
  repair: {
    role: "画面修复",
    task: "按场记意见修复问题镜头并复查",
    recovery: "检查修复结果，必要时手动换图后复查",
  },
  links: {
    role: "分镜导演",
    task: "核对前后镜头的画面衔接",
    recovery: "核对前后镜的动作与首尾帧",
  },
  video: {
    role: "视频导演",
    task: "按镜头参考和对白生成片段",
    recovery: "核对未完成镜头及原任务回执，避免重复提交",
  },
  audit: {
    role: "视听质检",
    task: "检查画幅、时长、黑屏、停帧和对白音轨",
    recovery: "查看问题镜头的画面、时长及声音，修正后复查",
  },
  export: {
    role: "剪辑与混音",
    task: "按当前时间线合成整集并检查输出文件",
    recovery: "核对时间线、缺失片段和导出回执",
  },
  delivery: {
    role: "成片复核",
    task: "核对整集文件与已检查片段",
    recovery: "核对成片文件和最新素材，重新检查后再交付",
  },
} satisfies Record<
  CreationStage,
  { role: string; task: string; recovery: string }
>;

export function productionAdvice(receipt: CreationReceipt): string {
  const series = receipt.series;
  if (!series) return "";
  const { episodes, status } = series;
  const remaining = episodes.filter((e) => !e.download);
  const parked = remaining.filter((e) => e.parked);
  const active = remaining.find((e) => !e.parked);
  const episode = active ?? parked[0];
  const agent = episode?.stage && specialists[episode.stage];
  const subject = episode ? `第 ${episode.episode} 集` : "";
  switch (status) {
    case "waiting_script":
      return "编剧和审稿完成后，分镜导演会接手核对各集。";
    case "planning":
      return "正在核对可复用的素材和待制作镜头，计划就绪后可查看费用上限。";
    case "awaiting_confirmation":
      return "核对集数、模型和积分上限后确认。制作期间可以停止后续提交。";
    case "running":
      return [
        parked.length
          ? `第 ${parked.map((e) => e.episode).join("、")} 集待处理，其他集继续制作。`
          : "",
        active && agent ? `${subject} · ${agent.role}正在${agent.task}。` : "",
      ]
        .filter(Boolean)
        .join("");
    case "stopping":
      return "请等待已提交任务返回，期间无需重复停止。";
    case "blocked":
    case "failed":
      return agent
        ? `${subject} · ${agent.role}建议先${agent.recovery}，再继续制作。`
        : "请先处理提示中的问题，再继续制作并核对新计划。";
    case "stopped":
      return "继续制作会重新核对计划与费用，保留已完成的素材。";
    case "completed":
      return "可逐集下载。发布前请回看表演、口型、发音和剧情衔接。";
    default:
      return "状态暂未确认，请刷新制作进度。";
  }
}
