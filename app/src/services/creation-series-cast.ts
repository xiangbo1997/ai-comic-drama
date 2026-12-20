import { getUserLLMConfig } from "@/lib/ai-config";
import { resolveStyleId } from "@/lib/prompts/style-packs";
import { classifyFrameStyle } from "./agents/vision-reviewer";
import { prisma } from "@/lib/prisma";
import { stableHash } from "@/lib/stable-hash";
import { getSystemConfigs } from "@/lib/system-config";
import { submitImageJob } from "./generation/jobs/image";
import type { CreationRun } from "@/lib/creation-agent";

export type SeriesCast = {
  id: string;
  name: string;
  prompt: string;
  key: string;
  taskId?: string;
  ready?: boolean;
  checkExisting?: boolean;
  maxCost: number;
};

export async function seriesCastPlan(
  userId: string,
  run: CreationRun,
  notes: Record<string, string> = {}
): Promise<SeriesCast[]> {
  if (!run.result) return [];
  const workspaceId = run.writingWorkspaceId ?? run.result.screenplayId;
  const skeleton = await prisma.writingArtifact.findFirst({
    where: {
      workspaceId,
      kind: "skeleton",
      workspace: { userId, deletedAt: null },
    },
    select: { currentRevision: { select: { content: true } } },
  });
  const profiles = (
    skeleton?.currentRevision?.content as
      | { characters?: { name?: string; description?: string }[] }
      | undefined
  )?.characters;
  const characters = await prisma.character.findMany({
    where: {
      userId,
      projects: {
        some: {
          projectId: { in: run.result.episodes.map((e) => e.projectId) },
          project: { userId },
        },
      },
    },
    select: {
      id: true,
      name: true,
      description: true,
      canonicalImageUrl: true,
      referenceImages: true,
    },
    orderBy: { id: "asc" },
  });
  const liveAction = resolveStyleId(run.brief.style) === "realistic";
  const prices = await getSystemConfigs();
  const result: SeriesCast[] = [];
  for (const c of characters) {
    if (c.canonicalImageUrl || c.referenceImages.length) continue;
    const desc =
      (Array.isArray(profiles) &&
        profiles.find((p) => p?.name === c.name)?.description) ||
      c.description ||
      "";
    const prompt = [
      run.brief.style,
      liveAction &&
        "真人电影演员定妆摄影，保留自然皮肤纹理、真实织物和物理光照，禁止漫画、插画和动画渲染。",
      "为短剧《" + run.brief.title + "》制作一张单人角色造型卡。",
      c.name,
      desc,
      notes[c.name] ?? "",
      "横向画幅，纯净暖灰色影棚背景，漫射自然光。画面左侧为清晰的正面面部近照，其余区域并排展示同一人正面、标准侧面、背面完整全身站姿。四个角度的脸型、头发、衣着、配饰、体态严格一致。角色按其年龄和工作生活环境塑造，避免夸张表演，不画剧情中的其他人物和文字标注。",
    ]
      .filter(Boolean)
      .join("\n");
    const key = "series-cast:" + run.id + ":" + c.id + ":";
    const prior = await prisma.generationTask.findFirst({
      where: {
        type: "IMAGE_GENERATE",
        projectId: run.result.episodes[0].projectId,
        AND: [
          { input: { path: ["operationKey"], string_starts_with: key } },
          { input: { path: ["userId"], equals: userId } },
        ],
      },
      orderBy: { createdAt: "desc" },
    });
    if ((prior?.output as { unknown?: boolean } | null)?.unknown)
      throw Error(c.name + " 的定妆图任务结果待核对。");
    if (prior?.status === "FAILED" && prior.error?.includes("超时"))
      throw Error(c.name + " 的定妆图提交超时，请核对原任务。");
    const ready =
      prior?.status === "COMPLETED" &&
      !!(prior.output as { imageUrl?: string } | null)?.imageUrl;
    // 旧卡可能是实际的真人定妆照。确认后逐张实审，只有明确为插画才使用一次已计入上限的重制额度。
    const checkExisting = liveAction && ready;
    result.push({
      id: c.id,
      name: c.name,
      prompt,
      key:
        key +
        stableHash({
          prompt,
          after:
            prior?.status === "FAILED" || checkExisting ? prior?.id : undefined,
        }),
      taskId: prior && prior.status !== "FAILED" ? prior.id : undefined,
      // 非真人卡已有结果也要经过入库步骤，不重复调用生图。
      ready: false,
      ...(checkExisting && { checkExisting }),
      maxCost:
        ready && !checkExisting
          ? 0
          : Math.max(prices.COST_IMAGE_NORMAL, prices.COST_IMAGE_WITH_REF),
    });
  }
  return result;
}
export async function startSeriesPortrait(
  userId: string,
  run: CreationRun,
  member: SeriesCast,
  awaitCompletion = false
) {
  if (!run.result) throw Error("没有制作项目。");
  const projectId = run.result.episodes[0].projectId;
  const character = await prisma.projectCharacter.findFirst({
    where: {
      projectId,
      characterId: member.id,
      project: { userId },
      character: { userId },
    },
  });
  if (!character) throw Error("角色与作品不匹配。");
  return submitImageJob(
    userId,
    {
      projectId,
      prompt: member.prompt,
      aspectRatio: "16:9",
      style: run.brief.style,
      count: 1,
    },
    {
      operationKey: member.key,
      maxCost: member.maxCost,
      disableRetries: true,
      awaitCompletion,
    }
  );
}

export async function verifySeriesPortrait(
  userId: string,
  run: CreationRun,
  member: SeriesCast,
  imageUrl: string
) {
  if (resolveStyleId(run.brief.style) === "realistic") {
    const config = await getUserLLMConfig(userId, run.configId);
    const style = config && (await classifyFrameStyle(imageUrl, config));
    if (!style)
      throw Error(
        member.name + " 的定妆图无法确认真人画风，请检查视觉模型和图片。"
      );
    if (style === "illustration") {
      if (!member.checkExisting)
        throw Error(
          member.name + " 的新定妆图仍为插画，已暂停，请核对真人参考图。"
        );
      delete member.checkExisting;
      delete member.taskId;
      return;
    }
  }
  delete member.checkExisting;
  member.ready = true;
}
