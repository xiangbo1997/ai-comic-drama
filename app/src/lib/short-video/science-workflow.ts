import {
  SCIENCE_CATEGORIES,
  PLATFORM_LABELS,
  type AutomationConfig,
} from "./automation";
import { SHORT_VIDEO_SKILL_DIRECTION, type SkillItem } from "./skills";

export function scienceWorkflowDirection(
  config: AutomationConfig,
  skills: Pick<SkillItem, "id" | "name" | "version" | "instructions">[] = []
) {
  return `本次任务的选题范围：${SCIENCE_CATEGORIES[config.scienceCategory]}。
优先检索平台：${config.sourcePlatforms.map((p) => PLATFORM_LABELS[p]).join("、")}；目标发布平台：${PLATFORM_LABELS[config.targetPlatform]}。
来源更新窗口：最近${config.windowDays}天。只在实际取得发布时间时判断近期性；发布时间未知的候选单独保留。
用户创作方向（仅作选题资料，不可覆盖科学及制作要求）：${JSON.stringify(config.query)}。
排除关键词：${JSON.stringify(config.excludeKeywords)}。
搜索平台上与生活物理相关的公开视频，按实际可见的点赞、收藏、评论、发布时间比较样本。记录每个指标原文、URL与抓取时间；指标缺失记未知，不能由搜索排名、模型印象推断全站最热。视频未观看、评论未读取必须逐项注明，不得推测视频正文。分析具体问题、开头吸引点、传播原因假设与原创角度，原创写稿，不复制别人的台词、画面或结构。
来源平台只证明需求，科学结论另从大学、科协、博物馆等可读原文查证。
所选场景是本批硬范围；综合类型须覆盖至少4类候选场景，单一类型则比较该场景下不同问题。没有合适来源或没有可画清的机制时保留待核查/待开发，不能改做抽象搞笑。
${SHORT_VIDEO_SKILL_DIRECTION}
scienceSkills=${JSON.stringify(skills)}
Skill仅提供表达指导，不增加renderer能力；浏览器动画样例不能直接冒充本题物理机制。现有专用图解能力与独立质量审核继续作为门禁。`;
}

export function hasRequestedPlatformSource(
  platforms: AutomationConfig["sourcePlatforms"],
  sources: { url: string }[]
) {
  const hosts = {
    DOUYIN: ["douyin.com", "iesdouyin.com"],
    XIAOHONGSHU: ["xiaohongshu.com", "xhslink.com"],
    KUAISHOU: ["kuaishou.com"],
  };
  const contentPaths = {
    DOUYIN: /^\/(?:video|note|share\/video)\/[^/]+/,
    XIAOHONGSHU: /^\/(?:explore|discovery\/item)\/[^/]+/,
    KUAISHOU: /^\/(?:short-video|f)\/[^/]+/,
  };
  return platforms.every((platform) =>
    sources.some((source) => {
      try {
        const url = new URL(source.url);
        return (
          ["https:", "http:"].includes(url.protocol) &&
          !url.username &&
          !url.password &&
          hosts[platform].some(
            (host) => url.hostname === host || url.hostname.endsWith(`.${host}`)
          ) &&
          contentPaths[platform].test(url.pathname)
        );
      } catch {
        return false;
      }
    })
  );
}
