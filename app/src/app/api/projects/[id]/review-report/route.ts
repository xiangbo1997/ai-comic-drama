/**
 * GET /api/projects/[id]/review-report
 *
 * 全片审片报告（计划 §6 · 3.2）：导出前的确定性体检——时长节奏 / 结尾钩子 /
 * 连贯性（复用 2.3 结果）/ 素材完整性，附可跳转到对应分镜的修改建议清单。
 *
 * 完全确定性：不调 LLM、不扣积分、同步返回（够轻，无需 task 模式）。
 * 数据源：分镜（Scene）+ 最新 ShortDramaScript 的 hookType + 最近一次已完成的
 * continuity_check 任务摘要。任一数据缺失都不报错——对应节降级为「未标注/未运行」。
 */

import { auth } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import { createLogger } from "@/lib/logger";
import { HOOK_TYPES, type HookType } from "@/types/series-bible";
import {
  assembleReviewReport,
  type ReviewScene,
  type ContinuitySummaryInput,
  type NarrativeReviewInput,
} from "@/lib/review-report";
import {
  resolveTitleCardsEnabled,
  TITLE_CARD_SEC,
  END_CARD_SEC,
  type TitleCardsConfig,
} from "@/lib/title-cards";
import type { AiDisclosure } from "@/lib/ai-disclosure";
import { buildPublishPreflight } from "@/lib/publish-preflight";
import {
  buildNarrativeReviewFingerprint,
  buildContinuityReviewFingerprint,
  compareReviewFingerprint,
  resolveContinuityReviewPalette,
} from "@/lib/review-freshness";
import { parseOutfitEntries } from "@/services/generation/scene-looks-match";
import { selectSceneVisuals } from "@/lib/scene-visuals";
import { NextRequest, NextResponse } from "next/server";

const log = createLogger("api:projects:[id]:review-report");

interface RouteParams {
  params: Promise<{ id: string }>;
}

