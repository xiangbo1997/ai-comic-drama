import { checkReadableProp, expectedPropText } from "./series-text";
import { fixedSignPairs } from "./series-signs";
import { seriesVideoInputs } from "./series-continuity";
import { resolveStyleId } from "@/lib/prompts/style-packs";
import { prisma } from "@/lib/prisma";
import { getUserLLMConfig, getUserVideoConfig } from "@/lib/ai-config";
import { resolveContinuityReviewPalette } from "@/lib/review-freshness";
import { chatCompletion } from "@/services/ai";
import {
  classifyFrameStyle,
  compareImagePairWithVision,
  supportsVisionReview,
} from "@/services/agents/vision-reviewer";
import { getVideoModelCapability } from "@/services/ai/video-capabilities";
import {
  buildPairList,
  assembleContinuityReport,
  type ContinuityPairResult,
} from "@/services/continuity-check";
import { parseOutfitEntries } from "@/services/generation/scene-looks-match";
import {
  prefilterLinkCandidates,
  buildLinkSuggestPrompt,
  parseLinkSuggestOutput,
  LINK_SUGGEST_SYSTEM,
} from "@/services/suggest-links";
import type { AssistantActionInput, AssistantActionResult } from "./tool-types";
import {
  REVIEW_SCENE_SELECT,
  buildAssistantReviewFingerprint,
  readAssistantReviewFingerprint,
} from "./review-fingerprint";

export async function quoteReviewTool(): Promise<number> {
  return 0;
}

async function isStopped(input: AssistantActionInput): Promise<boolean> {
  const run = await prisma.generationTask.findFirst({
    where: {
      id: input.runId,
      projectId: input.projectId,
      AND: [
        { input: { path: ["userId"], equals: input.userId } },
        { input: { path: ["kind"], equals: "assistant_execution_run" } },
      ],
    },
    select: { output: true },
  });
  const output = run?.output as { status?: string } | null;
  return !output || output.status === "stopping" || output.status === "stopped";
}

