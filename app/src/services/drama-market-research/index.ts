import { prisma } from "@/lib/prisma";
import {
  DramaMarketResearchZ,
  DramaResearchInputZ,
  type DramaMarketResearch,
  type DramaResearchInput,
} from "@/lib/drama-market-research";
import {
  collectDramaResearchSources,
  dramaResearchFingerprint,
} from "./sources";
import { analyzeDramaResearch } from "./analysis";
import type { AIServiceConfig } from "@/types";
import { searchServiceConfig, searchVerified } from "@/lib/search-config";

/** 选题、创作和受众研究共用账号独立验证过的搜索网关。 */
export async function getUserDramaSearchConfig(
  userId: string
): Promise<AIServiceConfig | undefined> {
  const row = await prisma.userSearchConfig.findUnique({ where: { userId } });
  if (!row || !searchVerified(row)) return undefined;
  return searchServiceConfig(row);
}

export function dramaResearchDate(): string {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Shanghai",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(new Date());
}
export async function researchDramaMarket(
  input: DramaResearchInput,
  config?: AIServiceConfig,
  searchConfig?: AIServiceConfig
): Promise<DramaMarketResearch> {
  const evidence = await collectDramaResearchSources(
    DramaResearchInputZ.parse(input),
    searchConfig
  );
  const analysis = await analyzeDramaResearch(evidence, config);
  return DramaMarketResearchZ.parse({ ...evidence, analysis });
}

/** 只选择当前用户、当前项目、同版原稿的研究；客户端不提供“通过”正文。 */
export async function loadDramaResearch(
  userId: string,
  projectId: string,
  taskId: string,
  rawInput: DramaResearchInput
): Promise<DramaMarketResearch> {
  const task = await prisma.generationTask.findFirst({
    where: {
      id: taskId,
      projectId,
      type: "SCRIPT_PARSE",
      status: "COMPLETED",
      AND: [
        { input: { path: ["kind"], equals: "drama_market_research" } },
        { input: { path: ["userId"], equals: userId } },
      ],
    },
    select: { output: true },
  });
  const parsed = DramaMarketResearchZ.safeParse(task?.output);
  if (!parsed.success) throw new Error("研究不存在、尚未完成或不属于当前作品");
  const report = parsed.data;
  if (report.inputFingerprint !== dramaResearchFingerprint(rawInput))
    throw new Error("故事、题材或风格已改变，请重新检索研究");
  const age = Date.now() - Date.parse(report.retrievedAt);
  if (
    !Number.isFinite(age) ||
    age < -60_000 ||
    age > 6 * 60 * 60 * 1000 ||
    report.ranking.requestedDate !== dramaResearchDate()
  )
    throw new Error("研究已过期，请重新检索当期资料");
  return report;
}