export async function GET(_request: NextRequest, { params }: RouteParams) {
  try {
    const session = await auth();
    if (!session?.user?.id) {
      return NextResponse.json({ error: "请先登录" }, { status: 401 });
    }
    const userId = session.user.id;
    const { id } = await params;

    // 项目归属校验（连带取系列态 + generationParams，供红线总时长门禁计入卡片时长）
    const project = await prisma.project.findFirst({
      where: { id, userId },
      select: {
        id: true,
        title: true,
        seriesId: true,
        generationParams: true,
        style: true,
        series: { select: { storyBible: true } },
        characters: {
          select: { character: { select: { id: true, name: true } } },
        },
      },
    });
    if (!project) {
      return NextResponse.json({ error: "项目不存在" }, { status: 404 });
    }

    // 分镜（按 order 升序；只取审片需要的字段，含红线门禁用的节拍/运镜/情绪字段）
    const scenes = await prisma.scene.findMany({
      where: { projectId: id },
      orderBy: { order: "asc" },
      select: {
        id: true,
        order: true,
        duration: true,
        shotType: true,
        dialogue: true,
        narration: true,
        imageUrl: true,
        videoUrl: true,
        audioUrl: true,
        videoLinkNext: true,
        beatType: true,
        isClimax: true,
        cameraMovement: true,
        actionBeat: true,
        emotion: true,
        // 镜头语言节：建立镜判据按地点分组（新地点首镜应为全景/远景）
        locationKey: true,
        description: true,
        selectedCharacterIds: true,
        selectedCharacter: { select: { name: true } },
        characterOutfits: true,
        screenSide: true,
        sceneCharacters: { select: { character: { select: { name: true } } } },
      },
    });
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const genParams = (project.generationParams as Record<string, any>) ?? {};

    // 逐镜倍速表（generationParams.sceneEffects[].speed）：审片报告的所有时长判据
    // 都必须按成片实际时长评估，而非 DB 声明的 scene.duration——导出端把变速镜的
    // 画面压到 duration/speed（video-synthesis 的 declaredDuration），2 倍速的 10s 镜
    // 成片只有 5s。不换算会让「总时长/空镜/对白超时/红线」四类判据全部读到虚高时长。
    const speedBySceneId = buildSceneSpeedMap(genParams.sceneEffects);
    const characterNamesById = new Map(
      project.characters.map(({ character }) => [character.id, character.name])
    );
    const narrativeFingerprint = buildNarrativeReviewFingerprint(
      scenes.map((s) => {
        const selectedNames = s.selectedCharacterIds.flatMap((characterId) => {
          const name = characterNamesById.get(characterId);
          return name ? [name] : [];
        });
        return {
          ...s,
          // 修改成片倍速也会影响叙事节奏；不能沿用原速度的通过结论。
          duration: s.duration / (speedBySceneId.get(s.id) ?? 1),
          characters: selectedNames.length
            ? selectedNames
            : s.selectedCharacter
              ? [s.selectedCharacter.name]
              : s.sceneCharacters.map(({ character }) => character.name),
        };
      })
    );
    const continuityFingerprint = buildContinuityReviewFingerprint(
      scenes.map((s) => ({
        ...s,
        characterNames: s.sceneCharacters.map(
          ({ character }) => character.name
        ),
        outfitNotes: parseOutfitEntries(s.characterOutfits).map(
          (e) => `${e.name}：${e.outfit}`
        ),
      })),
      resolveContinuityReviewPalette(project.style, project.series?.storyBible)
    );

    const reviewScenes: ReviewScene[] = selectSceneVisuals(
      scenes,
      genParams.renderStrategy
    ).map((s) => {
      const speed = speedBySceneId.get(s.id) ?? 1;
      return {
        id: s.id,
        order: s.order,
        // 与 video-synthesis.ts 的 declaredDuration 同公式（duration / speed）
        duration: s.duration / speed,
        // 语音朗读判据须与画面同轴：配音在成片阶段也挂了 atempo（同一 speed），
        // 故朗读时长同样除 speed，让「对白超时」两边都在成片轴上比较。
        speechSpeed: speed,
        shotType: s.shotType,
        dialogue: s.dialogue,
        narration: s.narration,
        imageUrl: s.imageUrl,
        videoUrl: s.videoUrl,
        audioUrl: s.audioUrl,
        videoLinkNext: s.videoLinkNext,
        beatType: s.beatType,
        isClimax: s.isClimax,
        cameraMovement: s.cameraMovement,
        actionBeat: s.actionBeat,
        emotion: s.emotion,
        locationKey: s.locationKey,
      };
    });

    // 片头/片尾卡额外时长：与导出端同契约（系列默认开、非系列默认关，逐项已存配置优先）。
    // 启用的卡片时长计入红线总时长门禁——与导出成片实际时长一致。
    const isSeries = !!project.seriesId;
    const titleCardsConfig: TitleCardsConfig | null =
      genParams.titleCards && typeof genParams.titleCards === "object"
        ? (genParams.titleCards as TitleCardsConfig)
        : null;
    const cardsEnabled = resolveTitleCardsEnabled(titleCardsConfig, isSeries);
    const cardExtraSec =
      (cardsEnabled.title ? TITLE_CARD_SEC : 0) +
      (cardsEnabled.end ? END_CARD_SEC : 0);

    const [hookType, continuitySummary, narrativeReview] = await Promise.all([
      loadLatestHookType(id),
      loadLatestContinuitySummary(id, userId, continuityFingerprint),
      loadLatestNarrativeReview(id, userId, narrativeFingerprint),
    ]);

    const report = assembleReviewReport({
      scenes: reviewScenes,
      publishPreflight: buildPublishPreflight({
        title: project.title,
        scenes: scenes.map((scene) => ({
          id: scene.id,
          order: scene.order,
          description: scene.description,
          dialogue: scene.dialogue,
          narration: scene.narration,
        })),
        aiDisclosure:
          genParams.aiDisclosure && typeof genParams.aiDisclosure === "object"
            ? (genParams.aiDisclosure as AiDisclosure)
            : null,
      }),
      renderStrategy: genParams.renderStrategy,
      hookType,
      continuitySummary,
      cardExtraSec,
      // 合规检查节（广电总局令第 16 号第二十七/三十四条）：
      // aiDisclosure 原样透传（缺省由 resolveAiDisclosure 解析为「已启用」）；
      // credentials 与片头卡开关决定编号是否真会出现在成片。
      aiDisclosure:
        genParams.aiDisclosure && typeof genParams.aiDisclosure === "object"
          ? (genParams.aiDisclosure as AiDisclosure)
          : null,
      credentials: titleCardsConfig?.credentials ?? null,
      titleCardEnabled: cardsEnabled.title,
      // 叙事质量节（闭环3）：复用最近一次 workflow 落库的 review:storyboard artifact，
      // 不在此重跑评审（与连贯性节同一分工：报告只汇总，不触发 LLM）。
      narrativeReview,
    });

    return NextResponse.json({ report });
  } catch (error) {
    log.error("Review report error:", error);
    return NextResponse.json(
      { error: "生成审片报告失败，请稍后重试" },
      { status: 500 }
    );
  }
}

