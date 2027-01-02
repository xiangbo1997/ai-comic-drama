import {
  filmOpening,
  missingOpening,
  openingValues,
  type FilmOpening,
  type FilmReview,
} from "@/lib/director-film";
import { reviewEncodedFilm } from "./director/reviewers/film";
import type { Prisma } from "@prisma/client";
import { stableHash } from "@/lib/stable-hash";
import { compositionBinding } from "./video-composition-manifest";
import type { RenderPlan } from "@/lib/video-cue-sheet";
import {
  buildSubtitleSourceText,
  cueSubtitleWindows,
} from "@/lib/subtitle-segments";
import { prisma } from "@/lib/prisma";
import { AssetStoreError } from "@/services/assets/store";
import { NextResponse } from "next/server";
import type { Scene } from "@prisma/client";
import {
  synthesizeVideoToPath,
  resolveOutputDimensions,
  type ExportOptions,
  type SceneMedia,
} from "@/services/video-synthesis";
import {
  consumeVerifiedExport,
  ExportVerificationError,
} from "@/services/export-verification";
import { uploadFileFromPath } from "@/services/storage";
import {
  createAssetMediaDownloader,
  saveAssetDerivedResult,
  snapshotAssetDownstream,
  assertAssetSceneOutputsCurrent,
  type AssetDownstreamSnapshot,
} from "@/services/assets/downstream";
import { runWithGenerationSlot } from "@/lib/generation-concurrency";
import { mergeProgressIntoOutput } from "@/lib/export-progress";
import {
  DEFAULT_SUBTITLE_STYLE,
  DEFAULT_WATERMARK,
  type SubtitleStyle,
  type Watermark,
} from "@/types/export-style";
import { resolveLutPreset, type ColorGrade } from "@/lib/color-grade";
import {
  buildTitleCards,
  remapTransitionsByKeepMask,
  TITLE_CARD_SCENE_ID,
  END_CARD_SCENE_ID,
  type TitleCardsConfig,
  type CardLine,
} from "@/lib/title-cards";
import type { AiDisclosure } from "@/lib/ai-disclosure";
import { resolveEpisodeEndingHook } from "@/lib/series";
import { parseStoryBible } from "@/types/series-bible";
import { applySubtitleOverrides } from "@/lib/subtitle-overrides";
import { selectSceneVisuals, missingMotionImages } from "@/lib/scene-visuals";
import {
  buildPublishPreflight,
  type PublishPreflightResult,
} from "@/lib/publish-preflight";
import {
  videoEditExportCoverage,
  applyVideoEditTimeline,
  videoEditTransitions,
  type VideoEditClip,
  videoEditDuration,
} from "@/lib/video-edit";
import { createVideoEditDownloader } from "@/services/video-edit-import";
import { clipFrameUrl, isClipFrame } from "@/lib/clip-frame";
import { normalizeGenerationParams } from "@/lib/generation-params-normalize";
import { filmName } from "@/lib/video-workspaces";
import { videoEditTimelineData } from "@/services/video-edit";
import { WritingHttpError } from "@/services/screenplay/errors";
import {
  assertExportBinding,
  timelineAuditBinding,
  type TimelineAuditBinding,
} from "./export-media-review";

import { createLogger } from "@/lib/logger";
const log = createLogger("api:projects:[id]:export");

function renderReceipt(plan?: RenderPlan) {
  if (!plan) return {};
  const renderPlan = JSON.parse(JSON.stringify(plan));
  return { renderPlan, renderPlanHash: stableHash(renderPlan) };
}

function editCoverageForAgent(scenes: Pick<Scene, "videoUrl">[]) {
  return scenes.length > 0 && scenes.every((scene) => !!scene.videoUrl);
}

// 只有环境声的导入片段也需避免丢轨，但不能把有意静音当作缺失对白。
function audioExpectation(scenes: SceneMedia[], includeAudio: boolean) {
  const dialogue =
    includeAudio &&
    scenes.some(
      (scene) =>
        !!(
          scene.audioUrl ||
          (scene.videoUrl && (scene.dialogue || scene.narration))
        )
    );
  const requireAudio =
    dialogue ||
    (includeAudio && scenes.some((scene) => scene.videoTrim?.hasEmbeddedAudio));
  return {
    requireAudio,
    ...(requireAudio && !dialogue && { dialogue: false }),
  };
}

async function assertOpening(
  userId: string,
  projectId: string,
  opening: FilmOpening
) {
  const project = await prisma.project.findFirst({
    where: { id: projectId, userId, user: { status: "ACTIVE" } },
    select: { title: true, generationParams: true },
  });
  if (
    !project ||
    stableHash(openingValues(project.title, project.generationParams)) !==
      stableHash(opening)
  )
    throw new WritingHttpError(
      "合成期间片头信息已变化，请重新确认后导出。",
      409
    );
}

// 导出项目视频
type ProjectVideoExportRequest = {
  format?: ExportOptions["format"];
  quality?: ExportOptions["quality"];
  includeSubtitles?: boolean;
  includeAudio?: boolean;
  sync?: boolean;
  subtitleStyle?: Partial<SubtitleStyle>;
  watermark?: Partial<Watermark>;
  colorGrade?: Partial<ColorGrade>;
  titleCard?: boolean;
  endCard?: boolean;
  aiDisclosure?: Partial<AiDisclosure>;
  videoEditVersion?: number;
  videoEditScope?: "full" | "preview" | "timeline";
};

