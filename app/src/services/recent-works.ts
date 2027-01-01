import { prisma } from "@/lib/prisma";
import { createLogger } from "@/lib/logger";
import { scriptStatus } from "@/lib/screenplay/contracts";
import type { WritingSnapshot } from "@/lib/screenplay/types";
import { productionStep } from "./director/episode-next";
import { snapshotWritingWorkspace } from "./screenplay/store";

const log = createLogger("recent-works");

export type RecentWork = {
  id: string;
  title: string;
  step: string;
  href: string;
  updatedAt: Date;
};

type RunOutput = {
  writingWorkspaceId?: string;
  result?: { screenplayId?: string };
};

/** 剧本写完后说清还差定稿还是拆分镜，其余沿用剧本页的状态。 */
function scriptStep(draft: WritingSnapshot) {
  const { state, label } = scriptStatus(draft);
  if (state !== "completed") return label;
  return draft.artifacts.some((a) => a.kind === "script" && !a.confirmed)
    ? "剧本已写完，等你定稿"
    : "剧本已定稿，下一步拆分镜";
}

/** 首页的最近作品。进度和创作 Agent 的进度卡同源，单部读取失败不影响其他作品。 */
export async function recentWorks(
  userId: string,
  take = 4
): Promise<RecentWork[]> {
  const [workspaces, runs] = await Promise.all([
    prisma.writingWorkspace.findMany({
      where: { userId, deletedAt: null },
      orderBy: { updatedAt: "desc" },
      take,
      select: { id: true, title: true, updatedAt: true },
    }),
    prisma.generationTask.findMany({
      where: {
        type: "SCRIPT_PARSE",
        AND: [
          { input: { path: ["kind"], equals: "creation_agent" } },
          { input: { path: ["userId"], equals: userId } },
        ],
      },
      orderBy: { createdAt: "desc" },
      take: 40,
      select: { id: true, input: true, output: true },
    }),
  ]);
  return Promise.all(
    workspaces.map(async ({ id, title, updatedAt }) => {
      const run = runs.find((r) => {
        const output = r.output as RunOutput | null;
        return (
          (output?.writingWorkspaceId ?? output?.result?.screenplayId) === id
        );
      });
      const thread =
        run &&
        ((run.input as { conversationThread?: string }).conversationThread ??
          run.id);
      const work = {
        id,
        title: title || "未命名作品",
        updatedAt,
        href: thread
          ? "/creation-agent?project=" + encodeURIComponent(thread)
          : "/screenplays/" + encodeURIComponent(id),
      };
      try {
        const draft = await snapshotWritingWorkspace(prisma, userId, id);
        const next = run && (await productionStep(userId, run.id, draft))?.next;
        return {
          ...work,
          step: next && !next.rest ? next.title : scriptStep(draft),
        };
      } catch {
        log.warn("最近作品的进度读取失败", { workspaceId: id });
        return { ...work, step: "打开后查看进度" };
      }
    })
  );
}

/** 创作 Agent 只使用作者自己测试成功的文字模型，和提交时的条件一致。 */
export const hasWritingModel = async (userId: string) =>
  !!(await prisma.userAIConfig.findFirst({
    where: {
      userId,
      isEnabled: true,
      testStatus: "SUCCESS",
      provider: { category: "LLM", isActive: true },
    },
    select: { id: true },
  }));
