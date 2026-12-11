import { randomUUID } from "node:crypto";
import { copyFile, mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import type { Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { assetHash } from "@/lib/assets/contracts";
import { AssetStoreError, recordAssetRender } from "./store";
import { readPrivateAssetImage, savePrivateAssetImage } from "./private-media";
import {
  privateDerivedFilePath,
  savePrivateDerivedFile,
} from "./derived-media";
import { downloadFile } from "@/services/video-synthesis/ffmpeg-run";
import { legacySceneHasFrozenAssets } from "./legacy-guard";

export async function assertAssetSceneOutputsCurrent(
  userId: string,
  projectId: string,
  scenes: Array<{
    id: string;
    imageUrl: string | null;
    videoUrl?: string | null;
  }>,
  strategy?: string,
  db: Prisma.TransactionClient = prisma
) {
  for (const scene of scenes) {
    const frozen = await legacySceneHasFrozenAssets(userId, scene.id, db);
    if (strategy !== "motion") {
      const privateVideo = scene.videoUrl && privateRenderId(scene.videoUrl);
      if (!frozen && !privateVideo) continue;
      if (!privateVideo || !scene.videoUrl)
        throw new AssetStoreError(
          "请使用当前绑定的资产生成分镜视频后再导出。",
          409
        );
      const { assertAssetVideoRenderCurrent } = await import("./shot-video");
      await assertAssetVideoRenderCurrent(
        userId,
        projectId,
        scene.id,
        scene.videoUrl,
        db
      );
      continue;
    }
    if (!frozen) continue;
    const pointer = await db.libraryShotPointer.findFirst({
      where: { sceneId: scene.id, projectId, userId },
    });
    const render = pointer?.currentRenderId
      ? await db.libraryAssetRender.findFirst({
          where: {
            id: pointer.currentRenderId,
            userId,
            sceneId: scene.id,
            bindingId: pointer.currentBindingId!,
          },
        })
      : null;
    if (!render || scene.imageUrl !== `/api/asset-renders/${render.id}/content`)
      throw new AssetStoreError(
        "资产绑定已更新，请先按当前绑定生成分镜图，旧图和视频仍保留",
        409
      );
  }
}
export interface AssetParentRender {
  id: string;
  sceneId: string;
  bindingId: string;
  outputKey: string;
  outputHash: string;
  kind: string;
  mimeType: string;
  url: string;
}
export interface AssetDownstreamSnapshot {
  projectId: string;
  parents: AssetParentRender[];
  inputHash: string;
  inputs: unknown;
}
export function privateRenderId(url: string): string | null {
  const match = /^\/api\/asset-renders\/([A-Za-z0-9_-]+)\/content$/.exec(url);
  if (match) return match[1];
  if (url.startsWith("/api/asset-renders/"))
    throw new AssetStoreError("私有产物地址无效", 400);
  return null;
}
export function videoBoardResultId(url: string): string | null {
  const match = /^\/api\/video-board-results\/([A-Za-z0-9_-]+)\/content$/.exec(
    url
  );
  if (match) return match[1];
  if (url.startsWith("/api/video-board-results/"))
    throw new AssetStoreError("卡片产物地址无效", 400);
  return null;
}
export async function snapshotAssetDownstream(
  userId: string,
  projectId: string,
  inputs: unknown,
  urls: string[]
): Promise<AssetDownstreamSnapshot> {
  // 存量公网导出保持原路径；只有实际使用私有资产才查询新增表。
  if (!urls.some((url) => privateRenderId(url) || videoBoardResultId(url)))
    return {
      projectId,
      parents: [],
      inputs,
      inputHash: assetHash({ projectId, inputs, parents: [] }),
    };
  if (
    !(await prisma.project.findFirst({
      where: { id: projectId, userId },
      select: { id: true },
    }))
  )
    throw new AssetStoreError("作品不存在", 404);
  const parents: AssetParentRender[] = [];
  for (const url of urls) {
    const cardResult = videoBoardResultId(url);
    if (cardResult) {
      const { readVideoBoardResult } =
        await import("@/services/video-board-generation");
      const result = await readVideoBoardResult(userId, cardResult);
      if (result.projectId !== projectId)
        throw new AssetStoreError("卡片结果不属于本作品", 403);
      if (!parents.some((p) => p.id === result.id))
        parents.push({
          id: result.id,
          sceneId: `card:${result.id}`,
          bindingId: `board:${result.cardId}`,
          outputKey: result.outputKey!,
          outputHash: result.contentHash!,
          kind: "video",
          mimeType: result.mimeType ?? "video/mp4",
          url,
        });
      continue;
    }
    const id = privateRenderId(url);
    if (!id || parents.some((p) => p.id === id)) continue;
    const render = await prisma.libraryAssetRender.findFirst({
      where: { id, userId },
    });
    if (!render) throw new AssetStoreError("私有生成版本不存在", 404);
    const binding = await prisma.libraryAssetBinding.findFirst({
      where: { id: render.bindingId, userId, projectId },
    });
    if (!binding) throw new AssetStoreError("私有产物不属于本作品", 403);
    const scope = render.scope as { mimeType?: string };
    parents.push({
      id,
      sceneId: render.sceneId,
      bindingId: render.bindingId,
      outputKey: render.outputKey,
      outputHash: render.outputHash,
      kind: render.kind,
      mimeType: scope.mimeType || "image/png",
      url,
    });
  }
  return {
    projectId,
    parents,
    inputs,
    inputHash: assetHash({
      projectId,
      inputs,
      parents: parents.map((p) => ({
        id: p.id,
        hash: p.outputHash,
        binding: p.bindingId,
      })),
    }),
  };
}
export async function readAssetPipelineImage(
  userId: string,
  projectId: string,
  url: string,
  snapshot?: AssetDownstreamSnapshot
): Promise<Buffer | null> {
  const id = privateRenderId(url);
  if (!id) return null;
  const fixed =
    snapshot ??
    (await snapshotAssetDownstream(userId, projectId, { url }, [url]));
  const parent = fixed.parents.find((p) => p.id === id);
  if (!parent || fixed.projectId !== projectId)
    throw new AssetStoreError("产物不在本次冻结输入中");
  if (parent.outputKey.startsWith("derived/"))
    throw new AssetStoreError("当前步骤需要图片，不能使用视频或归档");
  return readPrivateAssetImage(userId, parent.outputKey, parent.outputHash);
}
export function createAssetMediaDownloader(
  userId: string,
  snapshot: AssetDownstreamSnapshot
): typeof downloadFile {
  return async (url, filename, tmpDir) => {
    const id = privateRenderId(url) ?? videoBoardResultId(url);
    if (!id) return downloadFile(url, filename, tmpDir);
    const parent = snapshot.parents.find((p) => p.id === id);
    if (!parent) throw new AssetStoreError("私有产物不在导出输入快照中");
    const dest = path.join(tmpDir, filename);
    if (path.dirname(dest) !== path.resolve(tmpDir))
      throw new AssetStoreError("导出素材路径不合法");
    await mkdir(tmpDir, { recursive: true });
    if (parent.outputKey.startsWith("derived/")) {
      const source = await privateDerivedFilePath(
        userId,
        parent.outputKey,
        parent.outputHash
      );
      await copyFile(source.file, dest);
    } else
      await writeFile(
        dest,
        await readPrivateAssetImage(userId, parent.outputKey, parent.outputHash)
      );
    return dest;
  };
}
export async function saveAssetDerivedResult(
  userId: string,
  snapshot: AssetDownstreamSnapshot,
  input: {
    kind: "cover" | "export" | "draft" | "video";
    path?: string;
    bytes?: Buffer;
    mimeType: string;
    jobId?: string;
  }
) {
  const first = snapshot.parents[0];
  if (!first) throw new AssetStoreError("没有冻结的资产父产物");
  const media = input.bytes
    ? await savePrivateAssetImage(userId, input.bytes, input.mimeType)
    : await savePrivateDerivedFile(userId, input.path!, input.mimeType);
  if (first.bindingId.startsWith("board:")) {
    const id = randomUUID();
    await prisma.$executeRaw`INSERT INTO "VideoBoardArtifact" (id,"userId","projectId","objectKey","contentHash","mimeType","inputSnapshot") VALUES (${id},${userId},${snapshot.projectId},${media.objectKey},${media.contentHash},${input.mimeType},${JSON.stringify(snapshot)}::jsonb)`;
    return {
      url: `/api/video-board-artifacts/${id}/content`,
      size: media.byteSize,
      renderId: id,
    };
  }
  const render = await recordAssetRender(userId, {
    sceneId: first.sceneId,
    bindingId: first.bindingId,
    kind: input.kind,
    inputManifest: {
      schemaVersion: 1,
      projectId: snapshot.projectId,
      inputs: snapshot.inputs,
      parents: snapshot.parents.map((p) => ({
        id: p.id,
        sceneId: p.sceneId,
        bindingId: p.bindingId,
        hash: p.outputHash,
      })),
    },
    inputHash: snapshot.inputHash,
    outputKey: media.objectKey,
    outputHash: media.contentHash,
    parentRenderIds: snapshot.parents.map((p) => p.id),
    jobId: input.jobId,
    scope: {
      mimeType: input.mimeType,
      projectId: snapshot.projectId,
      technicalOnly: true,
      visualReview: "not_performed",
    },
  });
  return {
    url: `/api/asset-renders/${render.id}/content`,
    size: media.byteSize,
    renderId: render.id,
  };
}

export async function adoptAssetProjectCover(
  userId: string,
  projectId: string,
  coverUrl: string,
  expectedCoverUrl: string | null
) {
  const id = privateRenderId(coverUrl);
  if (!id) throw new AssetStoreError("封面生成版本不存在");
  return prisma.$transaction(async (tx) => {
    const cover = await tx.libraryAssetRender.findFirst({
      where: { id, userId, kind: "cover" },
    });
    if (!cover) throw new AssetStoreError("封面生成版本不存在", 404);
    const parents = await tx.libraryAssetRender.findMany({
      where: { id: { in: cover.parentRenderIds as string[] }, userId },
      orderBy: { sceneId: "asc" },
    });
    if (
      !parents.length ||
      parents.length !== (cover.parentRenderIds as string[]).length
    )
      throw new AssetStoreError("封面来源版本缺失");
    for (const parent of parents) {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${`library-shot:${parent.sceneId}`},0))`;
      const pointer = await tx.libraryShotPointer.findFirst({
        where: { sceneId: parent.sceneId, userId, projectId },
      });
      const scene = await tx.scene.findFirst({
        where: { id: parent.sceneId, projectId, project: { userId } },
        select: { imageUrl: true },
      });
      if (
        pointer?.currentBindingId !== parent.bindingId ||
        scene?.imageUrl !== `/api/asset-renders/${parent.id}/content`
      )
        return false;
    }
    const changed = await tx.project.updateMany({
      where: { id: projectId, userId, coverImageUrl: expectedCoverUrl },
      data: { coverImageUrl: coverUrl },
    });
    return changed.count === 1;
  });
}
