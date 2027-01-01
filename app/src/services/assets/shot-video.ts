import { minimax2apiInputIssue } from "@/lib/minimax2api-settings";
import { minimaxVideoInputIssue } from "@/lib/minimax-settings";
import { minimaxVideo } from "@/services/ai/providers/minimax";
import { generateMinimaxVideoToFile } from "@/services/ai/providers/minimax2api";
import { createHash } from "node:crypto";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Prisma } from "@prisma/client";
import {
  isPrivateAsyncFrameModel,
  SEEDANCE_PRIVATE_FRAME_MODEL,
  usesAsyncVideoApi,
} from "@/lib/async-video-settings";
import { assetHash } from "@/lib/assets/contracts";
import type { AssetBindingItem, AssetKind } from "@/lib/assets/types";
import {
  MUSE_VIDEO_MAX_REFERENCES,
  museVideoModelForRequest,
} from "@/lib/muse2api-settings";
import { prisma } from "@/lib/prisma";
import {
  canContinueStoryboardShot,
  projectStoryboardShots,
  storyboardReferenceBlock,
  type StoryboardVideoInput,
} from "@/lib/video-storyboard";
import {
  chooseModel,
  flow2apiVideo,
} from "@/services/ai/providers/flow2api-video";
import { generateMuseVideoToFile } from "@/services/ai/providers/muse2api";
import { museAffinityKey } from "@/services/ai/muse-affinity";
import { generateAsyncVideoToFile } from "@/services/ai/providers/async-video";
import { generateJimengVideoToFile } from "@/services/ai/providers/jimeng-cli";
import {
  jimengCliAccessIssue,
  jimengVideoInputIssue,
} from "@/lib/jimeng-cli-settings";
import sharp from "sharp";
import { GenerationJobError } from "@/services/generation/jobs/types";
import {
  getMediaDuration,
  trimVideoToDuration,
} from "@/services/video-synthesis";
import { downloadFile, runFFmpeg } from "@/services/video-synthesis/ffmpeg-run";
import type { AIServiceConfig } from "@/types";
import {
  privateDerivedFilePath,
  savePrivateDerivedFile,
} from "./derived-media";
import { privateRenderId } from "./downstream";
import { lockLegacySceneWriter } from "./legacy-guard";
import { readPrivateAssetImage } from "./private-media";
import { issueProviderFrameGrant } from "./provider-frame-grant";
import { savedProjectSource } from "./scene-generation";
import { AssetStoreError, recordAssetRender, requireAssetMedia } from "./store";

type AspectRatio = "1:1" | "9:16" | "16:9" | "21:9" | "4:3" | "3:4";
type OutputImage = { outputKey: string; outputHash: string; mimeType: string };
type FrameRender = OutputImage & { renderId: string };
type VideoParent = {
  sceneId: string;
  renderId: string;
  outputKey: string;
  outputHash: string;
  bindingId: string;
  bindingHash: string;
  bindingEpoch: number;
};
type VideoLineageEntry = VideoParent & { assetIds: string[] };
type VideoManifest = {
  mode?: StoryboardVideoInput;
  bindingHash?: string;
  sourceRevisionId?: string;
  bindingEpoch?: number;
  shotFingerprint?: string;
  firstFrame?: { id: string; outputHash: string } | null;
  previousVideo?: Omit<VideoParent, "outputKey"> | null;
};

function videoConflict(message: string): never {
  throw new GenerationJobError(409, { error: message });
}

const staleVideo = "分镜素材或衔接来源已更新，请按当前版本重新生成视频。";
const noPredecessor = "请先生成同场上一镜的当前视频，再接其尾帧。";

function shotFingerprint(input: {
  duration: number;
  cameraMovement: string | null;
}) {
  return assetHash({
    duration: input.duration,
    cameraMovement: input.cameraMovement,
  });
}

