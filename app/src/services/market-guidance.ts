import { prisma } from "@/lib/prisma";
import {
  MarketGuidanceZ,
  markGuidanceAge,
  type MarketGuidance,
} from "@/lib/market-guidance";
import { collectDramaResearchSources } from "./drama-market-research/sources";
import { dramaResearchDate } from "./drama-market-research";

const KIND = "market_guidance";
const where = (userId: string) => ({
  type: "SCRIPT_PARSE" as const,
  AND: [
    { input: { path: ["kind"], equals: KIND } },
    { input: { path: ["userId"], equals: userId } },
  ],
});
export async function readMarketGuidance(
  userId: string
): Promise<MarketGuidance | null> {
  const task = await prisma.generationTask.findFirst({
    where: { ...where(userId), status: "COMPLETED" },
    orderBy: { createdAt: "desc" },
    select: { output: true },
  });
  const result = MarketGuidanceZ.safeParse(task?.output);
  return result.success ? markGuidanceAge(result.data) : null;
}

/** 只把原文存在的观察作为参考，不由关键字计数推导流量或自动调整风格包。 */
export function deriveMarketGuidance(
  sources: Array<{
    text: string;
    title: string;
    url: string;
    publishedAt: string | null;
    contentHash: string;
    scope: string;
  }>
): MarketGuidance {
  const observations: MarketGuidance["observations"] = [];
  const patterns: Array<{
    category: "genre" | "medium";
    label: string;
    pattern: RegExp;
  }> = [
    {
      category: "genre",
      label: "家庭与市井关系",
      pattern: /家庭|市井|人情世故|邻里/,
    },
    { category: "genre", label: "校园与成长", pattern: /校园|高三|成长/ },
    { category: "genre", label: "仙侠与玄幻", pattern: /修仙|仙侠|玄幻/ },
    { category: "genre", label: "关系与情感", pattern: /情感|爱情|甜宠|复婚/ },
    { category: "medium", label: "AI仿真人", pattern: /AI仿真人|AI 仿真人/ },
    { category: "medium", label: "3D漫剧", pattern: /3D漫|3D 漫/ },
  ];
  for (const source of sources) {
    if (source.scope !== "ARTICLE_TEXT") continue;
    for (const entry of patterns) {
      if (observations.some((item) => item.label === entry.label)) continue;
      const sentence = source.text
        .split(/[。！？]/)
        .find(
          (line) =>
            line.length >= 12 && line.length <= 1000 && entry.pattern.test(line)
        );
      if (sentence)
        observations.push({
          category: entry.category,
          label: entry.label,
          quote: sentence,
          sourceTitle: source.title,
          sourceUrl: source.url,
          publishedAt: source.publishedAt,
          contentHash: source.contentHash,
        });
    }
  }
  return {
    version: 1,
    observedAt: new Date().toISOString(),
    status: observations.length ? "PARTIAL" : "UNKNOWN",
    summary: observations.length
      ? "公开榜单报道提供的近期题材与制作媒介观察；按来源榜期理解，供选题参考。"
      : "本次未取得可核对的市场观察，保留现有选择。",
    observations,
    limitations: [
      "这是公开报道观察，不是实时总榜或蓝海/红海定级；原文可能统计上月或更早。",
      "AI仿真人、3D是制作媒介，不能等同日漫/水彩等美术风格。",
      "不自动修改已选风格、已有项目或模型权重；没有账号留存与观众反馈时不声称效果提升。",
    ],
  };
}

export async function refreshMarketGuidance(userId: string) {
  const date = dramaResearchDate();
  const claimed = await prisma.$transaction(async (tx) => {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${`market-guidance:${userId}`},0))`;
    const existing = await tx.generationTask.findFirst({
      where: {
        ...where(userId),
        status: { in: ["PROCESSING", "COMPLETED"] },
        OR: [
          { status: "COMPLETED" },
          {
            status: "PROCESSING",
            startedAt: { gte: new Date(Date.now() - 15 * 60000) },
          },
        ],
        AND: [
          ...where(userId).AND,
          { input: { path: ["date"], equals: date } },
        ],
      },
      orderBy: { createdAt: "desc" },
    });
    if (existing) return { task: existing, reused: true };
    const task = await tx.generationTask.create({
      data: {
        type: "SCRIPT_PARSE",
        status: "PROCESSING",
        startedAt: new Date(),
        input: {
          kind: KIND,
          userId,
          date,
          refreshPolicy: "daily-public-no-model",
        },
      },
    });
    return { task, reused: false };
  });
  if (claimed.reused)
    return {
      taskId: claimed.task.id,
      status: claimed.task.status,
      reused: true,
    };
  try {
    const evidence = await collectDramaResearchSources({
      worldview: "公开市场观察，不涉及用户私有故事",
      genre: "",
      style: "anime",
    });
    const report = deriveMarketGuidance(evidence.sources);
    await prisma.generationTask.update({
      where: { id: claimed.task.id },
      data: {
        status: "COMPLETED",
        output: JSON.parse(JSON.stringify(report)),
        completedAt: new Date(),
      },
    });
    return { taskId: claimed.task.id, status: "COMPLETED", reused: false };
  } catch {
    await prisma.generationTask.update({
      where: { id: claimed.task.id },
      data: {
        status: "FAILED",
        error: "市场参考读取失败，未编造新建议",
        completedAt: new Date(),
      },
    });
    return { taskId: claimed.task.id, status: "FAILED", reused: false };
  }
}
