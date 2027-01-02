/**
 * POST /api/projects/[id]/cover
 *
 * 平台竖屏封面确定性合成（红果/抖音审核链条覆盖封面）：已有图（分镜图 / 主角
 * 定妆图）做底 + 中文大字剧名，产出 1080×1920 竖屏封面并落库到 Project.coverImageUrl。
 * 零 AI 成本 → 免费功能，不扣积分。
 *
 * 安全四件套（对齐生成类端点惯例）：
 * - session 校验 + 项目归属；
 * - zod 入参（sourceImageUrl? / title? / subtitle?，长度上限）；
 * - title/subtitle 过 content-safety（对齐平台封面标题审核，block → 400）；
 * - rateLimiters.export（与导出同档，封面合成也是每次一记 ffmpeg，按小时限流）。
 *
 * 底图不接受任意 URL：sourceImageUrl 必须命中「本项目分镜 imageUrl ∪ 关联角色
 * 定妆图」白名单（resolveCoverSource 内校验），杜绝 SSRF。缺省自动解析主角定妆图。
 */

import { auth } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import { rateLimiters, rateLimitHeaders } from "@/lib/rate-limit";
import { contentSafetyMiddleware } from "@/lib/content-safety";
import { clipFrameUrl, findClipFrame, isClipFrame } from "@/lib/clip-frame";
import { resolveCoverSource } from "@/lib/cover";
import { filmName } from "@/lib/video-workspaces";
import { videoEditTimelineData } from "@/services/video-edit";
import { generateProjectCover } from "@/services/cover";
import { adoptAssetProjectCover } from "@/services/assets/downstream";
import { deleteFile } from "@/services/storage";
import { runWithGenerationSlot } from "@/lib/generation-concurrency";
import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { createLogger } from "@/lib/logger";

const log = createLogger("api:projects:[id]:cover");

// 封面合成走 ffmpeg（下载底图 + 烧字），比普通请求耗时；声明 maxDuration 兜底。
export const maxDuration = 120;

const RequestSchema = z.object({
  // 底图 URL（白名单校验在 resolveCoverSource；这里仅长度上限防滥用）
  sourceImageUrl: z.string().trim().max(2048).optional(),
  // 剧名主字（缺省用项目名）；封面是标语，钳 40 字上限
  title: z.string().trim().max(40).optional(),
  // 副题（缺省系列集数「第 N 集」）；钳 30 字上限
  subtitle: z.string().trim().max(30).optional(),
});

interface RouteParams {
  params: Promise<{ id: string }>;
}