export function resolveAssetVideoModel(
  config: AIServiceConfig | null,
  aspectRatio: AspectRatio | undefined,
  input?: Pick<AssetVideoInput, "mode" | "references">,
  workflow?: "video-board"
) {
  if (config?.protocol === "jimeng-cli") {
    if (workflow !== "video-board")
      videoConflict(
        "即梦视频请在视频画板生成；逐镜与按段入口尚未接入原任务续查。"
      );
    const access = jimengCliAccessIssue(config.configOwnerId);
    if (access) videoConflict(access);
    if (input?.mode !== "asset-references")
      videoConflict(
        "即梦直出通道仅支持资产参考图模式，请关闭固定首帧或上一镜尾帧衔接。"
      );
    const issue = jimengVideoInputIssue({
      model: config.model,
      duration: 4,
      images: input.references.length,
    });
    if (issue) videoConflict(issue);
    return config;
  }
  if (config?.protocol === "minimax2api") {
    const issue = minimax2apiInputIssue({
      model: config.model,
      images:
        (input?.references.length ?? 0) +
        (input?.mode === "asset-references" ? 0 : 1),
      hasStart: input?.mode !== "asset-references",
    });
    if (issue) videoConflict(issue);
    return config;
  }
  if (config?.protocol === "muse2api") {
    const available =
      MUSE_VIDEO_MAX_REFERENCES - (input?.mode === "asset-references" ? 0 : 1);
    if (input && input.references.length > available)
      videoConflict(
        `Muse 允许本镜使用最多 ${available} 张资产参考图，请调整本镜关联资产或改用分镜首帧图。`
      );
    return { ...config, model: museVideoModelForRequest(config.model) };
  }
  if (input?.mode === "asset-references")
    videoConflict("请在视频模型中选择 Muse 或即梦视频，或改用本镜首帧图。");
  if (config?.protocol === "minimax") {
    const issue = minimaxVideoInputIssue({ model: config.model, duration: 1 });
    if (issue) videoConflict(issue);
    return config;
  }
  if (config && isPrivateAsyncFrameModel(config)) return config;
  if (config?.protocol !== "flow2api" || usesAsyncVideoApi(config))
    return videoConflict(
      "请选择支持私有首帧的 Muse、MiniMax、Seedance、Grok Imagine 或 Flow2API 图生视频模型。"
    );
  const model = chooseModel(
    {
      imageUrl: "first-frame",
      // Flow 当前按横/竖屏路由，Muse 才使用完整六种画幅。
      aspectRatio: aspectRatio === "9:16" ? "9:16" : "16:9",
    },
    config
  );
  if (!model.includes("_i2v_") || /(?:_fl(?:_|$)|interpolation)/.test(model))
    return videoConflict(
      "当前模型无法使用单张首帧，请选择 Flow2API 图生视频模型。"
    );
  return { ...config, model };
}

async function loadVideoScene(
  userId: string,
  projectId: string,
  sceneId: string,
  sourceRevisionId: string,
  db: Prisma.TransactionClient
) {
  const [pointer, scene] = await Promise.all([
    db.libraryShotPointer.findFirst({ where: { sceneId, userId, projectId } }),
    db.scene.findFirst({
      where: { id: sceneId, projectId, project: { userId } },
      select: {
        imageUrl: true,
        imageStatus: true,
        videoStatus: true,
        videoUrl: true,
        duration: true,
        cameraMovement: true,
        project: { select: { generationParams: true } },
      },
    }),
  ]);
  if (!pointer?.currentBindingId || !scene) return videoConflict(staleVideo);
  const blocked = storyboardReferenceBlock(
    scene.project.generationParams,
    sceneId
  );
  if (blocked) return videoConflict(blocked);
  const binding = await db.libraryAssetBinding.findFirst({
    where: { id: pointer.currentBindingId, userId, sceneId, projectId },
  });
  if (!binding || binding.scriptRevisionId !== sourceRevisionId)
    return videoConflict(staleVideo);
  const items = binding.items as unknown as AssetBindingItem[];
  if (!Array.isArray(items) || !items.length)
    return videoConflict("请先匹配并确认本镜的资产参考图。");
  const references = [];
  for (const item of items) {
    try {
      const media = await requireAssetMedia(
        userId,
        item.mediaId,
        item.scope,
        db
      );
      if (
        media.contentHash !== item.contentHash ||
        media.variantId !== item.variantId ||
        media.variant.revisionId !== item.revisionId
      )
        return videoConflict(staleVideo);
      const asset = media.variant.revision.asset;
      references.push({
        id: media.id,
        assetId: asset.id,
        name: asset.name,
        kind: asset.kind as AssetKind,
        instanceId: item.instanceId,
        variantId: item.variantId,
        revisionId: item.revisionId,
        outputKey: media.objectKey,
        outputHash: media.contentHash,
        mimeType: media.mimeType,
      });
    } catch (error) {
      if (!(error instanceof AssetStoreError) || error.status >= 500)
        throw error;
      return videoConflict(
        "本镜的资产参考已变化或需要重新审核，请在资产库核对后重试。"
      );
    }
  }
  return { pointer, scene, binding, items, references };
}

