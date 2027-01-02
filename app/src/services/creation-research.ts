import type { CreationBrief } from "@/lib/creation-agent";
import type { EpisodeTiming } from "@/lib/creation-duration";
import type { CreationReceipt } from "@/lib/creation-conversation";
import {
  topicLabels,
  topicStatus,
  type TopicCard,
} from "@/lib/creation-research";
import {
  SCREENPLAY_RESEARCH_PLATFORMS,
  ScreenplayResearchInputZ,
  plainTitle,
  screenplayDirectionBrief,
  type ScreenplayDirection,
  type ScreenplayResearchPlatform,
  type ScreenplayEvidence,
  type ScreenplayResearchReport,
} from "@/lib/screenplay/research";
import {
  askedWritingAgent,
  getWritingAgentProfile,
  WRITING_AGENT_TOPIC_WORDS,
} from "@/lib/screenplay/writing-agents";
import { checkTextSafety } from "@/lib/content-safety";
import {
  readScreenplayResearch,
  startScreenplayResearch,
} from "./screenplay/research-task";
import type { AIServiceConfig } from "@/types";
import { stableHash } from "@/lib/stable-hash";
import {
  rejectedNameRule,
  swapNamesDeep,
} from "@/lib/screenplay/rejected-names";
import { unwantedNames } from "./rejected-names";

type Platform = ScreenplayResearchPlatform;
const platforms = Object.keys(SCREENPLAY_RESEARCH_PLATFORMS) as Platform[];
const platformNames = (text: string) =>
  platforms.filter((p) =>
    text.includes(
      p === "wechat_channels"
        ? "视频号"
        : SCREENPLAY_RESEARCH_PLATFORMS[p].label
    )
  );

// 只允许通用题材、受众、人物关系进入公开检索。历史、人物姓名和私稿仅用于编剧建议。
export function publicTopicTerms(text: string) {
  return [
    ...new Set(
      text.match(
        new RegExp(
          `中老年|老年女性|银发|女性|女频|男性|男频|家庭伦理|家庭|婆媳|养老|照护|陪护|婚姻|亲子|亲情|夫妻|兄妹|继承|邻里|县城|下沉|乡镇|都市|悬疑|职场|农村|古装|喜剧|校园|爱情|情感|创业|年代|逆袭|重生|科幻|武侠|短剧|${WRITING_AGENT_TOPIC_WORDS}`,
          "gu"
        )
      )
    ),
  ].slice(0, 16);
}
export type TopicScope = {
  requirements: string;
  audience: string;
  platforms: Platform[];
  keywords: string;
  timing?: EpisodeTiming;
  episodeCount?: number;
};
export function buildTopicScope(
  messages: string[],
  timing?: EpisodeTiming,
  selected?: Platform[] | null,
  episodeCount?: number
): TopicScope {
  const items = [...new Set(messages.map((t) => t.trim()).filter(Boolean))];
  const joined = items.join("\n");
  const requirements =
    joined.length <= 16000
      ? joined
      : joined.slice(0, 7900) +
        "\n（已省略中段，最新要求如下）\n" +
        joined.slice(-7900);
  const release =
    items
      .flatMap((item) => item.split("\n"))
      .map(platformNames)
      .find((group) => group.length) ?? [];
  const targets = selected?.length
    ? [...new Set(selected)]
    : release.length
      ? release
      : platforms;
  const terms = publicTopicTerms(requirements);
  const audience = [topicLabels(release), ...terms.filter((w) => w !== "短剧")]
    .filter(Boolean)
    .join(" ")
    .slice(0, 100);
  const keywords = [...new Set([...terms, "短剧"])].join(" ");
  return {
    requirements,
    audience,
    platforms: targets,
    keywords,
    timing,
    episodeCount,
  };
}

const topicAgent = (scope: TopicScope) =>
  askedWritingAgent(scope.requirements) ?? askedWritingAgent(scope.audience);