export async function executeReviewTool(
  input: AssistantActionInput,
  taskId: string
): Promise<AssistantActionResult> {
  const project = await prisma.project.findFirst({
    where: { id: input.projectId, userId: input.userId },
    select: { id: true, style: true, seriesId: true },
  });
  if (!project) throw new Error("项目不存在或无权访问");
  const readScenes = () =>
    prisma.scene.findMany({
      where: { projectId: input.projectId },
      orderBy: [{ order: "asc" }, { id: "asc" }],
      take: 101,
      select: REVIEW_SCENE_SELECT,
    });
  const scenes = await readScenes();
  if (scenes.length > 100)
    throw new Error("当前集超过100个分镜，请拆分后自动制作");
  if (await isStopped(input))
    return {
      taskId,
      actualCost: 0,
      requiresReview: true,
      artifact: { title: "已停止后续检查", stopped: true },
    };
  if (input.kind === "links") {
    const video = await getUserVideoConfig(
      input.userId,
      input.options.videoConfigId
    );
    if (
      !video ||
      !getVideoModelCapability(video.protocol || "openai", video.model)
        .supportsFirstLastFrame
    )
      return {
        taskId,
        actualCost: 0,
        artifact: {
          title: "所选视频模型不支持首尾帧，保留普通切镜",
          skipped: true,
        },
      };
    const candidates = prefilterLinkCandidates(scenes).filter((pair) => {
      const source = scenes.find((scene) => scene.id === pair.scene.id);
      const next = scenes.find((scene) => scene.id === pair.nextScene.id);
      // 只自动开启已知同地点、未生成视频的连续镜；不替用户撤销现有选择。
      return (
        source &&
        next &&
        !source.videoUrl &&
        !source.videoLinkNext &&
        source.imageUrl &&
        next.imageUrl &&
        source.locationKey &&
        source.locationKey === next.locationKey
      );
    });
    if (!candidates.length)
      return {
        taskId,
        actualCost: 0,
        artifact: { title: "没有需要自动开启的衔接", applied: 0 },
      };
    const config = await getUserLLMConfig(
      input.userId,
      input.options.llmConfigId
    );
    if (!config) throw new Error("请先配置文字模型");
    const raw = await chatCompletion(
      [
        { role: "system", content: LINK_SUGGEST_SYSTEM },
        { role: "user", content: buildLinkSuggestPrompt(candidates) },
      ],
      {
        config,
        temperature: 0.3,
        purpose: "assistant_review",
        maxTokens: 2048,
        timeoutMs: 75_000,
      }
    );
    const suggestions = parseLinkSuggestOutput(raw, candidates);
    if (await isStopped(input))
      return {
        taskId,
        actualCost: 0,
        requiresReview: true,
        artifact: { title: "已停止，未应用衔接建议", stopped: true },
      };
    let applied = 0;
    let conflict = false;
    await prisma.$transaction(async (tx) => {
      for (const suggestion of suggestions) {
        const source = scenes.find((scene) => scene.id === suggestion.sceneId);
        const next = scenes.find(
          (scene) => scene.id === suggestion.nextSceneId
        );
        if (!source || !next) continue;
        // 同时锁住相邻两镜，防止模型返回时下一镜已换图仍写入旧衔接决定。
        await tx.$queryRaw`SELECT "id" FROM "Scene" WHERE "id" IN (${source.id}, ${next.id}) ORDER BY "id" FOR UPDATE`;
        const latest = await tx.scene.findMany({
          where: {
            id: { in: [source.id, next.id] },
            projectId: input.projectId,
          },
          select: {
            id: true,
            order: true,
            imageUrl: true,
            locationKey: true,
            description: true,
            actionBeat: true,
            videoUrl: true,
            videoLinkNext: true,
          },
        });
        const unchanged = [source, next].every((original) => {
          const current = latest.find((scene) => scene.id === original.id);
          return (
            current &&
            current.order === original.order &&
            current.imageUrl === original.imageUrl &&
            current.locationKey === original.locationKey &&
            current.description === original.description &&
            current.actionBeat === original.actionBeat &&
            current.videoUrl === original.videoUrl &&
            current.videoLinkNext === original.videoLinkNext
          );
        });
        if (!unchanged) {
          conflict = true;
          continue;
        }
        const changed = await tx.scene.updateMany({
          where: {
            id: source.id,
            projectId: input.projectId,
            imageUrl: source.imageUrl,
            description: source.description,
            actionBeat: source.actionBeat,
            locationKey: source.locationKey,
            videoUrl: source.videoUrl,
            videoLinkNext: source.videoLinkNext,
          },
          data: { videoLinkNext: true },
        });
        applied += changed.count;
        if (!changed.count) conflict = true;
      }
    });
    return {
      taskId,
      actualCost: 0,
      ...(conflict ? { requiresReview: true } : {}),
      artifact: { title: `已应用${applied}处连续镜衔接`, applied, suggestions },
    };
  }
  if (input.kind !== "inspect") throw new Error("检查工具参数无效");
  const modes = new Map(
    input.seriesPlan?.map(({ sceneId, source }) => [sceneId, source])
  );
  const referenceKeys: Record<string, string> = {};
  const positions = new Map(scenes.map((s, i) => [s.id, i + 1]));
  if (
    scenes.some(
      (scene) =>
        !scene.imageUrl &&
        (!modes.size ||
          (!scene.videoUrl &&
            (!modes.has(scene.id) || modes.get(scene.id) === "still")))
    )
  )
    return {
      taskId,
      actualCost: 0,
      requiresReview: true,
      artifact: { title: "仍有分镜缺图，检查未完成" },
    };
  const config = await getUserLLMConfig(
    input.userId,
    input.options.llmConfigId
  );
  if (!config || !supportsVisionReview(config))
    throw new Error("当前文字模型不支持图像检查，请选择支持视觉的模型");
  let bible: unknown = null;
  if (project.seriesId)
    bible =
      (
        await prisma.series.findFirst({
          where: { id: project.seriesId, userId: input.userId },
          select: { storyBible: true },
        })
      )?.storyBible ?? null;
  // 没有指定首帧的镜头只能审核输入清单，实际人物和道具必须在取片后另审。
  for (const [sceneId, source] of modes) {
    const inputSet = await seriesVideoInputs(input, sceneId, source);
    referenceKeys[sceneId] = inputSet.key;
  }
  const expectedPalette = resolveContinuityReviewPalette(project.style, bible);
  const reviewFingerprint = buildAssistantReviewFingerprint(
    project.style,
    bible,
    scenes,
    input.userId
  );
  // 即使只有一张图或全场都画错，也必须先通过真人风格审核。
  if (resolveStyleId(project.style) === "realistic") {
    const issues: NonNullable<AssistantActionResult["issues"]> = [];
    const pause = (title: string): AssistantActionResult => ({
      taskId,
      actualCost: 0,
      requiresReview: true,
      issues: [],
      artifact: { title },
    });
    for (const scene of scenes) {
      if (await isStopped(input)) return pause("真人实图审核已停止");
      if (!scene.imageUrl) continue;
      const style = await classifyFrameStyle(scene.imageUrl!, config);
      if (!style)
        return pause("无法确认真人画风，请核对图片和视觉模型后重新检查");
      if (style === "illustration")
        issues.push({
          sceneId: scene.id,
          note: "画面误用了插画风格，请按真人电影剧照重新生成，保留角色身份、服装、动作和构图，使用自然肤质、真实织物和实景光照。",
        });
    }
    if (await isStopped(input)) return pause("真人实图审核已停止");
    if (
      (await readAssistantReviewFingerprint(input.userId, input.projectId)) !==
      reviewFingerprint
    )
      return pause("素材已变化，请重新检查");
    if (issues.length)
      return {
        taskId,
        actualCost: 0,
        issues,
        artifact: { title: "发现非真人画面，需修复并复查" },
      };
  }
  const inputs = scenes.map((scene) => ({
    ...scene,
    characterNames: scene.sceneCharacters
      .filter((c) => c.character.userId === input.userId)
      .map((c) => c.character.name),
    outfitNotes: parseOutfitEntries(scene.characterOutfits).map(
      (entry) => `${entry.name}：${entry.outfit}`
    ),
  }));
  const pairs: (ReturnType<typeof buildPairList>[number] & {
    sign?: string;
  })[] = buildPairList(inputs).filter(
    ({ prev, next }) => positions.get(next.id) === positions.get(prev.id)! + 1
  );
  if (modes.size) pairs.push(...fixedSignPairs(inputs));
  const textShots = modes.size
    ? scenes.filter((s) => s.imageUrl && expectedPropText(s.description).length)
    : [];
  if (!pairs.length && !textShots.length)
    return {
      taskId,
      actualCost: 0,
      issues: [],
      artifact: {
        title: modes.size
          ? "已核对参考清单与指定起画图，取片后审核实拍画面"
          : "单镜头无需相邻镜检查",
        ...(modes.size ? { referenceKeys } : { skipped: true }),
        reviewFingerprint,
      },
    };
  const results: ContinuityPairResult[] = [];
  let stopped = false;
  for (const pair of pairs) {
    if (await isStopped(input)) {
      stopped = true;
      break;
    }
    const common =
      pair.prev.characterNames?.filter((name) =>
        pair.next.characterNames?.includes(name)
      ) ?? [];
    const compare = () =>
      compareImagePairWithVision({
        ...(pair.sign && { fixedSign: pair.sign }),
        prevImageUrl: pair.prev.imageUrl!,
        nextImageUrl: pair.next.imageUrl!,
        prevOrder: positions.get(pair.prev.id)!,
        nextOrder: positions.get(pair.next.id)!,
        prevLocationKey: pair.prev.locationKey,
        nextLocationKey: pair.next.locationKey,
        characterNames: common.length ? common : pair.next.characterNames,
        prevDescription: pair.prev.description,
        nextDescription: pair.next.description,
        prevActionBeat: pair.prev.actionBeat,
        nextActionBeat: pair.next.actionBeat,
        prevScreenSide: pair.prev.screenSide,
        nextScreenSide: pair.next.screenSide,
        prevOutfitNotes: pair.prev.outfitNotes,
        nextOutfitNotes: pair.next.outfitNotes,
        expectedPalette,
        llmConfig: config,
        signal: AbortSignal.timeout(75_000),
      });
    let issues = await compare();
    // 只重试没有回执的镜头对。已发现的问题不能通过重复抽检消除。
    if (issues === null && !(await isStopped(input))) issues = await compare();
    results.push({
      prevSceneId: pair.prev.id,
      nextSceneId: pair.next.id,
      nextSceneOrder: positions.get(pair.next.id)!,
      skipped: issues === null,
      issues: issues ?? [],
    });
  }
  const textNotes = new Map<string, string>();
  for (const shot of textShots) {
    if (stopped || (await isStopped(input))) {
      stopped = true;
      break;
    }
    const note = await checkReadableProp(
      shot.description,
      [shot.imageUrl!],
      config
    );
    if (note) textNotes.set(shot.id, note);
  }
  const report = assembleContinuityReport(results);
  // 检查基于固定素材快照；用户中途换图、改台词或排序后，旧报告不能授权下一步。
  const stale =
    (await readAssistantReviewFingerprint(input.userId, input.projectId)) !==
    reviewFingerprint;
  stopped ||= await isStopped(input);
  const repair = new Map<
    string,
    { sceneId: string; anchorSceneId?: string; notes: Set<string> }
  >();
  for (const issue of report.issues.filter(
    (issue) => issue.severity === "严重"
  )) {
    const entry = repair.get(issue.sceneId) ?? {
      sceneId: issue.sceneId,
      anchorSceneId: issue.prevSceneId,
      notes: new Set<string>(),
    };
    entry.notes.add(issue.fixNote);
    repair.set(issue.sceneId, entry);
  }
  for (const [sceneId, note] of textNotes) {
    const entry = repair.get(sceneId) ?? { sceneId, notes: new Set<string>() };
    entry.notes.add(note);
    repair.set(sceneId, entry);
  }
  // 未完整检查不能继续收费生成视频；严重问题按镜合并，避免同一图反复收费修复。
  const requiresReview =
    stale ||
    stopped ||
    report.skippedPairs > 0 ||
    results.length !== pairs.length;
  return {
    taskId,
    actualCost: 0,
    requiresReview,
    issues: stale
      ? []
      : [...repair.values()].map(({ notes, ...entry }) => ({
          ...entry,
          note: [...notes].join("；").slice(0, 1000),
        })),
    artifact: {
      title: stale
        ? "素材已变化，请重新检查"
        : stopped
          ? "视觉检查已停止"
          : textNotes.size
            ? "有" + textNotes.size + "镜实物文字未能核对，需修复后复查"
            : report.summary,
      report,
      stale,
      stopped,
      totalPairs: pairs.length,
      ...(!requiresReview &&
        !repair.size && {
          reviewFingerprint,
          ...(modes.size && { referenceKeys }),
        }),
    },
  };
}