type VideoSceneInput = Awaited<ReturnType<typeof loadVideoScene>>;

export async function readShotVideoReferences(
  userId: string,
  projectId: string,
  sceneId: string,
  sourceRevisionId: string,
  db: Prisma.TransactionClient
) {
  const input = await loadVideoScene(
    userId,
    projectId,
    sceneId,
    sourceRevisionId,
    db
  );
  return {
    references: input.references,
    bindingHash: input.binding.contentHash,
    bindingId: input.binding.id,
    bindingEpoch: input.pointer.epoch,
    changes: shotAssetStateChanges(await readShotStates(input, db)),
  };
}

async function resolveShotStill(
  userId: string,
  sceneId: string,
  input: VideoSceneInput,
  db: Prisma.TransactionClient
): Promise<FrameRender> {
  const { scene, pointer, binding } = input;
  const renderId = scene.imageUrl && privateRenderId(scene.imageUrl);
  if (
    !renderId ||
    pointer.currentRenderId !== renderId ||
    scene.imageStatus !== "COMPLETED"
  )
    return videoConflict("请按当前资产引用生成本镜首帧图。");
  const render = await db.libraryAssetRender.findFirst({
    where: {
      id: renderId,
      userId,
      sceneId,
      kind: "image",
      bindingId: binding.id,
    },
  });
  const mimeType = (render?.scope as { mimeType?: string } | undefined)
    ?.mimeType;
  if (
    !render ||
    !mimeType ||
    !["image/png", "image/jpeg", "image/webp"].includes(mimeType)
  )
    return videoConflict(staleVideo);
  return {
    renderId,
    outputKey: render.outputKey,
    outputHash: render.outputHash,
    mimeType,
  };
}

async function readShotStates(
  input: VideoSceneInput,
  db: Prisma.TransactionClient
) {
  const rows = await db.libraryAssetState.findMany({
    where: {
      id: {
        in: input.items.flatMap((item) => [
          item.startStateRevisionId,
          item.endStateRevisionId,
        ]),
      },
    },
    select: { id: true, data: true },
  });
  const states = new Map(rows.map(({ id, data }) => [id, data]));
  return input.items.map((item, index) => {
    const state = (id: string) =>
      states.get(id) as
        | {
            visualState?: string;
            displayText?: string;
          }
        | undefined;
    return {
      reference: input.references[index],
      start: state(item.startStateRevisionId),
      end: state(item.endStateRevisionId),
    };
  });
}

function assertContinuity(previous: VideoSceneInput, current: VideoSceneInput) {
  const identity = ({ references }: VideoSceneInput) =>
    references
      .filter(({ kind }) => kind === "character" || kind === "location")
      .map(
        ({ assetId, revisionId, variantId, outputHash }) =>
          `${assetId}/${revisionId}/${variantId}/${outputHash}`
      )
      .sort();
  if (
    previous.binding.storyBranchId !== current.binding.storyBranchId ||
    assetHash(identity(previous)) !== assetHash(identity(current))
  )
    return videoConflict(
      "本镜与上一镜的人物、服装或场景参考有变化，请用本镜首帧或资产参考图。"
    );
}

function shotAssetStateChanges(
  states: Awaited<ReturnType<typeof readShotStates>>
) {
  return states.flatMap(({ reference, start, end }) =>
    start?.visualState && end?.visualState
      ? [
          `${reference.name}：入镜 ${start.visualState}；出镜 ${end.visualState}`,
        ]
      : []
  );
}