export function topicInput(scope: TopicScope) {
  const agent = getWritingAgentProfile(topicAgent(scope));
  return ScreenplayResearchInputZ.parse({
    platforms: scope.platforms,
    keywords: scope.keywords,
    requirements: [
      scope.requirements,
      !scope.episodeCount && "集数未定，暂按一条完整故事构思。",
      !scope.timing && "时长待定，表单秒数仅供参考。",
    ]
      .filter(Boolean)
      .join("\n"),
    context: {
      specification: {
        medium: "short_drama",
        episodeCount: scope.episodeCount ?? 1,
        targetEpisodeSeconds: scope.timing?.seconds ?? 60,
        secondsRange: scope.timing?.secondsRange,
      },
      storyBrief: scope.audience ? { audience: scope.audience } : {},
      writingAgentId: agent?.id,
      aspectRatio: "9:16",
      tags: [],
      mustKeep: "",
      avoid: "",
      minimize: "",
      expression: "",
    },
  });
}
export function topicBrief(
  scope: TopicScope,
  direction: ScreenplayDirection
): CreationBrief {
  return {
    title: plainTitle(direction.title),
    requirements: [scope.requirements, screenplayDirectionBrief(direction)]
      .filter(Boolean)
      .join("\n\n"),
    audience: scope.audience || "按故事需求确认受众",
    writingAgentId: topicAgent(scope),
    style: "现实向短剧",
    aspectRatio: "9:16",
    episodeCount: scope.episodeCount ?? 1,
    seconds: 60,
    ...scope.timing,
  };
}
export function topicCard(scope: TopicScope, canCreate: boolean): TopicCard {
  return {
    platforms: scope.platforms,
    seconds: scope.timing?.seconds,
    episodeCount: scope.episodeCount,
    agent: getWritingAgentProfile(topicAgent(scope))?.name,
    canCreate,
  };
}
export function directionHistory(
  report?: ScreenplayResearchReport,
  selected?: number
) {
  return report?.directions
    .map((d, i) =>
      [
        (selected === i ? "已采用的选题 " : "未确认的选题 ") +
          (i + 1) +
          "《" +
          plainTitle(d.title) +
          "》",
        d.premise,
        d.opening,
        d.progression,
        d.rationale,
      ].join(" ")
    )
    .join("\n");
}
export const expiredTopic = "选题或会话已更新，请刷新后核对最新方向。";

export function researchReceipt(
  card: TopicCard,
  report: ScreenplayResearchReport
): CreationReceipt {
  if (!checkTextSafety(JSON.stringify(report.directions)).safe)
    throw Error("选题建议未通过检查，请调整范围后再试。");
  const supported = report.platforms.some((p) => p.sources.length);
  return {
    topic: { ...card, report, evidence: undefined, failed: false },
    text: [
      topicStatus(report) + "。",
      supported
        ? "以下是原创方向，来源仅支持可核实的公开信息，无法验证实际完播率。"
        : "没有可引用的公开来源。以下为独立构思，未采用未经核实的热度或完播率。",
      "首推《" +
        plainTitle(report.directions[0].title) +
        "》。" +
        report.directions[0].rationale,
      card.canCreate
        ? "采用一个方向后，直接说“写两集，每集 90 秒”就会开始写。"
        : "当前作品保持原稿，可继续讨论选题。",
    ].join("\n"),
  };
}
export async function runTopicResearch(
  input: {
    userId: string;
    thread: string;
    sessionId?: string;
    requestId: string;
  },
  scope: TopicScope,
  config: AIServiceConfig,
  run: { id: string; writingVersion?: number } | null,
  progress: (card: TopicCard, activity: string) => Promise<void>,
  reuse?: ScreenplayEvidence
) {
  const binding = {
    thread: input.thread,
    sessionId: input.sessionId,
    turnId: input.requestId,
    runId: run?.id,
    version: run?.writingVersion,
  };
  const operationId = "conversation-" + stableHash(binding);
  const card = { ...topicCard(scope, !run), operationId };
  const unwanted = await unwantedNames(
    input.userId,
    input.sessionId ?? input.thread,
    [scope.requirements]
  );
  await progress(
    { ...card, evidence: reuse },
    reuse
      ? "正在沿用已查资料整理选题…"
      : "正在搜索" + topicLabels(scope.platforms) + "的公开作品和报道…"
  );
  const start = await startScreenplayResearch(
    input.userId,
    operationId,
    topicInput(
      unwanted.names.length
        ? {
            ...scope,
            requirements: scope.requirements + rejectedNameRule(unwanted.names),
          }
        : scope
    ),
    {
      binding,
      config,
      reuse,
      onEvidence: async (evidence) =>
        progress(
          { ...card, evidence },
          "公开检索已结束，正在整理原创方向与推荐理由…"
        ),
    }
  );
  if (start) await start();
  const result = await readScreenplayResearch(input.userId, operationId);
  if (result.status === "completed")
    return researchReceipt(card, {
      ...result.report,
      directions: swapNamesDeep(result.report.directions, unwanted.swaps),
    });
  if (result.status === "processing")
    throw Error("选题任务仍在处理，请稍后读取原任务。");
  return {
    topic: { ...card, failed: true, evidence: result.evidence },
    text: result.evidence
      ? "已保留检索资料，生成建议未完成。请核对模型用量后，仅重新生成建议，无需再次联网。"
      : result.error,
  } satisfies CreationReceipt;
}
