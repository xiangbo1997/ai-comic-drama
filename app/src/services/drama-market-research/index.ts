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
import { getUserLLMConfig } from "@/lib/ai-config";
import {
  searchConfigurationVerified,
  webSearchTransport,
} from "@/lib/ai-web-search";

/** 复用共用设置里已验证的联网能力，不按模型名称猜测，也不新增密钥配置。 */
export async function getUserDramaSearchConfig(
  userId: string
): Promise<AIServiceConfig | undefined> {
  const rows = await prisma.userAIConfig.findMany({
    where: {
      userId,
      isEnabled: true,
      testStatus: "SUCCESS",
      provider: { category: "LLM", isActive: true },
    },
    include: { provider: true },
    orderBy: [{ isDefault: "desc" }, { createdAt: "asc" }],
  });
  const row = rows.find(
    (item) =>
      webSearchTransport(item.extraConfig) === "responses" &&
      searchConfigurationVerified(item)
  );
  if (!row) return undefined;
  const config = await getUserLLMConfig(userId, row.id);
  return config?.protocol === "openai" ? config : undefined;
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
