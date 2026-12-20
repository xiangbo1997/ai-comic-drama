import { prisma } from "@/lib/prisma";
import type { AssistantActionInput } from "./tool-types";

// 同一作品、同一角色的已完成单人镜头可作为造型参考，不能改写角色库的定妆图。
export async function seriesImageReferences(
  input: AssistantActionInput,
  sceneId: string
) {
  const empty = { prompt: "", references: [] as string[] };
  const scene = await prisma.scene.findFirst({
    where: {
      id: sceneId,
      projectId: input.projectId,
      project: { userId: input.userId },
    },
    select: {
      order: true,
      description: true,
      lighting: true,
      shotType: true,
      locationKey: true,
      project: { select: { generationParams: true } },
      sceneCharacters: {
        where: { character: { userId: input.userId } },
        select: {
          dialogue: true,
          character: {
            select: {
              id: true,
              name: true,
              description: true,
              canonicalImageUrl: true,
              referenceImages: true,
            },
          },
        },
      },
    },
  });
  const runId = (
    scene?.project?.generationParams as { creationRunId?: string } | null
  )?.creationRunId;
  if (!scene || !runId) return empty;
  const execution = await prisma.generationTask.findFirst({
    where: {
      id: input.runId,
      projectId: input.projectId,
      type: "SCRIPT_PARSE",
      AND: [
        { input: { path: ["kind"], equals: "assistant_execution_run" } },
        { input: { path: ["userId"], equals: input.userId } },
      ],
    },
    select: { input: true },
  });
  const requestId = (execution?.input as { requestId?: string } | null)
    ?.requestId;
  if (!requestId?.startsWith("series:")) return empty;
  const parent = await prisma.generationTask.findFirst({
    where: {
      id: requestId.split(":")[1],
      type: "SCRIPT_PARSE",
      AND: [
        { input: { path: ["kind"], equals: "creation_series_run" } },
        { input: { path: ["userId"], equals: input.userId } },
        { input: { path: ["runId"], equals: runId } },
      ],
    },
    select: { output: true },
  });
  const episodes = (
    parent?.output as {
      episodes?: {
        projectId?: string;
        executionId?: string;
        download?: string;
      }[];
    } | null
  )?.episodes;
  if (
    !episodes?.some(
      (e) => e.projectId === input.projectId && e.executionId === input.runId
    )
  )
    return empty;
  const prior = episodes.flatMap((e) =>
    e.download && e.projectId ? [e.projectId] : []
  );
  const cast = scene.sceneCharacters
    .sort((a, b) => Number(!!b.dialogue) - Number(!!a.dialogue))
    .slice(0, 6);
  const castCards = (
    parent?.output as {
      cast?: { id: string; taskId?: string; ready?: boolean }[];
    } | null
  )?.cast;
  const references: string[] = [];
  const bindings: string[] = [];
  for (const { character } of cast) {
    if (
      character.canonicalImageUrl ||
      character.referenceImages.length ||
      references.length >= 3
    )
      continue;
    const card = castCards?.find(
      (c) => c.id === character.id && c.ready && c.taskId
    );
    if (card?.taskId) {
      const task = await prisma.generationTask.findFirst({
        where: {
          id: card.taskId,
          type: "IMAGE_GENERATE",
          status: "COMPLETED",
          AND: [
            { input: { path: ["userId"], equals: input.userId } },
            {
              input: {
                path: ["operationKey"],
                string_starts_with:
                  "series-cast:" + runId + ":" + character.id + ":",
              },
            },
          ],
        },
        select: { output: true },
      });
      const url = (task?.output as { imageUrl?: string } | null)?.imageUrl;
      if (url) {
        references.push(url);
        bindings.push(character.name);
        continue;
      }
    }
    const previous = await prisma.scene.findFirst({
      where: {
        OR: [
          { projectId: input.projectId, order: { lt: scene.order } },
          { projectId: { in: prior } },
        ],
        project: {
          userId: input.userId,
          generationParams: { path: ["creationRunId"], equals: runId },
        },
        imageStatus: "COMPLETED",
        imageUrl: { not: null },
        sceneCharacters: {
          some: { characterId: character.id },
          every: { characterId: character.id },
        },
      },
      orderBy: [{ createdAt: "asc" }, { order: "asc" }],
      select: { imageUrl: true },
    });
    if (previous?.imageUrl) references.push(previous.imageUrl);
  }
  const prompt = [
    scene.description,
    [scene.shotType, scene.locationKey, scene.lighting]
      .filter(Boolean)
      .join("，"),
    ...cast.map(
      ({ character, dialogue }) =>
        character.name +
        (dialogue ? "（当前说话人）" : "") +
        "，" +
        (character.description ?? "").slice(0, 220)
    ),
    bindings.length
      ? "附上的角色卡按顺序为" +
        bindings.join("、") +
        "。每张卡的多角度照片是同一个人。输出一张全画幅剧情剧照，每人只出现一次，严禁复制背景、拼版、人像特写栏或多视图。"
      : "",
    "保持同一人物的面部轮廓、发型和服饰特征，延续场景光位与道具位置。按当前镜头动作重新构图，参考图只用于辨认人物，不在画面上写字。",
  ]
    .filter(Boolean)
    .join("\n");
  return { prompt, references };
}