async function loadCurrentVideoLineage(
  userId: string,
  projectId: string,
  sceneId: string,
  expectedUrl: string,
  source: Awaited<ReturnType<typeof savedProjectSource>>,
  db: Prisma.TransactionClient
) {
  const lineage: VideoLineageEntry[] = [];
  const shots = source.project.scenes;
  const index = shots.findIndex(({ id }) => id === sceneId);
  if (index < 0) return videoConflict(staleVideo);
  let url = expectedUrl;
  let expectedParent: VideoManifest["previousVideo"] = null;
  for (let i = index; i >= 0; i--) {
    const id = shots[i].id;
    const input = await loadVideoScene(
      userId,
      projectId,
      id,
      source.sourceRevisionId,
      db
    );
    const renderId = privateRenderId(url);
    if (input.scene.videoUrl !== url || !renderId)
      return videoConflict(staleVideo);
    const { binding, pointer } = input;
    const render = await db.libraryAssetRender.findFirst({
      where: {
        id: renderId,
        sceneId: id,
        userId,
        bindingId: binding.id,
        kind: "video",
      },
    });
    if (!render) return videoConflict(staleVideo);
    const manifest = render.inputManifest as VideoManifest;
    const parents = render.parentRenderIds as string[];
    const mode =
      projectStoryboardShots(input.scene.project.generationParams).find(
        (shot) => shot.sceneId === id
      )?.videoInput ?? "image-to-video";
    if (
      manifest.bindingHash !== binding.contentHash ||
      manifest.sourceRevisionId !== source.sourceRevisionId ||
      (manifest.mode ?? "image-to-video") !== mode ||
      (manifest.shotFingerprint !== undefined &&
        manifest.shotFingerprint !== shotFingerprint(input.scene)) ||
      (manifest.bindingEpoch !== undefined &&
        manifest.bindingEpoch !== pointer.epoch) ||
      (expectedParent &&
        (expectedParent.sceneId !== id ||
          expectedParent.renderId !== renderId ||
          expectedParent.outputHash !== render.outputHash ||
          expectedParent.bindingId !== binding.id ||
          expectedParent.bindingHash !== binding.contentHash ||
          expectedParent.bindingEpoch !== pointer.epoch))
    )
      return videoConflict(staleVideo);
    lineage.push({
      sceneId: id,
      renderId,
      outputKey: render.outputKey,
      outputHash: render.outputHash,
      bindingId: binding.id,
      bindingHash: binding.contentHash,
      bindingEpoch: pointer.epoch,
      assetIds: input.references.map(({ assetId }) => assetId),
    });
    if (manifest.mode === "previous-tail") {
      expectedParent = manifest.previousVideo;
      if (
        !expectedParent ||
        i === 0 ||
        !parents.includes(expectedParent.renderId)
      )
        return videoConflict(staleVideo);
      url = `/api/asset-renders/${expectedParent.renderId}/content`;
      continue;
    }
    if (manifest.mode !== "asset-references") {
      const still = await resolveShotStill(userId, id, input, db);
      if (
        manifest.firstFrame?.id !== still.renderId ||
        manifest.firstFrame.outputHash !== still.outputHash ||
        !parents.includes(still.renderId)
      )
        return videoConflict(staleVideo);
    }
    return lineage;
  }
  return videoConflict(staleVideo);
}

export async function assertAssetVideoRenderCurrent(
  userId: string,
  projectId: string,
  sceneId: string,
  url: string,
  db: Prisma.TransactionClient = prisma
) {
  try {
    const source = await savedProjectSource(userId, projectId, db);
    return await loadCurrentVideoLineage(
      userId,
      projectId,
      sceneId,
      url,
      source,
      db
    );
  } catch (error) {
    if (error instanceof GenerationJobError && error.status === 409)
      throw new AssetStoreError(String(error.body.error), 409);
    throw error;
  }
}