export async function POST(request: NextRequest, { params }: RouteParams) {
  try {
    const session = await auth();
    const { id } = await params;

    if (!session?.user?.id) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }
    const userId = session.user.id;

    // 限流（与导出同档：每小时 10 次）
    const rl = await rateLimiters.export(request, userId);
    if (!rl.success) {
      return NextResponse.json(
        { error: "请求过于频繁，请稍后再试", retryAfter: rl.retryAfter },
        { status: 429, headers: rateLimitHeaders(rl) }
      );
    }

    // 入参校验
    const parsed = RequestSchema.safeParse(await request.json());
    if (!parsed.success) {
      return NextResponse.json(
        { error: "参数不合法", details: parsed.error.flatten() },
        { status: 400 }
      );
    }
    const { sourceImageUrl, title, subtitle } = parsed.data;

    // 内容安全：封面标题/副题对齐平台封面标题审核（无低俗）。
    // 逐条检查用户显式传入的文案；命中 block → 400 给出原因。
    for (const text of [title, subtitle]) {
      if (text && text.length > 0) {
        const check = await contentSafetyMiddleware(text, "text");
        if (!check.safe) {
          return NextResponse.json(
            {
              error: `封面文字未通过内容审核：${check.reason ?? "包含不允许的内容"}`,
              blockedKeywords: check.blockedKeywords,
            },
            { status: 400 }
          );
        }
      }
    }

    // 拉项目：标题 / 系列集数（副题缺省）+ 分镜图 + 关联角色定妆图（白名单来源）
    const project = await prisma.project.findFirst({
      where: { id, userId },
      select: {
        id: true,
        title: true,
        episodeNumber: true,
        // 旧封面 URL：新封面落库成功后删除它，避免反复重生成堆积存储孤儿
        coverImageUrl: true,
        videoEditTimeline: true,
        scenes: {
          orderBy: { order: "asc" },
          select: { imageUrl: true },
        },
        characters: {
          select: {
            character: { select: { canonicalImageUrl: true } },
          },
        },
      },
    });
    if (!project) {
      return NextResponse.json({ error: "Project not found" }, { status: 404 });
    }

    // 白名单来源集合
    const sceneImageUrls = project.scenes
      .map((s) => s.imageUrl)
      .filter((u): u is string => !!u);
    const characterCanonicalUrls = project.characters
      .map((c) => c.character.canonicalImageUrl)
      .filter((u): u is string => !!u);

    // 解析底图（白名单校验 + 缺省主角定妆图优先）。没有图的作品用剪辑里的画面。
    const { clips } = videoEditTimelineData(project.videoEditTimeline);
    const sourceUrl =
      sourceImageUrl && isClipFrame(sourceImageUrl)
        ? findClipFrame(sourceImageUrl, clips) && sourceImageUrl
        : (resolveCoverSource({
            requestedUrl: sourceImageUrl,
            characterCanonicalUrls,
            sceneImageUrls,
          }) ?? (sourceImageUrl ? null : clipFrameUrl(clips[0], "first")));
    const film = filmName(project.title);
    if (!sourceUrl) {
      // 请求了白名单外 URL，或全片无图可做底
      const reason =
        sourceImageUrl && sourceImageUrl.length > 0
          ? "这张画面不在作品里，请重新选一张"
          : "还没有能做封面的画面，先把拍好的片段放进剪辑";
      return NextResponse.json({ error: reason }, { status: 400 });
    }

    // 合成封面（ffmpeg 单帧 + 烧字 → 上传）。
    // 走全局生成闸：封面合成同样是一记 ffmpeg，与 image/video/tts/导出共用
    // 同一把 CPU 闸，避免大量封面请求与生成任务互相抢占把本机打满。
    let coverImageUrl: string;
    try {
      coverImageUrl = await runWithGenerationSlot(`cover:${project.id}`, () =>
        generateProjectCover({
          projectId: project.id,
          userId,
          sourceUrl,
          clips,
          text: {
            projectName: film.title,
            episodeNumber: project.episodeNumber ?? film.episode,
            title,
            subtitle,
          },
        })
      );
    } catch (err) {
      log.error(`封面合成失败 (project=${id}):`, err);
      return NextResponse.json(
        {
          error:
            err instanceof Error ? err.message : "封面合成失败，请稍后重试",
        },
        { status: 500 }
      );
    }

    // 落库（免费功能，不扣积分）
    // 资产源换版或另一封面先完成时保留候选，不覆盖当前封面。
    const assetCover = coverImageUrl.startsWith("/api/asset-renders/");
    const adopted = assetCover
      ? await adoptAssetProjectCover(
          userId,
          id,
          coverImageUrl,
          project.coverImageUrl
        )
      : (
          await prisma.project.updateMany({
            where: { id, userId },
            data: { coverImageUrl },
          })
        ).count === 1;
    if (!adopted)
      return NextResponse.json({
        coverImageUrl,
        adopted: false,
        message: "输入或当前封面已变化，结果已保留为历史候选",
      });

    // 旧封面清理：新封面已落库成功才删（顺序不可颠倒——先删后落库若落库失败，
    // 项目就指向一个已被删除的 URL）。fire-and-forget + 失败仅记日志，对齐
    // cleanupProjectMedia 策略：孤儿文件可后续批量清理，不该阻塞用户拿到新封面。
    // 同 URL（理论上不会，文件名带时间戳）跳过，避免自删新封面。
    const previousCover = project.coverImageUrl;
    if (
      previousCover &&
      previousCover !== coverImageUrl &&
      !previousCover.startsWith("/api/")
    ) {
      void deleteFile(previousCover).catch((err) =>
        log.warn(`旧封面清理失败 (project=${id})，留为存储孤儿:`, err)
      );
    }

    return NextResponse.json({ coverImageUrl });
  } catch (error) {
    log.error("Cover generation error:", error);
    return NextResponse.json(
      { error: "Failed to generate cover" },
      { status: 500 }
    );
  }
}