/**
 * 从 generationParams.sceneEffects 建「分镜 id → 倍速」表。
 *
 * 校验与导出端 video-synthesis.ts 的 resolveSceneEffect 保持同一契约：非数值/NaN 视为
 * 1（不变速），有效值夹到 [0.25, 4]——两端读同一份配置却用不同的容错口径会让报告与
 * 成片时长不符（报告说 5s，成片 4s）。倍速为 1 的项不入表（默认即 1，省内存）。
 *
 * @param raw generationParams.sceneEffects（未知结构，逐项防御式读取）
 * @returns sceneId → speed 映射（仅含 speed≠1 的项）
 */
function buildSceneSpeedMap(raw: unknown): Map<string, number> {
  const map = new Map<string, number>();
  if (!Array.isArray(raw)) return map;
  for (const item of raw) {
    if (!item || typeof item !== "object") continue;
    const { sceneId, speed } = item as { sceneId?: unknown; speed?: unknown };
    if (typeof sceneId !== "string" || !sceneId) continue;
    const n = Number(speed);
    if (speed == null || Number.isNaN(n)) continue;
    const clamped = Math.min(4, Math.max(0.25, n));
    if (clamped !== 1) map.set(sceneId, clamped);
  }
  return map;
}

/**
 * 取最新短剧脚本的结尾钩子类型。
 * hookType 存在 scriptDoc（整个 DramaScriptArtifact JSON）顶层；
 * 解析型项目 / LLM 漏填 / 老数据 → 返回 null（对应节报「未标注」）。
 */
async function loadLatestHookType(projectId: string): Promise<HookType | null> {
  const script = await prisma.shortDramaScript.findFirst({
    where: { projectId },
    orderBy: { updatedAt: "desc" },
    select: { scriptDoc: true },
  });
  if (!script?.scriptDoc || typeof script.scriptDoc !== "object") return null;
  const doc = script.scriptDoc as { hookType?: unknown };
  const raw = doc.hookType;
  return typeof raw === "string" &&
    (HOOK_TYPES as readonly string[]).includes(raw)
    ? (raw as HookType)
    : null;
}

/**
 * 取最近一次工作流落库的叙事评审结果（闭环3 的 review:storyboard artifact）。
 *
 * 数据位置：WorkflowRun.artifacts 是 InMemoryArtifactStore.toJSON() 的结果，
 * 形如 `{ "review:storyboard": { id, type, data: ReviewArtifactData, ... } }`
 * （key 由 `${type}:${id}` 拼成，见 agents/artifact-store.ts）。
 *
 * 不筛 status=COMPLETED：artifacts 每步完成后即刷写，一次「分镜已评审但导出步失败」
 * 的 run 同样持有有效评审结果；只筛 COMPLETED 会让这类项目误报「未评审」。
 * 改取「最近一次含该 artifact 的 run」，按 updatedAt 倒序扫最近若干条。
 *
 * 从未跑过 workflow / 闭环关闭 / 评审 LLM 全程失败 → 返回 null（对应节报「未评审」）。
 */
async function loadLatestNarrativeReview(
  projectId: string,
  userId: string,
  currentFingerprint: string
): Promise<NarrativeReviewInput | null> {
  // 取最近几条 run 逐一找 artifact：Prisma 无法在 JSON 顶层用带冒号的 key 做 path 过滤，
  // 故在 JS 侧扫。窗口 10 条足够——同一项目连跑 10 次工作流仍无评审即视为未评审。
  const runs = await prisma.workflowRun.findMany({
    where: { projectId, userId },
    orderBy: { updatedAt: "desc" },
    take: 10,
    select: { artifacts: true },
  });

  for (const run of runs) {
    const artifacts = run.artifacts;
    if (!artifacts || typeof artifacts !== "object" || Array.isArray(artifacts))
      continue;
    const entry = (artifacts as Record<string, unknown>)["review:storyboard"];
    if (!entry || typeof entry !== "object") continue;
    const data = (entry as { data?: unknown }).data;
    if (!data || typeof data !== "object") continue;

    const d = data as {
      score?: unknown;
      pass?: unknown;
      passThreshold?: unknown;
      dimensions?: unknown;
      feedback?: unknown;
      suggestions?: unknown;
      inputFingerprint?: unknown;
    };
    // 分数缺失/非法的 artifact 视为无效，继续往前找（不要拿 NaN 去渲染报告）
    const score = Number(d.score);
    if (!Number.isFinite(score)) continue;

    return {
      freshness: compareReviewFingerprint(
        d.inputFingerprint,
        currentFingerprint
      ),
      score,
      pass: Boolean(d.pass),
      passThreshold: Number.isFinite(Number(d.passThreshold))
        ? Number(d.passThreshold)
        : 70,
      dimensions: isNumberRecord(d.dimensions) ? d.dimensions : undefined,
      feedback: typeof d.feedback === "string" ? d.feedback : undefined,
      suggestions: Array.isArray(d.suggestions)
        ? d.suggestions.filter((s): s is string => typeof s === "string")
        : undefined,
    };
  }

  return null;
}