export async function resolveAssetVideoInput(
  userId: string,
  projectId: string,
  sceneId: string,
  imageUrl?: string,
  db: Prisma.TransactionClient = prisma,
  mode: StoryboardVideoInput = "image-to-video",
  sourceSnapshot?: Awaited<ReturnType<typeof savedProjectSource>>
) {
  const source =
    sourceSnapshot ?? (await savedProjectSource(userId, projectId, db));
  const input = await loadVideoScene(
    userId,
    projectId,
    sceneId,
    source.sourceRevisionId,
    db
  );
  const { binding, pointer, scene, references } = input;
  const shots = projectStoryboardShots(scene.project.generationParams);
  const shot = shots.find((entry) => entry.sceneId === sceneId);
  if ((shot?.videoInput ?? "image-to-video") !== mode)
    return videoConflict("视频画面来源已更新，请刷新分镜后重试。");
  let still: FrameRender | null = null;
  let lineage: VideoLineageEntry[] = [];
  const states = await readShotStates(input, db);
  if (mode === "image-to-video") {
    if (scene.imageUrl !== imageUrl) return videoConflict(staleVideo);
    still = await resolveShotStill(userId, sceneId, input, db);
  }
  if (mode === "previous-tail") {
    const ordered = source.project.scenes;
    const index = ordered.findIndex(({ id }) => id === sceneId);
    const previousId = ordered[index - 1]?.id;
    const previousShot = shots.find((entry) => entry.sceneId === previousId);
    if (!previousId || !canContinueStoryboardShot(previousShot, shot))
      return videoConflict("只有同一场景的相邻分镜可以接上一镜尾帧。");
    const previous = await loadVideoScene(
      userId,
      projectId,
      previousId,
      source.sourceRevisionId,
      db
    );
    if (!previous.scene.videoUrl || previous.scene.videoStatus !== "COMPLETED")
      return videoConflict(noPredecessor);
    assertContinuity(previous, input);
    const ends = new Map(
      (await readShotStates(previous, db)).map(({ reference, end }) => [
        reference.assetId,
        end,
      ])
    );
    if (
      states.some(({ reference, start }) => {
        const end = ends.get(reference.assetId);
        const startText = start?.displayText?.trim();
        const endText = end?.displayText?.trim();
        return Boolean(startText && endText && startText !== endText);
      })
    )
      return videoConflict(
        "上一镜与本镜的道具文字状态有变化，请选用本镜首帧图。"
      );
    lineage = await loadCurrentVideoLineage(
      userId,
      projectId,
      previousId,
      previous.scene.videoUrl,
      source,
      db
    );
  }
  const changes = shotAssetStateChanges(states);
  const statePrompt = [
    ...(mode === "previous-tail"
      ? [
          "从上一镜给定末帧直接接动作，保持机位轴线、人物位置、服装、光线和道具位置。",
        ]
      : []),
    ...(changes.length
      ? ["保持资产外观与身份，按以下起止状态完成动作", ...changes]
      : []),
  ].join("\n");
  return {
    mode,
    still,
    lineage,
    references,
    imageUrl: scene.imageUrl,
    bindingId: binding.id,
    bindingHash: binding.contentHash,
    bindingEpoch: pointer.epoch,
    sourceRevisionId: source.sourceRevisionId,
    previousVideoUrl: scene.videoUrl,
    duration: scene.duration,
    cameraMovement: scene.cameraMovement,
    ...(statePrompt ? { statePrompt } : {}),
  };
}

export type AssetVideoInput = Awaited<
  ReturnType<typeof resolveAssetVideoInput>
>;

export async function lockAssetVideoInput(
  db: Prisma.TransactionClient,
  projectId: string,
  sceneId: string,
  frozen: AssetVideoInput
) {
  await db.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${`project-scenes:${projectId}`},0))`;
  for (const id of new Set(
    [sceneId, ...frozen.lineage.map((parent) => parent.sceneId)].sort()
  ))
    await lockLegacySceneWriter(db, id);
  const assets = [
    ...frozen.references.map(({ assetId }) => assetId),
    ...frozen.lineage.flatMap(({ assetIds }) => assetIds),
  ];
  for (const id of new Set(assets.sort()))
    await db.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${`library-asset:${id}`},0))`;
}

export async function assetVideoInputIsCurrent(
  userId: string,
  projectId: string,
  sceneId: string,
  frozen: AssetVideoInput,
  db?: Prisma.TransactionClient
) {
  try {
    const current = await resolveAssetVideoInput(
      userId,
      projectId,
      sceneId,
      frozen.imageUrl ?? undefined,
      db,
      frozen.mode
    );
    return assetHash(current) === assetHash(frozen);
  } catch (error) {
    if (error instanceof GenerationJobError && error.status === 409)
      return false;
    throw error;
  }
}

async function imageDataUrl(userId: string, image: OutputImage) {
  const bytes = await readPrivateAssetImage(
    userId,
    image.outputKey,
    image.outputHash
  );
  return `data:${image.mimeType};base64,${bytes.toString("base64")}`;
}

