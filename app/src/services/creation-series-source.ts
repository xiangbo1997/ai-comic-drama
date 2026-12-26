import { resolveStyleId } from "@/lib/prompts/style-packs";
import type { Prisma } from "@prisma/client";
import type { CreationRun } from "@/lib/creation-agent";
import { resolveDialogueDelivery } from "@/lib/dialogue-delivery";
import { MUSE_MAX_SECONDS, MUSE_MIN_SECONDS } from "@/lib/muse2api-settings";
import { prisma } from "@/lib/prisma";
import { currentReview } from "@/lib/screenplay/contracts";
import { screenplayStoryboardBlock } from "@/lib/screenplay/storyboard-source";
import { estimateSpeechSeconds } from "@/lib/shot-timing";
import { stableHash } from "@/lib/stable-hash";
import {
  formatTimedDirectionCues,
  suggestTimedBeat,
  type TimedDirectionCues,
} from "@/lib/timed-storyboard-direction";
import {
  assertBoardTiming,
  parseTraditionalScript,
  timedDocumentSchema,
  timedShotDirectionVisual,
  validateStoryboardDocument,
  type TimedEpisode,
  type SourceScene,
} from "@/lib/timed-storyboard";
import {
  inspectStoryboardTiming,
  timedDirectorProductionIssue,
  timedProductionSeconds,
} from "@/lib/timed-storyboard-editing";
import {
  lockWritingWorkspace,
  snapshotWritingWorkspace,
  writingJson,
  writingWorkflowSnapshot,
} from "./screenplay/store";
import { planSeriesVisuals } from "./creation-series-visuals";

type Tx = Prisma.TransactionClient;
type BoundProject = { projectId: string; revisionId: string };
type SeriesSource = BoundProject & {
  sceneCount: number;
  unconfirmed?: boolean;
};

function object(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}

// 自动拆分仅影响制作副本。保留原句、标点和顺序，追加的动作镜不重复播音。
function clips(
  duration: number,
  dialogue: string | null,
  cap = MUSE_MAX_SECONDS
) {
  const parts: string[] = [];
  let text = "";
  for (const char of dialogue ?? "") {
    if (text && estimateSpeechSeconds(text + char) > cap) {
      parts.push(text);
      text = "";
    }
    text += char;
  }
  if (text) parts.push(text);
  const count = Math.max(1, Math.ceil(duration / cap), parts.length);
  let remaining = duration;
  return Array.from({ length: count }, (_, i) => {
    const dialogue = parts[i] || null;
    const seconds = Math.max(
      1,
      Math.ceil(remaining / (count - i)),
      Math.ceil(estimateSpeechSeconds(dialogue ?? ""))
    );
    remaining -= seconds;
    return { duration: seconds, dialogue };
  });
}

type Cast = { id: string; name: string; aliases: string[] }[];
// 只采用本剧骨架中独占的别名，不按用户角色库全局同名匹配。
function seriesCast(
  characters: { id: string; name: string }[],
  raw: unknown
): Cast {
  const roles = Array.isArray(raw) ? raw.map(object) : [];
  const owners = new Map<string, Set<string>>();
  for (const role of roles) {
    if (typeof role.name !== "string" || !Array.isArray(role.aliases)) continue;
    for (const alias of role.aliases) {
      if (
        typeof alias !== "string" ||
        !alias.trim() ||
        characters.some((c) => c.name === alias)
      )
        continue;
      const names = owners.get(alias) ?? new Set<string>();
      names.add(role.name);
      owners.set(alias, names);
    }
  }
  return characters.map(({ id, name }) => ({
    id,
    name,
    aliases: [
      name,
      ...[...owners]
        .filter(([, names]) => names.size === 1 && names.has(name))
        .map(([alias]) => alias),
    ],
  }));
}