/** 是否为「维度名 → 数值」的合法记录（过滤 LLM 可能塞进来的非数值） */
function isNumberRecord(v: unknown): v is Record<string, number> {
  if (!v || typeof v !== "object" || Array.isArray(v)) return false;
  return Object.values(v as Record<string, unknown>).every(
    (n) => typeof n === "number" && Number.isFinite(n)
  );
}

/**
 * 取最近一次「已完成」的 AI 场记（continuity_check）任务摘要。
 *
 * continuity_check 任务落库为 type=IMAGE_GENERATE + input.kind="continuity_check"
 * （见 continuity-check/route.ts）。用 Prisma PostgreSQL JSON path 过滤在 DB 层直接
 * 命中 kind=continuity_check 的行（避免普通出图任务把这一行挤出取样窗口——旧实现
 * take:20 后在 JS 里扫，一轮 20+ 次出图就会把场记结果冲掉，误报「尚未运行」）。
 * 从未运行 / 结果缺失 → 返回 null（对应节报「尚未运行 AI 场记体检」）。
 *
 * grade 兼容三态：
 * - 字符串 A/B/C/D：正常评级；
 * - null（新契约）：体检跑过但无一对成功检查（视觉调用全失败）→ 传 null 给报告，
 *   报告节报「场记体检未完成」告警（不同于「尚未运行」，也不当作通过）；
 * - 老数据无 checkedPairs 字段时按字符串 grade 走正常分支（向后兼容）。
 */
async function loadLatestContinuitySummary(
  projectId: string,
  userId: string,
  currentFingerprint: string
): Promise<ContinuitySummaryInput | null> {
  const task = await prisma.generationTask.findFirst({
    where: {
      projectId,
      type: "IMAGE_GENERATE",
      status: "COMPLETED",
      // DB 层 JSON path 过滤：只命中场记任务，不被普通出图任务挤出窗口
      input: { path: ["kind"], equals: "continuity_check" },
    },
    orderBy: { completedAt: "desc" },
    select: { input: true, output: true },
  });

  if (!task) return null;

  const input = (task.input ?? {}) as {
    userId?: string;
    inputFingerprint?: unknown;
  };
  // 归属兜底：任务 input 记了 userId 时须与当前用户一致
  if (input.userId && input.userId !== userId) return null;

  const output = (task.output ?? {}) as {
    report?: {
      grade?: unknown;
      summary?: unknown;
      issues?: unknown;
      checkedPairs?: unknown;
    };
  };
  const report = output.report;
  if (!report || typeof report !== "object") return null;

  const summary = typeof report.summary === "string" ? report.summary : "";
  if (!summary) return null;
  const issueCount = Array.isArray(report.issues) ? report.issues.length : 0;
  const freshness = compareReviewFingerprint(
    input.inputFingerprint,
    currentFingerprint
  );

  // 体检未完成：grade 显式为 null，或新契约下 checkedPairs=0（无一对成功检查）。
  const checkedPairs =
    typeof report.checkedPairs === "number" ? report.checkedPairs : undefined;
  if (report.grade === null || checkedPairs === 0) {
    return { grade: null, summary, issueCount: 0, freshness };
  }

  // 正常评级（含老数据：无 checkedPairs 字段，按字符串 grade 走）
  const grade = typeof report.grade === "string" ? report.grade : "";
  if (!grade) return null;
  return { grade, summary, issueCount, freshness };
}