export async function generatePrivateShotVideo(input: {
  muse?: import("@/lib/video-board-muse").MuseTransport;
  userId: string;
  image?: OutputImage;
  previousVideo?: VideoParent;
  references?: AssetVideoInput["references"];
  config: AIServiceConfig;
  prompt: string;
  duration: number;
  aspectRatio?: AspectRatio;
  trim: boolean;
  referencePromptCompiled?: boolean;
  resumeTaskId?: string;
  onTaskSubmitted?: (taskId: string) => Promise<void>;
  shootingUnit?: boolean;
  onMusePrompt?: (submitted: string, gateway?: string) => void;
  workflow?: "video-board";
  projectId?: string;
  allowAccountSwitch?: boolean;
}) {
  if (
    input.config.protocol === "jimeng-cli" &&
    input.workflow !== "video-board"
  )
    videoConflict("即梦视频请在支持原任务续查的视频画板生成。");
  if (
    input.config.protocol === "jimeng-cli" &&
    (input.image || input.previousVideo)
  )
    videoConflict(
      "即梦直出通道仅支持普通参考图，请关闭固定首帧或上一镜尾帧衔接。"
    );
  const temp = await mkdtemp(join(tmpdir(), "asset-shot-video-"));
  try {
    let imageUrl =
      input.image && (await imageDataUrl(input.userId, input.image));
    let firstFrameHash: string | undefined;
    if (input.previousVideo) {
      const { file } = await privateDerivedFilePath(
        input.userId,
        input.previousVideo.outputKey,
        input.previousVideo.outputHash
      );
      const frame = join(temp, "tail.png");
      // 顺序解码视频流，覆盖写出最后一张画面，音轨长短不影响取帧。
      await runFFmpeg([
        "-i",
        file,
        "-map",
        "0:v:0",
        "-update",
        "1",
        "-y",
        frame,
      ]);
      const bytes = await readFile(frame);
      if (!bytes.length)
        throw new Error("上一镜最后一帧读取失败，请检查源视频后重试。");
      firstFrameHash = createHash("sha256").update(bytes).digest("hex");
      imageUrl = `data:image/png;base64,${bytes.toString("base64")}`;
    }
    const options = {
      imageUrl,
      prompt: input.prompt,
      duration: input.duration,
      aspectRatio: input.aspectRatio,
      config: input.config,
    };
    let source = join(temp, "source.mp4");
    if (input.config.protocol === "jimeng-cli") {
      const refs = input.references ?? [];
      await generateJimengVideoToFile(
        {
          ...options,
          imageUrl: "",
          prompt: [
            input.prompt,
            ...(input.referencePromptCompiled
              ? []
              : refs.map(
                  ({ name, kind }, index) =>
                    `[图${index + 1}] ${{ character: "角色", location: "场景", prop: "道具" }[kind]}参考：${name}`
                )),
          ].join("\n"),
          referenceImages: await Promise.all(
            refs.map((ref) => imageDataUrl(input.userId, ref))
          ),
          resumeTaskId: input.resumeTaskId,
          onTaskSubmitted: input.onTaskSubmitted,
        },
        input.config,
        source
      );
    } else if (input.config.protocol === "minimax2api") {
      await generateMinimaxVideoToFile(
        {
          ...options,
          imageUrl: imageUrl ?? "",
          referenceImages: await Promise.all(
            (input.references ?? []).map((ref) =>
              imageDataUrl(input.userId, ref)
            )
          ),
          resumeTaskId: input.resumeTaskId,
        },
        input.config,
        source
      );
    } else if (input.config.protocol === "muse2api") {
      const refs = input.references ?? [];
      const labels = input.referencePromptCompiled
        ? []
        : refs.map(
            ({ name, kind }, index) =>
              `[图${index + (imageUrl ? 2 : 1)}] ${{ character: "角色", location: "场景", prop: "道具" }[kind]}参考：${name}`
          );
      await generateMuseVideoToFile(
        {
          muse: input.muse,
          shootingUnit: input.shootingUnit,
          onMusePrompt: input.onMusePrompt,
          affinityKey: input.resumeTaskId
            ? undefined
            : await museAffinityKey(input.projectId),
          allowAccountSwitch: input.allowAccountSwitch,
          ...options,
          prompt: [input.prompt, ...labels].join("\n"),
          referenceImages: await Promise.all(
            refs.map((ref) => imageDataUrl(input.userId, ref))
          ),
          resumeTaskId: input.resumeTaskId,
          onTaskSubmitted: input.onTaskSubmitted,
        },
        input.config,
        source
      );
    } else {
      if (!imageUrl) throw new Error("请选择一个图生视频首帧。");
      if (isPrivateAsyncFrameModel(input.config)) {
        const bytes = Buffer.from(
          imageUrl.slice(imageUrl.indexOf(",") + 1),
          "base64"
        );
        const jpeg = await sharp(bytes)
          .resize({
            width: 1536,
            height: 1536,
            fit: "inside",
            withoutEnlargement: true,
          })
          .jpeg({ quality: 92 })
          .toBuffer();
        const grant = await issueProviderFrameGrant(jpeg, input.config);
        try {
          await generateAsyncVideoToFile(
            {
              ...options,
              imageUrl: grant.url,
              duration:
                input.config.model === SEEDANCE_PRIVATE_FRAME_MODEL
                  ? Math.max(4, input.duration)
                  : input.duration,
              resolution: "720p",
              resumeTaskId: input.resumeTaskId,
              onTaskSubmitted: input.onTaskSubmitted,
            },
            input.config,
            source
          );
        } finally {
          await grant.revoke();
        }
      } else if (input.config.protocol === "minimax") {
        const url = await minimaxVideo.generateVideo(
          {
            ...options,
            imageUrl,
            resumeTaskId: input.resumeTaskId,
            onTaskSubmitted: input.onTaskSubmitted,
          },
          input.config
        );
        source = await downloadFile(url, "source.mp4", temp);
      } else {
        const url = await flow2apiVideo.generateVideo(
          { ...options, imageUrl },
          input.config
        );
        source = await downloadFile(url, "source.mp4", temp);
      }
    }
    let seconds = await getMediaDuration(source);
    let output = source;
    if (input.trim && seconds > input.duration + 0.1) {
      output = join(temp, "trimmed.mp4");
      await writeFile(
        output,
        await trimVideoToDuration(await readFile(source), input.duration)
      );
      seconds = await getMediaDuration(output);
    }
    if (!Number.isFinite(seconds) || seconds <= 0)
      throw new Error("无法读取生成视频的时长，请重试。");
    await runFFmpeg([
      "-v",
      "error",
      "-xerror",
      "-i",
      output,
      "-map",
      "0:v:0",
      "-f",
      "null",
      "-",
    ]);
    const media = await savePrivateDerivedFile(
      input.userId,
      output,
      "video/mp4"
    );
    return {
      media,
      duration: Math.max(1, Math.round(seconds)),
      firstFrameHash,
    };
  } finally {
    await rm(temp, { recursive: true, force: true });
  }
}

