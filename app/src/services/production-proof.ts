import { execFile } from "node:child_process";
import { existsSync } from "node:fs";
import { access, copyFile, mkdir, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import { prisma } from "@/lib/prisma";
import { uploadFileFromPath } from "@/services/storage";
import { safeDownload } from "@/lib/url-guard";
import type { VideoEditClip } from "@/lib/video-edit";
import {
  PROOF_CLIP_SECONDS,
  PROOF_PAGE_SECONDS,
  planProofPages,
  proofClipLimit,
  proofPromptPage,
} from "@/lib/production-proof";
import {
  createAssetMediaDownloader,
  snapshotAssetDownstream,
  videoBoardResultId,
} from "@/services/assets/downstream";
import { createVideoEditDownloader } from "@/services/video-edit-import";
import { videoEditTimelineData } from "@/services/video-edit";
import { aigcMetadataArgs } from "@/services/video-synthesis/aigc-metadata";

const run = promisify(execFile);

const PROOF_MIN_DURATION = 60;
const PROOF_MAX_DURATION = 180;
const PROOF_DEFAULT_DURATION = 60;
const CJK_FONT = "/usr/share/fonts/truetype/wqy/wqy-zenhei.ttc";

function clampDuration(value: unknown) {
  const numeric = Number(value);
  if (!Number.isFinite(numeric)) return PROOF_DEFAULT_DURATION;
  return Math.min(
    PROOF_MAX_DURATION,
    Math.max(PROOF_MIN_DURATION, Math.round(numeric))
  );
}

/** 制作证明不携带账号、密钥、邮箱、网关地址或内部编号。 */
function proofText(value: string) {
  return value
    .replace(/sk-[A-Za-z0-9_-]{8,}/gu, "[已隐藏密钥]")
    .replace(/[A-Fa-f0-9]{32,}/gu, "[已隐藏编号]")
    .replace(/[\w.+-]+@[\w.-]+\.[A-Za-z]{2,}/gu, "[已隐藏邮箱]")
    .replace(/(?<!\d)1[3-9]\d{9}(?!\d)/gu, "[已隐藏联系方式]")
    .replace(/https?:\/\/\S+/giu, "[已隐藏地址]")
    .replace(
      /(账号|账户|邮箱|密钥|积分|网关地址|内部编号)\s*[：:=]\s*[^，。；;\s]+/gu,
      "$1：[已隐藏]"
    );
}

function publicPathForUrl(url: string) {
  if (!url.startsWith("/")) return null;
  const root = path.resolve(process.cwd(), "public");
  const candidate = path.resolve(root, `.${url}`);
  if (candidate !== root && !candidate.startsWith(`${root}${path.sep}`)) {
    return null;
  }
  return candidate;
}

/** 只取真实保存的片段。画板成片和导入素材从私有存储读取，并核对归属和哈希。 */
async function materializeClip(
  userId: string,
  projectId: string,
  shot: ProofShot,
  directory: string,
  filename: string
) {
  const url = shot.url!;
  const destination = path.join(directory, filename);
  if (url.startsWith("/api/")) {
    const snapshot = await snapshotAssetDownstream(
      userId,
      projectId,
      { url },
      shot.clip?.importedMedia ? [] : [url]
    );
    await createVideoEditDownloader(
      userId,
      shot.clip ? [shot.clip] : [],
      createAssetMediaDownloader(userId, snapshot)
    )(url, filename, directory);
    return destination;
  }
  const localPath = publicPathForUrl(url);
  if (localPath) {
    await access(localPath);
    await copyFile(localPath, destination);
    return destination;
  }
  if (!/^https?:\/\//iu.test(url)) throw new Error("片段地址不受支持");
  const { buffer } = await safeDownload(url, { maxBytes: 200 * 1024 * 1024 });
  await writeFile(destination, buffer);
  return destination;
}

type ProofShot = {
  name: string;
  description?: string | null;
  dialogue?: string | null;
  url?: string | null;
  startMs?: number;
  clip?: VideoEditClip;
  /** 当次实际提交给视频模型的提示词 */
  prompt?: string;
};

function shotResultId(url: string | null | undefined, resultId?: string) {
  if (resultId) return resultId;
  try {
    return url ? videoBoardResultId(url) : null;
  } catch {
    return null;
  }
}

/** 从生成记录取当次提交的提示词，不用后来改过的镜头文字代替。 */
async function submittedPrompts(
  userId: string,
  projectId: string,
  ids: string[]
) {
  if (!ids.length) return new Map<string, string>();
  const rows = await prisma.$queryRaw<{ id: string; prompt: string | null }[]>`
    SELECT c.id, COALESCE(g.snapshot->'promptReceipt'->>'submitted', g.snapshot->>'submissionPrompt', g.snapshot->>'compiledPrompt') AS prompt
    FROM "VideoBoardCandidate" c JOIN "VideoBoardGeneration" g ON g.id=c."groupId"
    WHERE g."userId"=${userId} AND g."projectId"=${projectId} AND c.id = ANY(${ids})`;
  return new Map(
    rows.flatMap((row) => (row.prompt?.trim() ? [[row.id, row.prompt]] : []))
  );
}

function shotRecord(shot: ProofShot) {
  return [
    "",
    shot.name,
    shot.prompt
      ? `提交的提示词：${proofText(shot.prompt)}`
      : `画面描述（未保存提交内容）：${proofText(shot.description || "未填写")}`,
    ...(shot.dialogue ? [`对白：${proofText(shot.dialogue)}`] : []),
    `片段：${shot.url ? "已保存" : "未保存"}`,
  ];
}

async function renderTextSlide(
  textPath: string,
  outputPath: string,
  duration: number
) {
  await run(
    "ffmpeg",
    [
      "-y",
      "-f",
      "lavfi",
      "-i",
      "color=c=black:s=720x1280:r=25",
      "-t",
      String(duration),
      "-vf",
      `drawtext=textfile=${textPath}${
        existsSync(CJK_FONT) ? `:fontfile=${CJK_FONT}` : ""
      }:expansion=none:fontcolor=white:fontsize=28:line_spacing=14:x=40:y=40`,
      "-an",
      "-c:v",
      "libx264",
      "-pix_fmt",
      "yuv420p",
      outputPath,
    ],
    { timeout: 120_000 }
  );
}

async function renderClip(sourcePath: string, outputPath: string, startMs = 0) {
  await run(
    "ffmpeg",
    [
      "-y",
      "-stream_loop",
      "-1",
      "-ss",
      (startMs / 1000).toFixed(3),
      "-i",
      sourcePath,
      "-t",
      String(PROOF_CLIP_SECONDS),
      "-vf",
      "scale=720:1280:force_original_aspect_ratio=decrease,pad=720:1280:(ow-iw)/2:(oh-ih)/2,setsar=1",
      "-r",
      "25",
      "-an",
      "-c:v",
      "libx264",
      "-pix_fmt",
      "yuv420p",
      outputPath,
    ],
    { timeout: 120_000 }
  );
}

/**
 * 生成提审用制作证明。内容只来自当前作品已保存的记录，缺少片段时明确写出，
 * 不把提示词、资产或任务编号补写成事实。视频是可播放的说明片，只有经过
 * 安全下载并成功转码的片段才会拼入，无法取回的片段会在文字页明确说明。
 */
export async function createProductionProof(
  userId: string,
  projectId: string,
  options?: { durationSec?: number }
) {
  const project = await prisma.project.findFirst({
    where: { id: projectId, userId },
    select: {
      id: true,
      title: true,
      episodeNumber: true,
      seriesId: true,
      generationParams: true,
    },
  });
  if (!project) throw new Error("作品不存在或无权访问");

  // Prisma 7 的 adapter 类型在同一个 select 中展开一对多关系时会丢失
  // 关系字段的推断。分开读取既保留租户条件，也避免把过时客户端的关系
  // 类型传播到后面的证明内容。
  const [
    projectCharacters,
    projectLocations,
    scenes,
    timeline,
    assets,
    episodeProjects,
  ] = await Promise.all([
    prisma.projectCharacter.findMany({
      where: { projectId },
      select: { character: { select: { name: true } } },
    }),
    prisma.projectLocation.findMany({
      where: { projectId },
      select: { locationKey: true, description: true },
      orderBy: { createdAt: "asc" },
    }),
    prisma.scene.findMany({
      where: { projectId },
      orderBy: { order: "asc" },
      select: {
        order: true,
        description: true,
        dialogue: true,
        videoUrl: true,
      },
    }),
    prisma.videoEditTimeline.findUnique({ where: { projectId } }),
    prisma.libraryAssetInstance.findMany({
      where: { projectId, userId },
      select: { name: true, asset: { select: { kind: true } } },
      orderBy: { createdAt: "asc" },
    }),
    project.seriesId
      ? prisma.project.findMany({
          where: { seriesId: project.seriesId, userId },
          orderBy: [{ episodeNumber: "asc" }, { createdAt: "asc" }],
          select: { title: true, episodeNumber: true, id: true },
        })
      : Promise.resolve([
          {
            id: project.id,
            title: project.title,
            episodeNumber: project.episodeNumber,
          },
        ]),
  ]);

  const params =
    project.generationParams && typeof project.generationParams === "object"
      ? (project.generationParams as Record<string, unknown>)
      : {};
  const durationSec = clampDuration(
    options?.durationSec ?? params.productionProofDurationSec
  );
  // 有时间线时以成片正在使用的片段为准，画板作品的分镜表里没有视频地址。
  const clips = videoEditTimelineData(timeline).clips;
  const shots: ProofShot[] = clips.length
    ? clips.map((clip, index) => ({
        name: `第 ${index + 1} 段`,
        dialogue: clip.dialogue,
        description: scenes.find((scene) => scene.order === clip.sourceOrder)
          ?.description,
        url: clip.videoUrl,
        startMs: clip.startMs,
        clip,
      }))
    : scenes.map((scene) => ({
        name: `第 ${scene.order} 镜`,
        dialogue: scene.dialogue,
        description: scene.description,
        url: scene.videoUrl,
      }));
  const prompts = await submittedPrompts(
    userId,
    projectId,
    shots.flatMap((shot) => shotResultId(shot.url, shot.clip?.resultId) ?? [])
  );
  for (const shot of shots)
    shot.prompt = prompts.get(
      shotResultId(shot.url, shot.clip?.resultId) ?? ""
    );

  const names = (kind: string) => [
    ...new Set(
      assets.filter((item) => item.asset.kind === kind).map((item) => item.name)
    ),
  ];
  const characters = [
    ...new Set([
      ...projectCharacters.map((item) => item.character.name),
      ...names("character"),
    ]),
  ];
  const locations = [
    ...new Set([
      ...projectLocations.map(
        (item) => item.locationKey || item.description || "未命名场景"
      ),
      ...names("location"),
    ]),
  ];
  const list = (items: string[]) =>
    items.length ? items.map(proofText).join("、") : "未保存";
  const head = [
    "AI 制作证明",
    `剧名：${proofText(project.title)}`,
    `集数：${project.episodeNumber ? `第 ${project.episodeNumber} 集` : "未填写"}`,
    `镜头：${shots.length} 个，已保存视频 ${shots.filter((shot) => shot.url).length} 个`,
    `AI 标识配置：${params.aiDisclosure ? "已保存" : "使用系统默认标识"}`,
    "本证明由作品内保存的记录生成，没有填写的内容不会推测。",
    "",
    "资产记录",
    `人物：${list(characters)}`,
    `场景：${list(locations)}`,
    `道具：${list(names("prop"))}`,
    "",
    "剧集表",
    ...episodeProjects.map(
      (episode) =>
        `第 ${episode.episodeNumber ?? "未填写"} 集：${proofText(episode.title)}${
          episode.id === project.id ? "（当前作品）" : ""
        }`
    ),
    "",
    "本集分镜与提示词记录",
    ...(shots.length ? [] : ["未保存"]),
  ];

  const dir = await mkdir(path.join(os.tmpdir(), "ai-comic-proof"), {
    recursive: true,
  }).then(() => path.join(os.tmpdir(), "ai-comic-proof"));
  const token = `${userId}-${projectId}-${Date.now()}`.replace(
    /[^a-zA-Z0-9_-]/g,
    "_"
  );
  const outputPath = path.join(dir, `${token}.mp4`);
  const concatPath = path.join(dir, `${token}.concat.txt`);
  const segmentPaths: string[] = [];
  const temporaryPaths: string[] = [];
  let currentDuration = 0;
  let includedClipCount = 0;
  let slideCount = 0;
  // 每页和真实片段使用相同编码规格，最后用 concat 复用。
  const addSlide = async (rows: string[], seconds: number) => {
    const slideText = path.join(dir, `${token}-page-${slideCount}.txt`);
    const slideVideo = path.join(dir, `${token}-page-${slideCount}.mp4`);
    slideCount += 1;
    temporaryPaths.push(slideText, slideVideo);
    await writeFile(slideText, rows.join("\n"), "utf8");
    await renderTextSlide(slideText, slideVideo, seconds);
    segmentPaths.push(slideVideo);
    currentDuration += seconds;
  };
  try {
    const clipSlides: Array<{ page: string[]; clipPath: string }> = [];
    const missing: string[] = [];
    const limit = proofClipLimit(durationSec);
    for (const [index, shot] of shots.entries()) {
      if (clipSlides.length >= limit) break;
      // 每次失败都可能要等下载超时，尝试次数和展示数量一起封顶。
      if (missing.length >= limit) break;
      if (!shot.url) continue;
      const filename = `${token}-source-${index}.mp4`;
      const clipPath = path.join(dir, `${token}-clip-${index}.mp4`);
      temporaryPaths.push(path.join(dir, filename), clipPath);
      try {
        const source = await materializeClip(
          userId,
          projectId,
          shot,
          dir,
          filename
        );
        await renderClip(source, clipPath, shot.startMs);
        clipSlides.push({
          page: shot.prompt
            ? proofPromptPage(
                `${shot.name} · 提交给视频模型的提示词`,
                proofText(shot.prompt)
              )
            : proofPromptPage(
                `${shot.name} · 画面描述（未保存提交内容）`,
                proofText(shot.description || "未填写")
              ),
          clipPath,
        });
      } catch {
        // 某个片段失效不能让整个制作证明消失，在文字里写明。
        missing.push(shot.name);
      }
    }
    if (missing.length)
      head.splice(
        6,
        0,
        `以下片段暂时无法读取，没有播放画面：${missing.join("、")}`
      );

    const clipSeconds =
      clipSlides.length * (PROOF_PAGE_SECONDS + PROOF_CLIP_SECONDS);
    const textSeconds = durationSec - clipSeconds;
    const { pages, omitted } = planProofPages(
      head,
      shots.map(shotRecord),
      Math.floor(textSeconds / PROOF_PAGE_SECONDS)
    );
    // 页数少时延长每页停留，总时长始终等于用户选择的时长。
    const perPage = Math.floor(textSeconds / pages.length);
    for (const [index, page] of pages.entries())
      await addSlide(
        page,
        index === pages.length - 1
          ? textSeconds - perPage * (pages.length - 1)
          : perPage
      );
    for (const { page, clipPath } of clipSlides) {
      await addSlide(page, PROOF_PAGE_SECONDS);
      segmentPaths.push(clipPath);
      currentDuration += PROOF_CLIP_SECONDS;
      includedClipCount += 1;
    }

    if (!segmentPaths.length) throw new Error("没有可生成的制作证明内容");
    await writeFile(
      concatPath,
      segmentPaths
        .map((segment) => `file '${segment.replace(/'/g, "'\\''")}'`)
        .join("\n"),
      "utf8"
    );
    await run(
      "ffmpeg",
      [
        "-y",
        "-f",
        "concat",
        "-safe",
        "0",
        "-i",
        concatPath,
        "-c",
        "copy",
        ...aigcMetadataArgs(token),
        "-movflags",
        "+faststart+use_metadata_tags",
        outputPath,
      ],
      { timeout: 180_000 }
    );
    const uploaded = await uploadFileFromPath(outputPath, {
      fileName: `production-proof-${projectId}.mp4`,
      contentType: "video/mp4",
      fileType: "video",
      userId,
      projectId,
    });
    return {
      ...uploaded,
      duration: currentDuration,
      sourceScenes: shots.length,
      includedClips: includedClipCount,
      unavailableClips: missing.length,
      omittedShots: omitted,
    };
  } finally {
    await Promise.allSettled([
      rm(concatPath, { force: true }),
      rm(outputPath, { force: true }),
      ...temporaryPaths.map((file) => rm(file, { force: true })),
    ]);
  }
}
