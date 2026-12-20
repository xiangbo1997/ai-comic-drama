import { expectedPropText } from "./series-text";
import type { SeriesAttachment } from "./series-video-references";
import { compileSeriesVideoReferences } from "./series-video-references";
import { seriesPropReferences } from "./series-props";
import { stableHash } from "@/lib/stable-hash";
import { readPrivateAssetImage } from "@/services/assets/private-media";
import { requireAssetMedia } from "@/services/assets/store";
import type { SeriesVideoSource } from "@/lib/assistant-execution";
import { prisma } from "@/lib/prisma";
import type { AssistantActionInput } from "./tool-types";

// 同一作品、同一角色的已完成单人镜头可作为造型参考，不能改写角色库的定妆图。
export async function seriesImageReferences(
  input: AssistantActionInput,
  sceneId: string
) {
  const empty = {
    prompt: "",
    references: [] as string[],
    attachments: [] as SeriesAttachment[],
    names: [] as string[],
    image: undefined as string | undefined,
    scope: "",
    trusted: false,
  };
  const scene = await prisma.scene.findFirst({
    where: {
      id: sceneId,
      projectId: input.projectId,
      project: { userId: input.userId },
    },
    select: {
      order: true,
      actionBeat: true,
      imageUrl: true,
      dialogue: true,
      narration: true,
      description: true,
      lighting: true,
      shotType: true,
      locationKey: true,
      project: { select: { generationParams: true } },
      sceneCharacters: {
        where: { character: { userId: input.userId } },
        orderBy: { characterId: "asc" },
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
  const cast = scene.sceneCharacters.sort(
    (a, b) => Number(!!b.dialogue) - Number(!!a.dialogue)
  );
  const castCards = (
    parent?.output as {
      cast?: { id: string; taskId?: string; ready?: boolean }[];
    } | null
  )?.cast;
  const attachments: SeriesAttachment[] = [];
  for (const { character } of cast) {
    const url = character.canonicalImageUrl || character.referenceImages[0];
    if (url) {
      attachments.push({
        id: character.id,
        kind: "character",
        name: character.name,
        url,
      });
      continue;
    }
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
        attachments.push({
          id: character.id,
          kind: "character",
          name: character.name,
          url,
          sheet: true,
          taskId: card.taskId,
        });
        continue;
      }
    }
    if (input.videoSource) throw Error("本镜角色定妆图尚未就绪，请重新核对。");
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
    if (previous?.imageUrl)
      attachments.push({
        id: character.id,
        kind: "character",
        name: character.name,
        url: previous.imageUrl,
      });
  }
  if (scene.locationKey) {
    const room = await prisma.projectLocation.findFirst({
      where: {
        projectId: input.projectId,
        locationKey: scene.locationKey,
        project: { userId: input.userId },
      },
      select: { id: true, imageUrl: true },
    });
    if (room?.imageUrl)
      attachments.push({
        id: room.id,
        kind: "location",
        name: scene.locationKey,
        url: room.imageUrl,
      });
    else if (input.videoSource) throw Error("本镜场景图缺失，请重新核对。");
  }
  const names = cast.map(({ character }) => character.name);
  const visual = [scene.description, scene.actionBeat]
    .filter(Boolean)
    .join("\n");
  const assetIds = (
    scene.project.generationParams as { assetIds?: string[] } | null
  )?.assetIds;
  if (input.videoSource && Array.isArray(assetIds)) {
    const props = await seriesPropReferences(input.userId, assetIds, visual);
    for (const { assetId, ...prop } of props) {
      const media = await requireAssetMedia(input.userId, prop.mediaId);
      if (
        media.variant.assetId !== assetId ||
        media.contentHash !== prop.contentHash ||
        media.variantId !== prop.variantId ||
        media.variant.revisionId !== prop.revisionId ||
        media.variant.selectedMediaId !== prop.mediaId ||
        media.variant.revision.asset.currentRevisionId !== prop.revisionId
      )
        throw Error("道具参考图已更换，请重新核对。");
      const bytes = await readPrivateAssetImage(
        input.userId,
        media.objectKey,
        media.contentHash
      );
      attachments.push({
        ...prop,
        id: assetId,
        kind: "prop",
        url: "data:" + media.mimeType + ";base64," + bytes.toString("base64"),
      });
    }
  }
  const prompt = [
    visual,
    expectedPropText(visual).length
      ? "将承载可读文字的实物拉近镜头，正面平整、占画宽约三分之二，手指不遮字，按原文保留姓名和金额每一位。"
      : "",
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
    names.length
      ? "本镜主要人物仅有" +
        names.join("、") +
        "。电话、画外声音和单据上的名字不能增加出镜人物。"
      : "",
    "每张角色卡的多角度照片是同一个人。每人只出现一次。空景图仅参考空间和光位，不复原已移除的物品。输出一张全画幅剧照，按本镜动作发生前的瞬间构图。只保留明确要求的实物文字，禁止字幕、水印和拼版。",
  ]
    .filter(Boolean)
    .join("\n");
  const scope = stableHash({
    sceneId,
    visual,
    names,
    dialogue: scene.dialogue,
    narration: scene.narration,
    location: scene.locationKey,
    shot: scene.shotType,
    image: scene.imageUrl,
  });
  return {
    prompt,
    references: attachments.map((a) => a.url),
    attachments,
    names,
    image: scene.imageUrl ?? undefined,
    scope,
    trusted: true,
  };
}

// 审核时冻结资产图序与版本。接续镜的真实尾帧只能等前一镜完成后再取，审核阶段只预留槽位。
export async function seriesVideoInputs(
  input: AssistantActionInput,
  sceneId: string,
  source: SeriesVideoSource,
  tail?: string
) {
  const scene = await seriesImageReferences(
    { ...input, videoSource: source },
    sceneId
  );
  if (!scene.trusted) throw Error("全剧分镜与制作计划不匹配。");
  const first =
    source === "previous"
      ? (tail ?? "reserved:previous")
      : source === "still"
        ? scene.image
        : undefined;
  if (source === "still" && !first) throw Error("该镜头需要指定起画图。");
  if (source === "references" && scene.image)
    throw Error("镜头已新增起画图，请重新核对计划。");
  const compiled = compileSeriesVideoReferences(first, scene.attachments);
  const key = stableHash({
    source,
    scope: scene.scope,
    manifest: compiled.manifest,
  });
  const labels = [
    compiled.labels,
    scene.names.length
      ? "本镜仅拍摄" +
        scene.names.join("、") +
        "，电话、画外音和收款人姓名不代表本人出镜。"
      : "",
    source === "previous"
      ? "从上一段最后一帧的姿态和物品位置继续动作，不得重演已经完成的动作。"
      : "",
    "只允许本镜明确要求的实物文字，不得添加字幕或水印。",
  ]
    .filter(Boolean)
    .join("\n");
  return { ...compiled, labels, key, first };
}