export async function recordPrivateShotVideo(
  db: Prisma.TransactionClient,
  input: {
    taskId: string;
    userId: string;
    sceneId: string;
    source: AssetVideoInput;
    protocol: string;
    model: string;
    prompt: string;
    duration: number;
    aspectRatio?: AspectRatio;
    media: Awaited<ReturnType<typeof generatePrivateShotVideo>>["media"];
    firstFrameHash?: string;
  }
) {
  const { source, protocol } = input;
  const still = source.still;
  const predecessor = source.lineage[0];
  const previousVideo = predecessor && {
    sceneId: predecessor.sceneId,
    renderId: predecessor.renderId,
    outputHash: predecessor.outputHash,
    bindingId: predecessor.bindingId,
    bindingHash: predecessor.bindingHash,
    bindingEpoch: predecessor.bindingEpoch,
  };
  const manifest = {
    mode: source.mode,
    protocol,
    model: input.model,
    firstFrame: still
      ? {
          id: still.renderId,
          outputHash: still.outputHash,
          mimeType: still.mimeType,
        }
      : null,
    previousVideo: previousVideo ?? null,
    extractedFrameHash: input.firstFrameHash ?? null,
    references:
      protocol === "muse2api" ||
      protocol === "jimeng-cli" ||
      protocol === "minimax2api"
        ? source.references.map(({ id, outputHash, name, kind }) => ({
            id,
            outputHash,
            name,
            kind,
          }))
        : [],
    bindingHash: source.bindingHash,
    bindingEpoch: source.bindingEpoch,
    sourceRevisionId: source.sourceRevisionId,
    shotFingerprint: shotFingerprint(source),
    prompt: input.prompt,
    duration: input.duration,
    aspectRatio: input.aspectRatio ?? null,
  };
  const render = await recordAssetRender(
    input.userId,
    {
      sceneId: input.sceneId,
      bindingId: source.bindingId,
      kind: "video",
      inputManifest: manifest,
      inputHash: assetHash(manifest),
      outputKey: input.media.objectKey,
      outputHash: input.media.contentHash,
      parentRenderIds: [still?.renderId, previousVideo?.renderId].filter(
        (id): id is string => Boolean(id)
      ),
      jobId: input.taskId,
      scope: {
        mimeType: input.media.mimeType,
        technicalOnly: true,
        visualReview: "not_performed",
      },
    },
    db
  );
  return `/api/asset-renders/${render.id}/content`;
}
