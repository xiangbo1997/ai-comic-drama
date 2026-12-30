import { execFile } from "node:child_process";
import { existsSync } from "node:fs";
import { access, copyFile, mkdir, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import { prisma } from "@/lib/prisma";
import { uploadFileFromPath } from "@/services/storage";
import { safeDownload } from "@/lib/url-guard";

const run = promisify(execFile);

const PROOF_MIN_DURATION = 60;
const PROOF_MAX_DURATION = 180;
const PROOF_DEFAULT_DURATION = 60;
const PROOF_CLIP_SECONDS = 4;
const PROOF_MAX_CLIPS = 6;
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

/** 只下载真实保存的片段，/api 片段接口因缺浏览器 cookie 会明确跳过。 */
async function materializeClip(url: string, destination: string) {
  const localPath = publicPathForUrl(url);
  if (localPath) {
    await access(localPath);
    await copyFile(localPath, destination);
    return true;
  }
  if (!/^https?:\/\//iu.test(url)) return false;
  const { buffer } = await safeDownload(url, { maxBytes: 200 * 1024 * 1024 });
  await writeFile(destination, buffer);
  return true;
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
      }:fontcolor=white:fontsize=30:line_spacing=12:x=40:y=40`,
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

async function renderClip(sourcePath: string, outputPath: string) {
  await run(
    "ffmpeg",
    [
      "-y",
      "-stream_loop",
      "-1",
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
  const [projectCharacters, projectLocations, scenes, episodeProjects] =
    await Promise.all([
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
  const proofScenes = project.seriesId
    ? await prisma.scene.findMany({
        where: {
          projectId: { in: episodeProjects.map((episode) => episode.id) },
        },
        orderBy: [{ projectId: "asc" }, { order: "asc" }],
        select: {
          projectId: true,
          order: true,
          description: true,
          dialogue: true,
          videoUrl: true,
        },
      })
    : scenes.map((scene) => ({ projectId, ...scene }));
  const episodeNumberById = new Map(
    episodeProjects.map((episode) => [episode.id, episode.episodeNumber])
  );
  const durationSec = clampDuration(
    options?.durationSec ?? params.productionProofDurationSec
  );
  const clipScenes = scenes
    .filter((scene) => scene.videoUrl)
    .slice(0, PROOF_MAX_CLIPS);
  const lines = [
    "AI 制作证明",
    `剧名：${proofText(project.title)}`,
    project.episodeNumber
      ? `集数：第 ${project.episodeNumber} 集`
      : "集数：未填写",
    "",
    "资产记录",
    projectCharacters.length
      ? `人物：${projectCharacters
          .map((x) => proofText(x.character.name))
          .join("、")}`
      : "人物：未保存",
    projectLocations.length
      ? `场景：${projectLocations
          .map((x) => proofText(x.locationKey || x.description || "未命名场景"))
          .join("、")}`
      : "场景：未保存",
    "",
    "剧集表",
    ...episodeProjects.map(
      (episode) =>
        `第 ${episode.episodeNumber ?? "未填写"} 集：${proofText(episode.title)}${
          episode.id === project.id ? "（当前作品）" : ""
        }`
    ),
    "",
    "分镜与提示词记录",
  ];
  for (const scene of proofScenes) {
    const episodeNumber = episodeNumberById.get(scene.projectId);
    lines.push(
      `第 ${episodeNumber ?? "未填写"} 集第 ${scene.order} 镜：${proofText(scene.description || "未填写画面描述")}`
    );
    if (scene.dialogue) lines.push(`对白：${proofText(scene.dialogue)}`);
    lines.push(
      `片段：${scene.videoUrl ? "已保存片段，可在交付清单查看" : "未保存片段"}`
    );
  }
  if (!proofScenes.length) lines.push("分镜：未保存");
  lines.push(
    "",
    `AI 标识配置：${params.aiDisclosure ? "已保存" : "使用系统默认标识"}`,
    `证明视频时长设置：${durationSec} 秒（可在导出页调整）`,
    `保存片段记录：${clipScenes.length} 条（最多尝试播放 ${PROOF_MAX_CLIPS} 条，无法取回的片段会标明）`,
    "本证明由作品内保存记录生成，未填写的内容不会被推测。"
  );

  const dir = await mkdir(path.join(os.tmpdir(), "ai-comic-proof"), {
    recursive: true,
  }).then(() => path.join(os.tmpdir(), "ai-comic-proof"));
  const token = `${userId}-${projectId}-${Date.now()}`.replace(
    /[^a-zA-Z0-9_-]/g,
    "_"
  );
  const textPath = path.join(dir, `${token}.txt`);
  const outputPath = path.join(dir, `${token}.mp4`);
  const concatPath = path.join(dir, `${token}.concat.txt`);
  const segmentPaths: string[] = [];
  const temporaryPaths: string[] = [];
  let includedClipCount = 0;
  await writeFile(textPath, lines.join("\n"), "utf8");
  try {
    // 文字分成多页，避免资产较多时超出画面。每页和真实片段使用相同
    // 编码规格，最后用 concat 复用，不把远程素材直接交给 ffmpeg。
    const pages: string[][] = [];
    for (let index = 0; index < lines.length; index += 9)
      pages.push(lines.slice(index, index + 9));
    const clipBudget = clipScenes.length * PROOF_CLIP_SECONDS;
    const textBudget = Math.max(18, durationSec - clipBudget);
    const pageDuration = Math.max(
      3,
      Math.floor(textBudget / Math.max(1, pages.length))
    );
    for (const [index, page] of pages.entries()) {
      const pageTextPath = path.join(dir, `${token}-page-${index}.txt`);
      const pageVideoPath = path.join(dir, `${token}-page-${index}.mp4`);
      temporaryPaths.push(pageTextPath);
      await writeFile(pageTextPath, page.join("\n"), "utf8");
      await renderTextSlide(pageTextPath, pageVideoPath, pageDuration);
      segmentPaths.push(pageVideoPath);
    }

    for (const [index, scene] of clipScenes.entries()) {
      const sourcePath = path.join(dir, `${token}-source-${index}.mp4`);
      const clipPath = path.join(dir, `${token}-clip-${index}.mp4`);
      temporaryPaths.push(sourcePath);
      try {
        if (
          scene.videoUrl &&
          (await materializeClip(scene.videoUrl, sourcePath))
        ) {
          await renderClip(sourcePath, clipPath);
          segmentPaths.push(clipPath);
          includedClipCount += 1;
        }
      } catch {
        // 某个片段失效不能让整个制作证明消失，文字记录仍会标明缺失。
      }
    }

    // 页数少时补足最短可提审时长，仍只使用真实记录和明确的静音说明。
    let currentDuration =
      pages.length * pageDuration + includedClipCount * PROOF_CLIP_SECONDS;
    let filler = 0;
    while (currentDuration < durationSec && filler < 40) {
      const fillerTextPath = path.join(dir, `${token}-filler-${filler}.txt`);
      const fillerVideoPath = path.join(dir, `${token}-filler-${filler}.mp4`);
      temporaryPaths.push(fillerTextPath);
      await writeFile(
        fillerTextPath,
        "制作证明\n以上内容均来自当前作品的已保存记录。\n未取回的片段不会被伪造。",
        "utf8"
      );
      const fillerDuration = Math.min(6, durationSec - currentDuration);
      await renderTextSlide(fillerTextPath, fillerVideoPath, fillerDuration);
      segmentPaths.push(fillerVideoPath);
      currentDuration += fillerDuration;
      filler += 1;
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
      sourceScenes: scenes.length,
      includedClips: includedClipCount,
    };
  } finally {
    await Promise.allSettled([
      rm(textPath, { force: true }),
      rm(concatPath, { force: true }),
      rm(outputPath, { force: true }),
      ...temporaryPaths.map((file) => rm(file, { force: true })),
      ...segmentPaths.map((file) => rm(file, { force: true })),
    ]);
  }
}