function speech(label: string, text: string, cast: Cast) {
  const tag = label
    .replace(/[（(【[].*$/u, "")
    .replace(/说$/u, "")
    .trim();
  const name = cast.find((c) => c.aliases.includes(tag))?.name ?? tag;
  const narration = /^(?:【|\[)?(?:旁白|解说)(?:】|\])?$/u.test(label);
  const delivery = resolveDialogueDelivery(label + "：" + text);
  const offscreen =
    narration ||
    delivery !== "onscreen" ||
    /电话|画外|听筒|免提|来电人|隔门|客服|心声|独白|[（(· ](?:O\.?S|V\.?O)\b/iu.test(
      label
    );
  if (!narration && offscreen && delivery === "onscreen")
    label = "VO：" + label;
  return { name, label, text, narration, offscreen };
}
type Speech = ReturnType<typeof speech>;

function soundAndCast(cast: Cast, lines: Speech[], visible: string[]) {
  const characters = cast.filter(({ name }) => visible.includes(name));
  const narration =
    lines
      .filter((l) => l.narration)
      .map((l) => l.text)
      .join("\n") || null;
  const dialogue =
    lines
      .filter((l) => !l.narration)
      .map((l) => {
        if (!l.label) return l.text;
        const raw =
          lines.length === 1 &&
          !l.offscreen &&
          l.name === l.label &&
          characters.some((c) => c.name === l.name);
        return raw ? l.text : l.label + "：" + l.text;
      })
      .join("\n") || null;
  return {
    dialogue,
    narration,
    selectedCharacterIds: characters.map((c) => c.id),
    sceneCharacters: characters.map(({ id: characterId, name }) => ({
      characterId,
      dialogue:
        lines
          .filter((l) => l.name === name && !l.offscreen)
          .map((l) => l.text)
          .join("\n") || null,
    })),
  };
}

// 正文没有导演分镜时，同一场里动作和说话可以同时发生。短问答同镜，
// 不跨场、不混淆画内外声，避免每个标点或反应动作都产生一段计费视频。
export function draftScenes(
  scene: SourceScene,
  cast: Cast,
  directed = true,
  cap = MUSE_MAX_SECONDS
) {
  const groups: {
    actions: string[];
    lines: Speech[];
    seconds: number;
    camera: string;
  }[] = [];
  let pending: string[] = [];
  let camera = "static";
  const locationKey =
    scene.location
      .replace(
        /^(?:内外|内\/外|内|外)\s+(?:日|夜|清晨|晨|黄昏|昏|傍晚)\s+/u,
        ""
      )
      .trim() || "地点待核对";
  function group(line?: Speech) {
    const seconds = line ? estimateSpeechSeconds(line.text) : 0;
    const prev = groups.at(-1);
    const together = prev && prev.seconds + seconds + (line ? 0.3 : 0);
    if (
      prev &&
      (!directed || prev.camera === camera) &&
      together !== undefined &&
      together <= cap &&
      (!line ||
        (prev.lines.length < 2 &&
          prev.lines[0]?.offscreen === line.offscreen &&
          prev.lines[0]?.narration === line.narration &&
          (prev.seconds < 4.5 || seconds < 2.5))) &&
      [...prev.actions, ...pending].join("").length <= 105
    ) {
      prev.actions.push(...pending);
      if (line) prev.lines.push(line);
      prev.seconds = together;
    } else {
      groups.push({
        actions: pending,
        lines: line ? [line] : [],
        seconds,
        camera,
      });
    }
    pending = [];
  }
  for (const item of scene.lines) {
    if (item.kind === "action") {
      if (item.text.startsWith("【运镜】")) {
        if (directed && pending.length) group();
        camera = item.text.slice(4).trim() || camera;
        continue;
      }
      if (pending.length && pending.join("").length + item.text.length > 105)
        group();
      pending.push(item.text);
    } else {
      for (const part of clips(1, item.text, cap))
        if (part.dialogue)
          group(speech(item.speaker ?? "", part.dialogue, cast));
    }
  }
  if (pending.length) group();
  const visuals = planSeriesVisuals(cast, groups);
  return groups.map(
    ({ lines, actions, seconds, camera: shotCamera }, index) => {
      const action = actions.join(" ");
      const speakers = lines.filter((l) => !l.offscreen).map((l) => l.name);
      const { visible, constraints } = visuals[index];
      const focus = speakers.length
        ? speakers.join("、") +
          (speakers.length === 1 ? "开口，听者不跟读。" : "依次开口。")
        : lines.length
          ? visible.length
            ? "保持发声者在画外，画面表现" +
              visible.join("、") +
              "的听者反应，人物不做口型。"
            : "保持发声者在画外，只拍已建立场景，不新增人物。"
          : "";
      const opening = actions[0] || focus;
      const reaction = Boolean(lines[0]?.offscreen && visible.length);
      const beat = suggestTimedBeat(
        [action, ...lines.map((line) => line.text)].join(" "),
        reaction
      );
      const cutReason = {
        setup: "先看清在场关系，待主体动作或对白落定",
        conflict: "等对方听清质问，再看对方如何回应",
        outburst: "留到情绪峰值后的第一次呼吸",
        reveal: "信息完整呈现后再交给知情者的反应",
        prop: "看清手与物件的接触和最终位置",
        reversal: "留住认知改变的一拍，再接下一动作",
        suspense: "问句或声音落下，保留等待回应的一拍",
        reaction: "听完画外原句，待听者目光变化后再切",
      }[beat];
      const pause =
        reaction || beat === "reveal" || beat === "suspense" ? 0.7 : 0.3;
      const speechMs = Math.ceil(seconds * 1000);
      const director: TimedDirectionCues | undefined = directed
        ? {
            beat,
            cutReason,
            audio: {
              delivery: !lines.length
                ? "silent"
                : lines[0].narration
                  ? "narration"
                  : lines[0].offscreen
                    ? "offscreen"
                    : "onscreen",
              ambient: "沿用本场底声",
              sfx: actions.length ? "只保留动作对应声" : "无",
              music: "无",
              ...(speechMs && { speechStartMs: 0, speechEndMs: speechMs }),
            },
          }
        : undefined;
      const shotType =
        speakers.length === 1 ? "近景" : index === 0 ? "全景" : "中景";
      return {
        ...soundAndCast(cast, lines, visible),
        director,
        duration: Math.min(
          cap,
          Math.max(
            directed ? MUSE_MIN_SECONDS : 3,
            Math.ceil(seconds + (directed ? pause : 0.2)),
            Math.ceil(action.length / 18)
          )
        ),
        description: [
          scene.location,
          opening,
          actions.length && focus,
          constraints,
          director && formatTimedDirectionCues(director),
        ]
          .filter(Boolean)
          .join("。"),
        locationKey,
        shotType: !directed
          ? shotType
          : reaction
            ? "近景"
            : (beat === "prop" || beat === "reveal") && !lines.length
              ? "特写"
              : speakers.length > 1 || (visible.length > 1 && speakers.length)
                ? "中近景"
                : shotType,
        actionBeat: actions.slice(1).join(" ") || null,
        lighting: "沿用本场光源和人物站位",
        cameraMovement: directed ? shotCamera : camera,
      };
    }
  );
}

const continuationPrefix = "【同镜续拍】";

export function boardScenes(board: TimedEpisode, cast: Cast) {
  return board.scenes.flatMap((scene) =>
    scene.segments.flatMap((segment) =>
      segment.shots.flatMap((shot) => {
        const director = shot.direction;
        const description = [
          timedShotDirectionVisual(shot),
          director?.audio && shot.sound,
          director?.cutReason && director.cut,
        ]
          .filter(Boolean)
          .join("\n");
        const visible = shot.direction?.characters.map(({ name }) => name);
        const end = director?.audio?.speechEndMs;
        const duration = Math.max(
          timedProductionSeconds(shot),
          Math.ceil((end ?? 0) / 1000)
        );
        // 已核对的实读/语速窗口优先，避免再次按通用语速拆句、截掉镜末关键字。
        const parts =
          end && duration <= board.options.clipSec
            ? [{ duration, dialogue: shot.dialogue ?? null }]
            : clips(duration, shot.dialogue ?? null, board.options.clipSec);
        return parts.map((part, partIndex) => {
          const lines = part.dialogue
            ? [speech(shot.speaker ?? "", part.dialogue, cast)]
            : [];
          if (
            director?.audio?.delivery === "offscreen" &&
            lines[0] &&
            !lines[0].offscreen
          ) {
            lines[0].offscreen = true;
            lines[0].label = "VO：" + lines[0].label;
          }
          const names =
            visible ??
            cast
              .filter(
                ({ name }) =>
                  ((description.includes(name) ||
                    scene.characters.includes(name)) &&
                    !lines.some((l) => l.offscreen && l.name === name)) ||
                  lines.some((l) => !l.offscreen && l.name === name)
              )
              .map((c) => c.name);
          return {
            ...soundAndCast(cast, lines, names),
            director: director && {
              ...director,
              shotId: shot.id,
              segmentId: segment.id,
              startMs: shot.startMs,
              endMs: shot.endMs,
              partIndex,
              stateBefore: shot.stateBefore,
              stateAfter: shot.stateAfter,
            },
            duration: part.duration,
            // 分段序号在每个原始 shot 重新起算，不能把相邻分镜当作同镜续拍。
            description:
              partIndex > 0 ? continuationPrefix + description : description,
            locationKey: scene.location,
            shotType: shot.shotSize,
            actionBeat: shot.direction?.performance ?? shot.action ?? null,
            lighting: shot.lighting,
            cameraMovement: shot.camera,
          };
        });
      })
    )
  );
}

const sceneFields = {
  order: true,
  description: true,
  dialogue: true,
  narration: true,
  duration: true,
  shotType: true,
  locationKey: true,
  actionBeat: true,
  lighting: true,
  cameraMovement: true,
  selectedCharacterIds: true,
  sceneCharacters: {
    select: { characterId: true, dialogue: true },
    orderBy: { characterId: "asc" },
  },
} satisfies Prisma.SceneSelect;

async function timedRevision(tx: Tx, userId: string, scope: string) {
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${"timed-storyboard:" + userId + ":" + scope},0))`;
  return tx.timedStoryboardRevision.findFirst({
    where: { userId, scope },
    orderBy: { version: "desc" },
  });
}

async function source(
  tx: Tx,
  userId: string,
  run: CreationRun,
  episode: number,
  expected?: BoundProject
): Promise<SeriesSource> {
  const result = run.result;
  const originId = result?.episodes[episode - 1]?.projectId;
  const workspaceId = run.writingWorkspaceId ?? result?.screenplayId;
  const handoff =
    !!workspaceId &&
    result?.screenplayId === workspaceId &&
    result.storyboardId === "screenplay:" + workspaceId;
  const unitKey = "episode-" + episode;
  const label = "第 " + episode + " 集";
  const changed = label + "正文、分镜或制作项目已更新，请重新生成制作计划。";
  if (
    !result ||
    !originId ||
    !workspaceId ||
    !result.screenplayId ||
    (!handoff && result.storyboardId !== "standalone:" + run.id)
  )
    throw new Error(label + "缺少关联的创作项目。");
  const workspace = await lockWritingWorkspace(tx, userId, workspaceId);
  if (!handoff && workspace.operationId !== "creation:" + run.id)
    throw new Error("剧本不属于当前创作项目。");
  const snapshot = writingWorkflowSnapshot(
    await snapshotWritingWorkspace(tx, userId, workspaceId)
  );
  const unit = snapshot.units.find(
    (u) => u.key === unitKey && u.order === episode && u.unitType === "episode"
  );
  const script = snapshot.artifacts.find(
    (a) => a.unitKey === unitKey && a.kind === "script"
  );
  if (
    !unit ||
    !script?.text.trim() ||
    !script.revisionId ||
    script.stale ||
    script.projectionStatus !== "current" ||
    (expected && script.revisionId !== expected.revisionId)
  )
    throw new Error(changed);
  if (script.locked)
    throw new Error(label + "正文已锁定，请先在剧本撰写核对。");
  if (handoff && (!script.confirmed || !currentReview(script)))
    throw new Error(label + "请先审核并确认当前正文，再核对全剧制作计划。");
  if (
    script.review &&
    (!currentReview(script) ||
      script.review.issues?.some((issue) => issue.severity === "critical"))
  )
    throw new Error(label + "当前正文尚未通过审核，请先核对审核意见。");
  const revisionId = script.revisionId;
  const revision = await tx.writingRevision.findFirst({
    where: { id: revisionId, artifactId: script.id, candidate: false },
    select: { source: true, inputManifest: true },
  });
  if (
    !revision ||
    script.contentHash !==
      stableHash({ content: script.content, text: script.text })
  )
    throw new Error(changed);
  const manifest = object(revision.inputManifest);
  if (manifest.hookReview && object(manifest.hookReview).status !== "PASS")
    throw new Error(label + "开篇审核尚未通过，请先完成审核。");
  // 整剧制作允许明确标注的纯 Agent 草稿，人工稿继续走人工确认，不改写任何写作状态。
  if (
    !script.confirmed &&
    (revision.source !== "ai_agent" ||
      !["creation_agent", "editorial_adaptation"].includes(
        String(manifest.source)
      ) ||
      (await tx.writingRevision.count({
        where: {
          artifactId: script.id,
          candidate: false,
          source: { not: "ai_agent" },
        },
      })))
  )
    throw new Error(label + "含未确认的人工稿，请先在剧本撰写确认当前版本。");

  const original = await tx.project.findFirst({
    where: {
      id: originId,
      userId,
      episodeNumber: episode,
      seriesId: result.seriesId,
      series: { userId },
    },
    select: {
      id: true,
      inputText: true,
      generationParams: true,
      style: true,
      aspectRatio: true,
      characters: {
        select: {
          character: { select: { id: true, userId: true, name: true } },
        },
        orderBy: { characterId: "asc" },
      },
      locations: {
        select: { locationKey: true, description: true, imageUrl: true },
      },
      scenes: { select: sceneFields, orderBy: { order: "asc" } },
    },
  });
  const params = object(original?.generationParams);
  const writing = object(params.writingSource);
  // 手工交接必须和同用户、同集、同版正文的交接记录相符，不凭客户端传入的项目编号建立信任。
  const linked = handoff
    ? result.seriesId &&
      writing.workspaceId === workspaceId &&
      writing.unitKey === unitKey &&
      writing.revisionId === revisionId &&
      writing.contentHash === script.contentHash &&
      original?.inputText === script.text &&
      (await tx.writingHandoff.findFirst({
        where: {
          userId,
          workspaceId,
          unitKey,
          sourceRevisionId: revisionId,
          sourceHash: script.contentHash,
          projectId: originId,
          seriesId: result.seriesId,
          status: "COMPLETED",
        },
        select: { id: true },
      }))
    : params.creationRunId === run.id &&
      params.screenplayId === result.screenplayId;
  if (
    !original ||
    !linked ||
    original.characters.some(({ character }) => character.userId !== userId)
  )
    throw new Error(label + "原项目或角色归属已变化，请核对后重试。");
  const cast = seriesCast(
    original.characters.map(({ character }) => character),
    snapshot.artifacts.find(
      (a) => a.kind === "skeleton" && a.unitKey === "global" && !a.stale
    )?.content.characters
  );
  const resultFor = (projectId: string, sceneCount: number) => {
    if (expected && expected.projectId !== projectId) throw new Error(changed);
    if (!sceneCount || sceneCount > 100)
      throw new Error(label + "需要 1 到 100 个制作镜头，请先核对分镜。");
    return {
      projectId,
      revisionId,
      sceneCount,
      unconfirmed: !script.confirmed,
    };
  };

  const text = screenplayStoryboardBlock(episode, unit.title, script.text);
  const initial =
    !handoff &&
    script.revisionNumber === 1 &&
    manifest.source === "creation_agent" &&
    script.text === original.inputText;
  const latest = await timedRevision(
    tx,
    userId,
    "standalone:script-" + revisionId
  );
  let published = latest;
  let board: TimedEpisode | undefined;
  if (latest) {
    const doc = timedDocumentSchema.parse(latest.document);
    const binding = doc.screenplay;
    const production = binding?.production;
    if (
      !binding ||
      binding.workspaceId !== workspaceId ||
      binding.unitKey !== unitKey ||
      binding.revisionId !== revisionId ||
      doc.source !== text ||
      doc.mode !== "script" ||
      (production &&
        (production.contentHash !== script.contentHash ||
          production.dependenciesHash !== script.dependenciesHash ||
          production.storyboardSourceHash !== stableHash(text)))
    )
      throw new Error(changed);
    const selected = doc.boards.find((b) => b.episodeId === String(episode));
    if (!selected)
      throw new Error(label + "时间分镜未完成，请先保存当前集分镜。");
    if (!initial) validateStoryboardDocument(doc);
    board = selected;
  } else if (initial) {
    published = await timedRevision(tx, userId, result.storyboardId);
    if (!published) throw new Error(changed);
    const selected = timedDocumentSchema
      .parse(published.document)
      .boards.find((b) => b.episodeId === unitKey);
    if (!selected) throw new Error(changed);
    const needsVoice = selected.scenes.some((s) =>
      s.segments.some((segment) =>
        segment.shots.some(
          (shot) =>
            shot.dialogue &&
            speech(shot.speaker ?? "", shot.dialogue, cast).offscreen
        )
      )
    );
    if (
      published.version === 1 &&
      !needsVoice &&
      original.scenes.every(
        (scene) =>
          scene.duration <= selected.options.clipSec &&
          scene.duration >= estimateSpeechSeconds(scene.dialogue ?? "")
      )
    )
      return resultFor(originId, original.scenes.length);
    board = selected;
  }
  let planned: ReturnType<typeof boardScenes> | ReturnType<typeof draftScenes>;
  let directedDraft = false;
  if (!board) {
    const { episodes } = parseTraditionalScript(
      text.replace(/^出场人物[：:]/gmu, "人物：")
    );
    if (episodes.length !== 1 || episodes[0].id !== String(episode))
      throw new Error(label + "场次编号与正文不匹配，请先核对。");
    // 运行中的旧版制作计划继续按当时的拆镜规则校验，新计划使用新的制作副本。
    directedDraft =
      !expected ||
      !!(await tx.project.findFirst({
        where: {
          userId,
          id: expected.projectId,
          generationParams: {
            path: ["creationSeriesSource", "directorVersion"],
            equals: 1,
          },
        },
        select: { id: true },
      }));
    planned = episodes[0].scenes.flatMap((scene) =>
      draftScenes(scene, cast, directedDraft, run.clipSec)
    );
  } else {
    assertBoardTiming(board);
    const issue = timedDirectorProductionIssue(board);
    if (issue) throw new Error(label + issue);
    if (
      (latest || (published && published.version > 1)) &&
      inspectStoryboardTiming(board, { forProduction: true }).length
    )
      throw new Error(label + "时间分镜有对白时长或连戏问题，请先核对。");
    planned = boardScenes(board, cast);
  }
  const directorTimeline = planned
    .map(({ director }, index) => ({
      order: index + 1,
      director,
    }))
    .filter((item) => item.director);
  const rows = planned.map(({ director: _director, ...scene }, index) => ({
    ...scene,
    order: index + 1,
  }));
  const writingSource = {
    workspaceId,
    unitKey,
    revisionId,
    contentHash: script.contentHash,
    dependenciesHash: script.dependenciesHash,
  };
  const provenance = {
    ...(handoff && result.assetIds?.length && { propIds: result.assetIds }),
    // 仅隔离自动拆镜旧副本，不变更已发布分镜和原项目的复用条件。
    ...(!board && { draftVisuals: 1 }),
    ...(directedDraft && { directorVersion: 1 }),
    ...(board &&
      rows.some((row) => row.description.startsWith(continuationPrefix)) && {
        boardContinuation: 1,
      }),
    // 真人画风旧版副本可能带有漫画首帧和旧审核，隔离旧产物并保留原有编辑历史。
    ...(resolveStyleId(original.style) === "realistic" && {
      liveActionReview: 1,
      style: original.style,
    }),
    originId,
    writingSource,
    storyboard: published && {
      scope: published.scope,
      version: published.version,
      episodeId: board?.episodeId,
    },
  };
  const key = stableHash(provenance);

  // 写作工作区锁串行化并发准备。只复用输入仍相同的副本，图像、视频等生成结果不参与比较。
  const saved = await tx.project.findFirst({
    where: {
      userId,
      generationParams: { path: ["creationSeriesSource", "key"], equals: key },
    },
    select: {
      id: true,
      inputText: true,
      generationParams: true,
      scenes: {
        select: {
          ...sceneFields,
          videoUrl: true,
          videoStatus: true,
          imageUrl: true,
        },
        orderBy: { order: "asc" },
      },
    },
  });
  if (saved) {
    // 地点工具会补齐物理地点，视频成功会回填实测片长。这些输出不可覆盖对白、动作或其他预算输入。
    const inputs = saved.scenes.map(
      ({ videoUrl, videoStatus, imageUrl, ...scene }, index) => {
        const planned = rows[index];
        if (!planned) return scene;
        if (videoStatus === "COMPLETED" && videoUrl && scene.duration > 0)
          scene.duration = planned.duration;
        if (!planned.locationKey || imageUrl || videoUrl)
          scene.locationKey = planned.locationKey;
        return scene;
      }
    );
    if (
      saved.inputText !== script.text ||
      stableHash(object(saved.generationParams).writingSource) !==
        stableHash(writingSource) ||
      stableHash(inputs) !== stableHash(rows)
    )
      throw new Error(
        label +
          "制作副本已经手工改动，请先在制作项目核对镜头或从当前正文另存新版。"
      );
    return resultFor(saved.id, saved.scenes.length);
  }
  if (expected) throw new Error(changed);
  const project = await tx.project.create({
    data: {
      userId,
      title: `${workspace.title} · 第${episode}集 · 正文 v${script.revisionNumber}`,
      inputText: script.text,
      style: original.style,
      aspectRatio: original.aspectRatio,
      generationParams: writingJson({
        creationRunId: run.id,
        screenplayId: workspaceId,
        seriesId: result.seriesId,
        episodeNumber: episode,
        assetIds: result.assetIds,
        writingSource,
        ...(directorTimeline.length && { directorTimeline }),
        creationSeriesSource: { ...provenance, key },
      }),
      characters: { create: cast.map((c) => ({ characterId: c.id })) },
      locations: {
        create: original.locations.filter(({ locationKey }) =>
          rows.some((row) => row.locationKey === locationKey)
        ),
      },
      scenes: {
        create: rows.map(({ sceneCharacters, ...row }) => ({
          ...row,
          sceneCharacters: { create: sceneCharacters },
        })),
      },
    },
    select: { id: true },
  });
  return resultFor(project.id, rows.length);
}

export async function prepareSeriesSource(
  userId: string,
  run: CreationRun,
  episode: number
): Promise<SeriesSource> {
  return prisma.$transaction((tx) => source(tx, userId, run, episode), {
    timeout: 30000,
  });
}

export async function assertSeriesSource(
  userId: string,
  run: CreationRun,
  episode: number,
  projectId: string,
  revisionId: string
): Promise<void> {
  await prisma.$transaction(
    (tx) => source(tx, userId, run, episode, { projectId, revisionId }),
    { timeout: 30000 }
  );
}