export async function exportProjectVideo(
  userId: string,
  id: string,
  body: () => Promise<ProjectVideoExportRequest>,
  operationId?: string,
  guard?: (tx: Prisma.TransactionClient) => Promise<void>,
  auditHash?: string
) {
  try {
    const {
      format = "mp4",
      quality = "720p",
      includeSubtitles = true,
      includeAudio = true,
      sync = false, // 是否同步处理（默认异步）
      // 可选：由前端直接覆盖样式，优先级高于 generationParams
      subtitleStyle: bodySubtitleStyle,
      watermark: bodyWatermark,
      // 批6：调色 / 片头尾卡的 body 覆盖（与 subtitleStyle 同优先级模式）
      colorGrade: bodyColorGrade,
      titleCard: bodyTitleCard,
      endCard: bodyEndCard,
      // AI 生成内容提示标识（合规，第三十四条）的 body 覆盖
      aiDisclosure: bodyAiDisclosure,
      videoEditVersion,
      videoEditScope,
    } = await body();

    // 获取项目和所有分镜（含 generationParams 以读取样式配置）。
    // seriesId/episodeNumber + series.storyBible 供片头/片尾卡（批6）：
    // 系列项目默认开双卡，片尾钩子文案取本集在圣经里的 endingHook。
    const project = await prisma.project.findFirst({
      where: { id, userId },
      select: {
        id: true,
        title: true,
        aspectRatio: true,
        status: true,
        generationParams: true,
        seriesId: true,
        episodeNumber: true,
        series:
          videoEditScope === "timeline"
            ? false
            : {
                select: { storyBible: true },
              },
        scenes:
          videoEditScope === "timeline"
            ? false
            : {
                orderBy: { order: "asc" },
              },
      },
    });

    if (!project) {
      return NextResponse.json({ error: "Project not found" }, { status: 404 });
    }

    const scenes = project.scenes ?? [];
    const usesVideoEdit = videoEditVersion !== undefined;
    const editTimeline = usesVideoEdit
      ? videoEditTimelineData(
          await prisma.videoEditTimeline.findUnique({
            where: { projectId: id },
          })
        )
      : null;
    if (editTimeline && editTimeline.version !== videoEditVersion)
      return NextResponse.json(
        { error: "剪辑已更新，请重新读取时间线后导出" },
        { status: 409 }
      );
    if (
      videoEditScope !== undefined &&
      (!editTimeline ||
        (videoEditScope !== "full" &&
          videoEditScope !== "preview" &&
          videoEditScope !== "timeline"))
    )
      return NextResponse.json(
        { error: "请选择当前时间线的导出范围" },
        { status: 400 }
      );
    const coverage =
      editTimeline && videoEditScope !== "timeline"
        ? videoEditExportCoverage(scenes, editTimeline.clips)
        : undefined;
    if (videoEditScope === "full" && coverage?.missing.length)
      return NextResponse.json(
        {
          error: `完整集缺少分镜 ${coverage.missing.join("、")}。请加入缺失镜头，或导出部分预览。`,
          coverage,
        },
        { status: 409 }
      );

    // 只有服务端提供的导演操作编号或完整集导出触发交付检查，普通剪辑预览保持原样。
    const requireOpening = !!operationId || videoEditScope === "full";
    const opening = filmOpening.safeParse(
      openingValues(project.title, project.generationParams)
    ).data;
    const directorOpening = requireOpening ? opening : undefined;
    const binding = editTimeline
      ? await timelineAuditBinding(userId, id, editTimeline)
      : null;
    const checkReplay = (input: unknown) => {
      const hash = (input as { openingHash?: string } | null)?.openingHash;
      if (hash && (!directorOpening || hash !== stableHash(directorOpening)))
        throw new WritingHttpError("片头已更新，请用本次片头重新合成。", 409);
      const saved = (input as { timelineAuditKey?: string } | null)
        ?.timelineAuditKey;
      if (saved !== binding?.key && (saved || binding?.reviewIds.length))
        throw new WritingHttpError(
          "原导出任务与本次剪辑或审核不一致，请重新确认。",
          409
        );
    };
    if (operationId) {
      const prior = await prisma.generationTask.findFirst({
        where: {
          type: "EXPORT",
          projectId: id,
          input: { path: ["operationId"], equals: operationId },
        },
      });
      if (prior) {
        checkReplay(prior.input);
        return NextResponse.json({
          taskId: prior.id,
          status: prior.status.toLowerCase(),
        });
      }
      if (!editCoverageForAgent(scenes) && videoEditVersion === undefined)
        return NextResponse.json(
          {
            error: "本集还有片段视频未就绪，请先生成缺失视频。",
            agentMissingClips: true,
          },
          { status: 409 }
        );
    }

    if (requireOpening && !directorOpening)
      return NextResponse.json(
        { error: missingOpening, needsOpening: true },
        { status: 409 }
      );
    if (directorOpening && editTimeline) {
      const noVoice = editTimeline.clips.findIndex(
        (c) =>
          (c.dialogue?.trim() || c.narration?.trim()) &&
          (!includeAudio || (!c.audioUrl && !c.hasEmbeddedAudio))
      );
      if (noVoice >= 0)
        return NextResponse.json(
          {
            error:
              "第 " +
              (noVoice + 1) +
              " 段有对白或旁白但未启用可用音轨。请保留原声或在审片处补配音后再合成。",
          },
          { status: 409 }
        );
    }

    // 从 generationParams 中解析样式配置（兼容旧项目：缺失时使用默认值）
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const genParams = (project.generationParams as Record<string, any>) ?? {};
    const resolvedSubtitleStyle: SubtitleStyle = {
      ...DEFAULT_SUBTITLE_STYLE,
      ...(genParams.subtitleStyle ?? {}),
      ...(bodySubtitleStyle ?? {}),
    };
    const resolvedWatermark: Watermark = {
      ...DEFAULT_WATERMARK,
      ...(genParams.watermark ?? {}),
      ...(bodyWatermark ?? {}),
    };
    // 贴图列表（仅从 generationParams 读取，无 body 覆盖）
    const resolvedStickers = Array.isArray(genParams.stickers)
      ? genParams.stickers
      : [];
    // 字幕逐分镜位置覆盖（仅从 generationParams 读取）：缺省时合成端
    // 按 subtitleStyle.position 全局默认定位，保持与旧项目一致。
    const resolvedSubtitlePositions = Array.isArray(genParams.subtitlePositions)
      ? genParams.subtitlePositions
      : undefined;
    // 转场配置 / 分镜画面调节（滤镜+变速）：从 generationParams 读取，
    // 缺省时 video-synthesis 自动回退默认行为（fade 0.3s / 不加滤镜变速）。
    const resolvedTransitions = editTimeline
      ? videoEditTransitions(editTimeline.clips)
      : Array.isArray(genParams.transitions)
        ? genParams.transitions
        : undefined;
    const storedSceneEffects = Array.isArray(genParams.sceneEffects)
      ? genParams.sceneEffects
      : undefined;
    const resolvedSceneEffects = editTimeline
      ? editTimeline.clips.map((clip) => ({
          ...storedSceneEffects?.find(
            (effect: { sceneId?: string }) => effect.sceneId === clip.sceneId
          ),
          sceneId: clip.sceneId,
          speed: clip.speed,
          ...(clip.filter !== undefined && { effect: clip.filter }),
        }))
      : storedSceneEffects;
    // 背景音乐（BGM）：从 generationParams 读取，缺省/未启用时合成端不混入。
    const resolvedBackgroundMusic =
      genParams.backgroundMusic && typeof genParams.backgroundMusic === "object"
        ? genParams.backgroundMusic
        : undefined;
    // BGM 情绪分段：缺省即开（`!== false`），存量项目也享受分段配乐。
    // 仅显式存 false 才回到「全片一首」。
    const resolvedAutoBgmSegments = genParams.autoBgmSegments !== false;
    // 音效（SFX，批1）：从 generationParams 读取，缺省时合成端零音效（存量零回归）。
    // 音效全去掉以后和没加过一样，不再自动补转场声。
    const resolvedSfx =
      Array.isArray(genParams.sfx) && genParams.sfx.length
        ? genParams.sfx
        : undefined;
    // 金句花字（批6）：从 generationParams 读取金句分镜 id 列表，缺省时无花字（存量零回归）。
    const resolvedEmphasis = Array.isArray(genParams.emphasis)
      ? (genParams.emphasis as string[])
      : undefined;
    // 全片 LUT 调色（批6）：body 可覆盖（与 subtitleStyle 同优先级），二者都缺省时不调色。
    // enabled 严格布尔 + lutId 白名单校验（非法/缺省不启用，绝不注入任意路径到 ffmpeg）。
    const rawColorGrade = (
      bodyColorGrade && typeof bodyColorGrade === "object"
        ? bodyColorGrade
        : genParams.colorGrade && typeof genParams.colorGrade === "object"
          ? genParams.colorGrade
          : null
    ) as { enabled?: unknown; lutId?: unknown } | null;
    let resolvedColorGrade: ColorGrade | undefined;
    if (
      rawColorGrade &&
      rawColorGrade.enabled === true &&
      typeof rawColorGrade.lutId === "string" &&
      resolveLutPreset(rawColorGrade.lutId)
    ) {
      resolvedColorGrade = {
        enabled: true,
        lutId: rawColorGrade.lutId as ColorGrade["lutId"],
      };
    }

    // AI 生成内容提示标识（合规：广电总局令第 16 号第三十四条「每集明显位置
    // 添加提示标识」）。body 可覆盖（与 subtitleStyle 同优先级模式）。
    //
    // ⚠️ 这里刻意**不做**「缺省→undefined」之外的处理：传 undefined 给合成端后，
    // 由 video-synthesis 的 resolveAiDisclosure 按「缺省即启用」契约解析，
    // 存量项目（无此字段）照样带标识。若在此回填 enabled:false 会破坏法定默认。
    const resolvedAiDisclosure =
      bodyAiDisclosure && typeof bodyAiDisclosure === "object"
        ? (bodyAiDisclosure as AiDisclosure)
        : genParams.aiDisclosure && typeof genParams.aiDisclosure === "object"
          ? (genParams.aiDisclosure as AiDisclosure)
          : undefined;

    // E6 发布前检查在创建导出任务前运行一次。它只读当前标题和分镜文字，
    // 不调用模型，也不把本地检查结果当作平台过审承诺。结果随任务保存，
    // 让导出页在等待和完成状态都能展示需要人工核对的事项。
    const publishPreflight: PublishPreflightResult = buildPublishPreflight({
      title: project.title,
      scenes: scenes.map((scene) => ({
        id: scene.id,
        order: scene.order,
        description: scene.description,
        dialogue: scene.dialogue,
        narration: scene.narration,
      })),
      aiDisclosure: resolvedAiDisclosure ?? null,
      durationSec: editTimeline
        ? editTimeline.clips.reduce(
            (total, clip) => total + videoEditDuration(clip),
            0
          )
        : scenes.reduce((total, scene) => total + scene.duration, 0),
      edition: directorOpening && (directorOpening.edition ?? "publish"),
    });

    // 检查是否有足够的内容可以导出。
    // keepMask 与全量分镜等长，记录每个镜是否进入导出——转场按全量索引对齐，
    // 滤镜后必须按这份掩码重建（见下方 remapTransitionsByKeepMask）。
    const missingImages = editTimeline
      ? []
      : missingMotionImages(scenes, genParams.renderStrategy);
    if (missingImages.length) {
      return NextResponse.json(
        {
          error: `动态漫画还有${missingImages.length}个分镜缺少图片，请补齐后导出`,
        },
        { status: 400 }
      );
    }
    if (!editTimeline)
      await assertAssetSceneOutputsCurrent(
        userId,
        id,
        scenes,
        genParams.renderStrategy
      );
    const selectedScenes: Array<
      Partial<Scene> &
        Pick<Scene, "id" | "order" | "duration"> & { videoEdit?: VideoEditClip }
    > = editTimeline
      ? applyVideoEditTimeline(scenes, editTimeline.clips)
      : selectSceneVisuals(scenes, genParams.renderStrategy);
    const keepMask = selectedScenes.map(
      (scene) => !!(scene.videoUrl || scene.imageUrl)
    );
    const scenesWithContent = selectedScenes.filter(
      (_, index) => keepMask[index]
    );
    if (scenesWithContent.length === 0) {
      return NextResponse.json(
        {
          error:
            "No content to export. Please generate images or videos first.",
        },
        { status: 400 }
      );
    }

    // ── 片头/片尾卡（批6 成片包装）─────────────────────────────────────
    // 系列项目默认开双卡（片头建品牌 + 片尾钩追更）；非系列默认关。
    // body 的 titleCard/endCard 布尔覆盖 > generationParams.titleCards > 缺省契约。
    const isSeries = !!project.seriesId;
    const rawTitleCards =
      genParams.titleCards && typeof genParams.titleCards === "object"
        ? (genParams.titleCards as TitleCardsConfig)
        : null;
    // body 覆盖优先（仅当为 boolean 时生效），否则用已存配置。
    // 缺省契约（系列默认开、非系列默认关）由 buildTitleCards 内部
    // resolveTitleCardsEnabled(config, isSeries) 统一解析，这里不重复判断。
    // credentials（片头信息位编号，合规第二十七条）无 body 覆盖，直接透传已存配置——
    // 此处是逐字段重建，漏带字段即静默丢失（编号不会出现在片头）。
    const titleCardsConfig: TitleCardsConfig = {
      title: directorOpening
        ? false
        : typeof bodyTitleCard === "boolean"
          ? bodyTitleCard
          : rawTitleCards?.title,
      end: typeof bodyEndCard === "boolean" ? bodyEndCard : rawTitleCards?.end,
      credentials: rawTitleCards?.credentials,
    };

    // 片尾钩子文案：系列项目取本集在故事圣经里的 endingHook；取不到 → null
    // （buildTitleCards 会给通用追更文案）。用 parseStoryBible 容错解析，永不抛错。
    // resolveEpisodeEndingHook 与项目 GET（回传给预览端）共用，保证预览/导出同文案。
    let hookText: string | null = null;
    if (project.series?.storyBible) {
      hookText = resolveEpisodeEndingHook(
        parseStoryBible(project.series.storyBible),
        project.episodeNumber
      );
    }

    // 卡片底图：片头取首个有图分镜、片尾取末个有图分镜（卡片是普通图片分镜，
    // 底图自带 Ken Burns 缓推）。全片无图时对应卡跳过（下方 buildTitleCards 后判 null）。
    const scenesWithImage = scenesWithContent.filter((scene) => scene.imageUrl);
    // 整集画板拍出来的片段没有单独的图，片头用第一段的画面，片尾用最后一段的。
    const clips = editTimeline?.clips ?? [];
    const coverImageUrl =
      scenesWithImage[0]?.imageUrl ?? clipFrameUrl(clips[0], "first");
    const endImageUrl =
      scenesWithImage[scenesWithImage.length - 1]?.imageUrl ??
      clipFrameUrl(clips.at(-1), "last");
    const film = filmName(project.title);

    const { intro, outro } = buildTitleCards({
      projectTitle: film.title,
      episodeNumber: project.episodeNumber ?? film.episode,
      hookText,
      coverImageUrl,
      endImageUrl,
      config: titleCardsConfig,
      isSeries,
    });

    // 准备场景数据（正片分镜）
    const baseSceneMediaList: SceneMedia[] = applySubtitleOverrides(
      scenesWithContent,
      genParams.subtitleOverrides
    ).map((scene) => ({
      id: scene.id,
      order: scene.order,
      duration: scene.duration,
      imageUrl: scene.imageUrl,
      videoUrl: scene.videoUrl,
      audioUrl: scene.audioUrl,
      dialogue: scene.dialogue,
      narration: scene.narration,
      subtitleText: scene.subtitleText,
      ...(scene.videoEdit && {
        ...(scene.videoEdit.evidenceLayers?.length && {
          evidence: {
            layers: scene.videoEdit.evidenceLayers,
            startMs: scene.videoEdit.startMs,
            endMs: scene.videoEdit.endMs,
            speed: scene.videoEdit.speed,
          },
        }),
        ...(scene.videoEdit.speechStartMs && {
          speechStartSec: scene.videoEdit.speechStartMs / 1_000,
        }),
        subtitleWindows: cueSubtitleWindows(
          buildSubtitleSourceText(scene),
          scene.videoEdit
        ),
        videoTrim: {
          startMs: scene.videoEdit.startMs,
          endMs: scene.videoEdit.endMs,
          sourceDurationMs: scene.videoEdit.sourceDurationMs,
          hasEmbeddedAudio: scene.videoEdit.hasEmbeddedAudio,
        },
      }),
      // 导演运镜：供图片分镜默认 Ken Burns 运镜按 resolveDefaultMotion 派生（尊重导演意图）
      cameraMovement: scene.cameraMovement,
      // 情绪/高潮：驱动 BGM 按情绪分段切换（planBgmSegments）
      emotion: scene.emotion,
      isClimax: scene.isClimax,
      // 地点：驱动环境底噪按场景合并成持续铺底时间窗（换镜不断）
      locationKey: scene.locationKey,
      // lines 用 CardLine 单一真源（原先手写字面量联合，CardLineRole 新增
      // "credential" 后漏改导致类型不匹配）
      card: null as {
        kind: "title" | "end";
        lines: CardLine[];
      } | null,
    }));

    // 注入片头/片尾卡合成分镜（底图非 null 才注入；全片无图则跳过并告警）。
    // order：片头卡 -1（排最前），片尾卡 = 现有最大 order + 1（排最后）。
    const sceneMediaList = [...baseSceneMediaList];
    const maxOrder = baseSceneMediaList.reduce(
      (m, s) => Math.max(m, s.order),
      -1
    );
    // 记录实际注入了几张卡，供转场位移与任务估算对齐
    let introInjected = false;
    let outroInjected = false;
    if (intro) {
      if (intro.imageUrl) {
        sceneMediaList.unshift({
          id: TITLE_CARD_SCENE_ID,
          order: -1,
          duration: intro.durationSec,
          imageUrl: intro.imageUrl,
          videoUrl: null,
          audioUrl: null,
          dialogue: null,
          narration: null,
          cameraMovement: null,
          // 卡片分镜无剧情属性：不参与 BGM 情绪分段，也不参与环境音地点合并
          emotion: null,
          isClimax: false,
          locationKey: null,
          card: { kind: intro.kind, lines: intro.lines },
        });
        introInjected = true;
      } else {
        log.warn(`项目 ${id} 片头卡因全片无图跳过`);
      }
    }
    if (outro) {
      if (outro.imageUrl) {
        sceneMediaList.push({
          id: END_CARD_SCENE_ID,
          order: maxOrder + 1,
          duration: outro.durationSec,
          imageUrl: outro.imageUrl,
          videoUrl: null,
          audioUrl: null,
          dialogue: null,
          narration: null,
          cameraMovement: null,
          // 卡片分镜无剧情属性：不参与 BGM 情绪分段，也不参与环境音地点合并
          emotion: null,
          isClimax: false,
          locationKey: null,
          card: { kind: outro.kind, lines: outro.lines },
        });
        outroInjected = true;
      } else {
        log.warn(`项目 ${id} 片尾卡因全片无图跳过`);
      }
    }

    // 转场索引对齐修复：options.transitions 是「第 k 项 = 第 k 与 k+1 镜之间」
    // 的索引对齐数组，编辑器/预览端按【全量分镜】索引维护它，导出端却先滤掉无
    // 媒体分镜。两步顺序不可颠倒：
    //   ① 按 keepMask 重建（滤掉的镜其出边 gap 丢弃、保留前一个 gap 的配置）；
    //   ② 再叠加片头/片尾卡的边界位移（unshift/push）。
    // 仅当 resolvedTransitions 已是数组时才做；为 undefined 时保持 undefined
    //（全片默认硬切含卡片边界，零回归）。
    let resolvedTransitionsWithCards = resolvedTransitions;
    if (Array.isArray(resolvedTransitionsWithCards)) {
      const cardTransition = { type: "fadeblack", duration: 0.3 };
      resolvedTransitionsWithCards = remapTransitionsByKeepMask(
        resolvedTransitionsWithCards,
        keepMask
      );
      if (introInjected) {
        resolvedTransitionsWithCards.unshift({ ...cardTransition });
      }
      if (outroInjected) {
        resolvedTransitionsWithCards.push({ ...cardTransition });
      }
    }

    // 卡片数计入任务统计（scenesCount + estimatedTime）
    const cardCount = (introInjected ? 1 : 0) + (outroInjected ? 1 : 0);

    // subtitleStyle / watermark 字段已由 video-synthesis 的 ExportOptions 显式声明，
    // 使用类型注解而非断言，确保字段被真正类型检查。
    const exportOptions: ExportOptions = {
      format: format as "mp4" | "webm",
      quality: quality as "480p" | "720p" | "1080p",
      aspectRatio: project.aspectRatio as "9:16" | "16:9" | "1:1",
      includeSubtitles,
      includeAudio,
      subtitleStyle: resolvedSubtitleStyle,
      subtitlePositions: resolvedSubtitlePositions,
      watermark: resolvedWatermark,
      stickers: resolvedStickers,
      // 已含片头/片尾卡边界转场位移（批6）
      transitions: resolvedTransitionsWithCards,
      sceneEffects: resolvedSceneEffects,
      backgroundMusic: resolvedBackgroundMusic,
      autoBgmSegments: resolvedAutoBgmSegments,
      sfx: resolvedSfx,
      emphasisSceneIds: resolvedEmphasis,
      colorGrade: resolvedColorGrade,
      // AI 生成提示标识（合规，第三十四条）：undefined 时合成端按「缺省即启用」解析
      aiDisclosure: resolvedAiDisclosure,
      ...(directorOpening && { directorOpening }),
    };

    const assetSnapshot = await snapshotAssetDownstream(
      userId,
      id,
      {
        scenes: sceneMediaList,
        options: exportOptions,
        ...(binding && { timelineAuditKey: binding.key }),
      },
      sceneMediaList.flatMap((s) =>
        [s.imageUrl, s.videoUrl].filter(
          (u): u is string => !!u && !isClipFrame(u)
        )
      )
    );

    // 只将制作清单标识绑定到剪辑任务。历史项目仍能直接导出原有分镜。
    const composition = editTimeline
      ? await compositionBinding(
          userId,
          id,
          editTimeline.version,
          project.generationParams
        )
      : null;
    // 创建导出任务
    const taskInput = {
      data: {
        type: "EXPORT" as const,
        status: "PROCESSING" as const,
        input: {
          projectId: id,
          ...(operationId && { operationId }),
          ...(directorOpening && { openingHash: stableHash(directorOpening) }),
          format,
          quality,
          includeSubtitles,
          includeAudio,
          scenesCount: scenesWithContent.length + cardCount,
          ...(editTimeline && {
            ...(binding && {
              timelineAuditKey: binding.key,
              qualityReviewIds: binding.reviewIds,
            }),
            ...composition,
            videoEditVersion: editTimeline.version,
            videoEdit: true,
            ...(coverage && { coverage }),
            ...(videoEditScope && { videoEditScope }),
          }),
          // 导出后又改了配乐、字幕样式这些，成片就不是最新的了。
          ...(editTimeline && {
            settingsHash: stableHash(
              normalizeGenerationParams(project.generationParams) ?? {}
            ),
          }),
          publishPreflight,
        },
        output: { progress: 0, publishPreflight },
        projectId: id,
      },
    };
    const task = operationId
      ? await prisma.$transaction(async (tx) => {
          await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${"agent-export:" + id + ":" + operationId},0))`;
          const prior = await tx.generationTask.findFirst({
            where: {
              type: "EXPORT",
              projectId: id,
              input: { path: ["operationId"], equals: operationId },
            },
          });
          if (prior) return null;
          await guard?.(tx);
          return tx.generationTask.create(taskInput);
        })
      : await prisma.generationTask.create(taskInput);
    if (!task) {
      const prior = await prisma.generationTask.findFirstOrThrow({
        where: {
          type: "EXPORT",
          projectId: id,
          input: { path: ["operationId"], equals: operationId },
        },
      });
      checkReplay(prior.input);
      return NextResponse.json({
        taskId: prior.id,
        status: prior.status.toLowerCase(),
      });
    }

    // 更新项目状态
    await prisma.project.update({
      where: { id },
      data: { status: "PROCESSING" },
    });

    // 如果是同步模式，立即处理
    if (sync) {
      try {
        // 合成 + 上传都在全局生成闸内：ffmpeg 是本机最重的 CPU 消耗者，
        // 不设闸时 N 个导出并发直接打满 CPU、拖垮普通请求（与 image/video/tts
        // 路由同一把闸，全局排队）。
        //
        // R2 已配走云存储，未配自动降级本地盘（public/uploads），
        // 不再因缺 R2 而丢弃合成产物导致导出"无产物"。
        // 流式上传（uploadFileFromPath）避免把整部成片读进内存。
        let renderPlan: RenderPlan | undefined;
        let filmReview: FilmReview | undefined;
        const {
          url: videoUrl,
          size,
          verification,
        } = await runWithGenerationSlot(`export:${task.id}`, () =>
          synthesizeVideoToPath(
            sceneMediaList,
            { ...exportOptions, contentId: task.id },
            (outputPath, plan) => {
              renderPlan = plan;
              return consumeVerifiedExport(
                outputPath,
                {
                  ...resolveOutputDimensions(
                    exportOptions.quality,
                    exportOptions.aspectRatio
                  ),
                  ...(directorOpening && { directorOpening: true }),
                  ...audioExpectation(
                    sceneMediaList,
                    !!exportOptions.includeAudio
                  ),
                },
                async (file, verified) => {
                  if (directorOpening) {
                    filmReview = await reviewEncodedFilm(
                      userId,
                      id,
                      task.id,
                      file,
                      verified,
                      auditHash
                    );
                    await assertOpening(userId, id, directorOpening);
                  }
                  await assertExportBinding(userId, id, binding);
                  return assetSnapshot.parents.length
                    ? saveAssetDerivedResult(userId, assetSnapshot, {
                        kind: "export",
                        path: outputPath,
                        mimeType: format === "mp4" ? "video/mp4" : "video/webm",
                        jobId: task.id,
                      })
                    : uploadFileFromPath(outputPath, {
                        fileName: `${project.title}_export_${Date.now()}.${format}`,
                        contentType:
                          format === "mp4" ? "video/mp4" : "video/webm",
                        fileType: "video",
                        userId,
                        projectId: id,
                      });
                }
              );
            },
            undefined,
            createVideoEditDownloader(
              userId,
              editTimeline?.clips ?? [],
              createAssetMediaDownloader(userId, assetSnapshot)
            )
          )
        );

        // 更新任务状态
        await prisma.generationTask.update({
          where: { id: task.id },
          data: {
            status: "COMPLETED",
            output: {
              videoUrl,
              size,
              publishPreflight,
              ...renderReceipt(renderPlan),
              ...(filmReview && {
                filmReview: JSON.parse(JSON.stringify(filmReview)),
              }),
              verification: JSON.parse(JSON.stringify(verification ?? null)),
            },
            completedAt: new Date(),
          },
        });

        // 更新项目状态
        await prisma.project.update({
          where: { id },
          data: { status: "COMPLETED" },
        });

        return NextResponse.json({
          taskId: task.id,
          status: "completed",
          videoUrl,
          size,
          verification,
          publishPreflight,
        });
      } catch (error) {
        // 更新任务状态为失败
        await prisma.generationTask.update({
          where: { id: task.id },
          data: {
            status: "FAILED",
            error: error instanceof Error ? error.message : "Unknown error",
            ...(error instanceof ExportVerificationError
              ? {
                  output: {
                    verification: JSON.parse(
                      JSON.stringify(error.verification)
                    ),
                  },
                }
              : {}),
            completedAt: new Date(),
          },
        });

        // 更新项目状态
        await prisma.project.update({
          where: { id },
          data: { status: "FAILED" },
        });

        throw error;
      }
    }

    // 异步模式：启动后台任务
    // 注意：在生产环境中应使用任务队列（如 Inngest、BullMQ）
    // 这里简化处理，返回任务 ID 让前端轮询
    processExportAsync(task.id, sceneMediaList, exportOptions, {
      projectId: id,
      userId,
      projectTitle: project.title,
      format,
      assetSnapshot,
      editClips: editTimeline?.clips ?? [],
      auditHash,
      binding,
      publishPreflight,
    }).catch((err) => log.error("后台导出任务失败:", err));

    return NextResponse.json({
      taskId: task.id,
      status: "processing",
      message: "Export task created. Video synthesis in progress.",
      // 估算时间（秒）：正片分镜 + 片头/片尾卡各计一片段
      estimatedTime: Math.ceil((scenesWithContent.length + cardCount) * 5),
      publishPreflight,
    });
  } catch (error) {
    if (error instanceof ExportVerificationError)
      return NextResponse.json(
        { error: error.message, verification: error.verification },
        { status: 422 }
      );
    if (error instanceof AssetStoreError || error instanceof WritingHttpError)
      return NextResponse.json(
        { error: error.message },
        { status: error.status }
      );
    log.error("Export error:", error);
    return NextResponse.json(
      { error: "Failed to start export" },
      { status: 500 }
    );
  }
}

/**
 * 写导出进度，且绝不覆盖 output 里的其他键。
 *
 * 两层保护，缺一不可：
 * ① 读-合并：output 是整列覆盖写的 Json 字段，直接写 { progress } 会把已有的
 *    videoUrl/size 抹掉；先读现值再展开合并。
 * ② status=PROCESSING 条件（updateMany）：任务已 COMPLETED/FAILED 后，任何
 *    迟到的进度写都不该再落地——用条件更新让它变成 0 行影响的空操作。
 *
 * 进度写失败只记日志、不抛：它只是 UI 上的百分比，不值得让整个导出失败。
 */
async function writeExportProgress(
  taskId: string,
  progress: number
): Promise<void> {
  try {
    const current = await prisma.generationTask.findUnique({
      where: { id: taskId },
      select: { output: true, status: true },
    });
    if (!current || current.status !== "PROCESSING") return;

    await prisma.generationTask.updateMany({
      where: { id: taskId, status: "PROCESSING" },
      data: { output: mergeProgressIntoOutput(current.output, progress) },
    });
  } catch (err) {
    log.warn(`导出进度写入失败 (task=${taskId})，不影响合成:`, err);
  }
}

// 异步处理导出任务
async function processExportAsync(
  taskId: string,
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  scenes: any[],
  options: ExportOptions,
  meta: {
    projectId: string;
    userId: string;
    projectTitle: string;
    format: string;
    assetSnapshot: AssetDownstreamSnapshot;
    editClips: VideoEditClip[];
    auditHash?: string;
    binding: TimelineAuditBinding | null;
    publishPreflight: PublishPreflightResult;
  }
) {
  try {
    // 合成 + 上传在全局生成闸内串行排队（ffmpeg 是本机最重的 CPU 消耗者），
    // 与 image/video/tts 路由共用同一把闸。
    // 流式上传（uploadFileFromPath）避免把整部成片读进内存。
    let renderPlan: RenderPlan | undefined;
    let filmReview: FilmReview | undefined;
    const {
      url: videoUrl,
      size,
      verification,
    } = await runWithGenerationSlot(`export:${taskId}`, () =>
      synthesizeVideoToPath(
        scenes,
        { ...options, contentId: taskId },
        (outputPath, plan) => {
          renderPlan = plan;
          return consumeVerifiedExport(
            outputPath,
            {
              ...resolveOutputDimensions(options.quality, options.aspectRatio),
              ...(options.directorOpening && { directorOpening: true }),
              ...audioExpectation(scenes, !!options.includeAudio),
            },
            async (file, verified) => {
              if (options.directorOpening) {
                filmReview = await reviewEncodedFilm(
                  meta.userId,
                  meta.projectId,
                  taskId,
                  file,
                  verified,
                  meta.auditHash
                );
                await assertOpening(
                  meta.userId,
                  meta.projectId,
                  options.directorOpening
                );
              }
              await assertExportBinding(
                meta.userId,
                meta.projectId,
                meta.binding
              );
              // R2 已配走云存储，未配自动降级本地盘（public/uploads），
              // 与同步分支一致，确保导出始终产出可访问的 videoUrl。
              return meta.assetSnapshot.parents.length
                ? saveAssetDerivedResult(meta.userId, meta.assetSnapshot, {
                    kind: "export",
                    path: outputPath,
                    mimeType:
                      meta.format === "mp4" ? "video/mp4" : "video/webm",
                    jobId: taskId,
                  })
                : uploadFileFromPath(outputPath, {
                    fileName: `${meta.projectTitle}_export_${Date.now()}.${meta.format}`,
                    contentType:
                      meta.format === "mp4" ? "video/mp4" : "video/webm",
                    fileType: "video",
                    userId: meta.userId,
                    projectId: meta.projectId,
                  });
            }
          );
        },
        (progress) => writeExportProgress(taskId, progress),
        createVideoEditDownloader(
          meta.userId,
          meta.editClips,
          createAssetMediaDownloader(meta.userId, meta.assetSnapshot)
        )
      )
    );

    // 更新任务状态。
    // 此处一定在最后一次进度写之后：synthesizeVideoToPath 内部 await 了每个
    // onProgress，且进度写本身带 status=PROCESSING 条件，双重保证不会有在途
    // 进度写覆盖掉这条 output（否则 videoUrl 会被 { progress } 整体替换丢失）。
    await prisma.generationTask.update({
      where: { id: taskId, status: "PROCESSING" },
      data: {
        status: "COMPLETED",
        output: {
          videoUrl,
          size,
          progress: 100,
          publishPreflight: meta.publishPreflight,
          ...renderReceipt(renderPlan),
          ...(filmReview && {
            filmReview: JSON.parse(JSON.stringify(filmReview)),
          }),
          verification: JSON.parse(JSON.stringify(verification ?? null)),
        },
        completedAt: new Date(),
      },
    });

    // 更新项目状态
    await prisma.project.update({
      where: { id: meta.projectId },
      data: { status: "COMPLETED" },
    });
  } catch (error) {
    log.error("Export async error:", error);

    // 更新任务状态为失败
    await prisma.generationTask.update({
      where: { id: taskId, status: "PROCESSING" },
      data: {
        status: "FAILED",
        error: error instanceof Error ? error.message : "Unknown error",
        ...(error instanceof ExportVerificationError
          ? {
              output: {
                verification: JSON.parse(JSON.stringify(error.verification)),
              },
            }
          : {}),
        completedAt: new Date(),
      },
    });

    // 更新项目状态
    await prisma.project.update({
      where: { id: meta.projectId },
      data: { status: "FAILED" },
    });
  }
}
