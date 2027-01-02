import { z } from "zod";
import { prisma } from "@/lib/prisma";
import {
  assetHash,
  assetApprovedForScope,
  scopeCovers,
} from "@/lib/assets/contracts";
import { assetQuickVariant, assetVariantScope } from "@/lib/assets/authoring";
import {
  assetSetVoice,
  type AssetSet,
  type AssetSetMember,
} from "@/lib/assets/sets";
import { productionShotHash } from "@/lib/assets/storyboard-shot-hash";
import type { AssetBindingItem, AssetScope } from "@/lib/assets/types";
import {
  validateStoryboardDocument,
  timedDocumentSchema,
  timedShotDirectionVisual,
  type TimedDocument,
} from "@/lib/timed-storyboard";
import {
  inspectStoryboardTiming,
  timedProductionSeconds,
  timedDirectorProductionIssue,
} from "@/lib/timed-storyboard-editing";
import {
  storyboardShotMatches,
  storyboardMatchIssues,
  canContinueStoryboardShot,
  storyboardVideoInputs,
  type ProjectStoryboardContext,
  type ProjectStoryboardShot,
  type StoryboardImportPreview,
} from "@/lib/video-storyboard";
import {
  AssetStoreError,
  adoptAsset,
  assetJson,
  assetTransaction,
  bindSceneAssets,
  createAssetState,
  requireAssetMedia,
  type AssetTransaction,
} from "@/services/assets/store";
import { savedProjectSource } from "@/services/assets/scene-generation";
import { readAssetSet } from "@/services/assets/sets";
import { WritingHttpError } from "@/services/screenplay/http";
import {
  readTimedStoryboardSource,
  timedSourceScopeZ,
} from "@/services/timed-storyboard-sources";

const id = z.string().min(1).max(160);
const episodeIds = z
  .array(z.string().min(1).max(200))
  .min(1)
  .max(100)
  .optional();
const importSource = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("file"), document: timedDocumentSchema }),
  z.object({
    kind: z.literal("internal"),
    scope: timedSourceScopeZ,
    version: z.number().int().positive(),
  }),
]);
export const storyboardRequestSchema = z.discriminatedUnion("action", [
  z
    .object({
      action: z.literal("video-input"),
      sceneId: id,
      mode: z.enum(storyboardVideoInputs),
    })
    .strict(),
  z
    .object({
      action: z.literal("import"),
      source: importSource,
      episodeIds,
      preview: z.boolean().optional(),
      token: z
        .string()
        .regex(/^[a-f0-9]{64}$/)
        .optional(),
    })
    .strict(),
  z
    .object({
      action: z.literal("match"),
      assetSetId: id,
      sceneId: id.optional(),
    })
    .strict(),
  z
    .object({
      action: z.literal("references"),
      sceneId: id,
      assetSetId: id,
      selectedIds: z.array(id).max(30),
    })
    .strict(),
]);

type StoryboardRequest = z.infer<typeof storyboardRequestSchema>;
type StoryboardState = {
  assetSet?: { id: string; name: string };
  shots: ProjectStoryboardShot[];
};
function projectParams(generationParams: unknown) {
  return generationParams &&
    typeof generationParams === "object" &&
    !Array.isArray(generationParams)
    ? (generationParams as Record<string, unknown>)
    : {};
}
function projectStoryboardState(generationParams: unknown): StoryboardState {
  const params = projectParams(generationParams);
  const state = params.videoStoryboard as StoryboardState | undefined;
  if (state && Array.isArray(state.shots)) return state;
  const oldSet = params.storyboardAssetSet as StoryboardState["assetSet"];
  return { assetSet: oldSet, shots: [] };
}
async function context(
  userId: string,
  state: StoryboardState,
  set?: AssetSet | null
) {
  const assetSet =
    set === undefined && state.assetSet
      ? await readAssetSet(userId, state.assetSet.id).catch(
          (error: unknown) => {
            if (error instanceof AssetStoreError && error.status === 404)
              return null;
            throw error;
          }
        )
      : set;
  return {
    assetSet: assetSet
      ? {
          id: assetSet.id,
          name: assetSet.name,
          members: assetSet.members.map((member) => {
            const voiceName = assetSetVoice(member)?.name;
            return {
              assetId: member.assetId,
              name: member.name,
              kind: member.kind,
              ...(voiceName ? { voiceName } : {}),
            };
          }),
        }
      : null,
    shots: state.shots,
  } satisfies ProjectStoryboardContext;
}
export async function readProjectStoryboard(userId: string, projectId: string) {
  const project = await prisma.project.findFirst({
    where: { userId, id: projectId },
    select: { generationParams: true, scenes: { select: { id: true } } },
  });
  if (!project) throw new WritingHttpError("项目不存在", 404);
  const state = projectStoryboardState(project.generationParams);
  const sceneIds = new Set(project.scenes.map((scene) => scene.id));
  return context(userId, {
    ...state,
    shots: state.shots.filter((shot) => sceneIds.has(shot.sceneId)),
  });
}

function productionBoards(document: TimedDocument, selected?: string[]) {
  if (document.mode === "interactive")
    throw new WritingHttpError(
      "请在时间分镜选定一条制作路径，再导入到项目",
      409
    );
  try {
    validateStoryboardDocument(document);
  } catch (error) {
    throw new WritingHttpError(
      error instanceof Error ? error.message : "分镜校验失败"
    );
  }
  const boards = document.boards.filter(
    (board) => !selected || selected.includes(board.episodeId)
  );
  if (!boards.length || (selected && new Set(selected).size !== boards.length))
    throw new WritingHttpError("没有找到选中的分镜集数");
  for (const board of boards) {
    const directionIssue = timedDirectorProductionIssue(board);
    if (directionIssue)
      throw new WritingHttpError(`${board.title} · ${directionIssue}`, 409);
    const issue = inspectStoryboardTiming(board, { forProduction: true })[0];
    if (issue?.kind === "speech")
      throw new WritingHttpError(
        `${board.title}的 ${issue.shotId} 对白时长不足，请在时间分镜中调整后重新导入`,
        409
      );
    if (issue?.kind === "continuity")
      throw new WritingHttpError(
        `${board.title}的 ${issue.sceneId} 连戏待核对，请在时间分镜确认后重新导入`,
        409
      );
  }
  return boards;
}

async function prepareReference(
  tx: AssetTransaction,
  userId: string,
  projectId: string,
  set: AssetSet,
  member: AssetSetMember,
  stateVariant?: string
) {
  for (const ref of member.images) {
    try {
      const media = await requireAssetMedia(userId, ref.mediaId, undefined, tx);
      if (
        media.contentHash !== ref.contentHash ||
        media.variantId !== ref.variantId ||
        media.variant.revisionId !== member.revisionId ||
        media.variant.assetId !== member.assetId
      )
        continue;
      const axes = media.variant.axes as Record<string, unknown>;
      // 自动匹配优先使用套装主参考，专项派生图仍可通过高级绑定选用。
      if (
        stateVariant
          ? stateVariant !== media.variant.name
          : assetQuickVariant(
              typeof axes.intent === "string" ? axes.intent : undefined
            ) ||
            (member.kind === "character" && axes.axis === "造型")
      )
        continue;
      const reviews = media.reviews.map((review) => ({
        ...review,
        scope: review.scope as unknown as AssetScope,
      }));
      const requested = assetVariantScope({ name: media.variant.name, axes });
      const scope = reviews.find(
        (review) =>
          scopeCovers(review.scope, {
            ...requested,
            style: review.scope.style,
          }) && assetApprovedForScope({ ...media, reviews }, review.scope)
      )?.scope;
      if (!scope) continue;
      const instance = await adoptAsset(
        userId,
        member.assetId,
        {
          projectId,
          revisionId: member.revisionId,
          name: member.name,
          operationId: assetHash({
            projectId,
            assetId: member.assetId,
            revisionId: member.revisionId,
          }),
        },
        tx,
        set.id
      );
      return {
        ...ref,
        instanceId: instance.id,
        revisionId: member.revisionId,
        required: true,
        scope,
      };
    } catch (error) {
      if (error instanceof AssetStoreError && error.status < 500) continue;
      throw error;
    }
  }
  return null;
}

function storyboardAssetState(
  member: AssetSetMember,
  shot: ProjectStoryboardShot
) {
  return member.storyboardStates?.find((state) => {
    if (
      state.shotId !== shot.shotId ||
      (state.sceneId &&
        state.sceneId !== shot.sourceSceneId &&
        (!shot.source || Boolean(shot.sourceSceneId)))
    )
      return false;
    if (state.scope && shot.source?.scope === state.scope)
      return (
        state.version === shot.source.version &&
        state.episodeId === shot.source.episodeId
      );
    return (
      !shot.source &&
      !!state.shotHash &&
      state.shotHash === shot.sourceContent &&
      state.episodeId === shot.sourceEpisodeId
    );
  });
}

async function synchronizeReferences(
  tx: AssetTransaction,
  userId: string,
  projectId: string,
  state: StoryboardState,
  set: AssetSet,
  input: Exclude<StoryboardRequest, { action: "import" }>
) {
  const requested = input.sceneId
    ? state.shots.filter((shot) => shot.sceneId === input.sceneId)
    : state.shots;
  if (input.sceneId && (state.assetSet?.id !== set.id || !requested.length))
    throw new WritingHttpError("套装或分镜已变化，请重新打开当前分镜", 409);
  const explicit =
    input.action === "references" ? [...new Set(input.selectedIds)] : null;
  const setIds = new Set(set.members.map((member) => member.assetId));
  if (explicit?.some((memberId) => !setIds.has(memberId)))
    throw new WritingHttpError("只能使用已关联套装里的素材");
  const selected = new Map(
    requested.map((shot) => {
      const automatic = [
        ...storyboardShotMatches(set, shot).map(({ assetId }) => assetId),
        ...set.members
          .filter((member) => storyboardAssetState(member, shot))
          .map(({ assetId }) => assetId),
      ];
      const ids =
        explicit ??
        [
          ...new Set([
            ...(state.assetSet?.id === set.id
              ? (shot.manualIds ?? shot.selectedIds)
              : []),
            ...automatic.filter(
              (assetId) =>
                state.assetSet?.id !== set.id ||
                !shot.excludedIds?.includes(assetId)
            ),
          ]),
        ].slice(0, 30);
      return [shot.sceneId, ids] as const;
    })
  );
  const needed = new Set([...selected.values()].flat());
  const refs = new Map<
    string,
    NonNullable<Awaited<ReturnType<typeof prepareReference>>>
  >();
  for (const member of set.members
    .filter((item) => needed.has(item.assetId))
    .sort((left, right) => left.assetId.localeCompare(right.assetId))) {
    const ref = await prepareReference(tx, userId, projectId, set, member);
    if (ref) refs.set(member.assetId, ref);
  }
  const { sourceRevisionId } = await savedProjectSource(userId, projectId, tx);
  for (const shot of requested) {
    const ids = selected.get(shot.sceneId) ?? [];
    const storyBranchId = "main";
    const source = {
      scriptRevisionId: sourceRevisionId,
      occurrenceId: shot.sceneId,
      storyBranchId,
      storyTime: String(shot.startMs),
    };
    const pointer = await tx.libraryShotPointer.findUnique({
      where: { sceneId: shot.sceneId },
      select: { version: true, currentBindingId: true },
    });
    const binding = pointer?.currentBindingId
      ? await tx.libraryAssetBinding.findUnique({
          where: { id: pointer.currentBindingId },
          select: { items: true, scriptRevisionId: true, occurrenceId: true },
        })
      : null;
    // 已有高级绑定由其入口维护，避免覆盖人工设置的持有关系和起止状态。
    const previous = Array.isArray(binding?.items)
      ? (binding.items as unknown as AssetBindingItem[])
      : [];
    if (
      binding &&
      previous.length &&
      (binding.occurrenceId !== shot.sceneId ||
        (shot.automaticBindingId &&
          pointer?.currentBindingId !== shot.automaticBindingId))
    )
      throw new WritingHttpError(
        `分镜 ${shot.shotId} 已有高级素材绑定，请从该镜的素材面板调整`,
        409
      );
    const items: AssetBindingItem[] = [];
    const available = new Set<string>();
    for (const memberId of ids) {
      const member = set.members.find((entry) => entry.assetId === memberId);
      const recognized = member && storyboardAssetState(member, shot);
      const ref =
        recognized?.variant && member
          ? await prepareReference(
              tx,
              userId,
              projectId,
              set,
              member,
              recognized.variant
            )
          : refs.get(memberId);
      if (!ref) continue;
      available.add(memberId);
      const { variantName: _, title: _title, ...item } = ref;
      const stateRevision = await createAssetState(
        userId,
        item.instanceId,
        {
          ...source,
          data: recognized
            ? {
                visualState: recognized.start,
                ...(recognized.displayText
                  ? { displayText: recognized.displayText }
                  : {}),
              }
            : {},
          operationId: assetHash({
            ...source,
            instanceId: item.instanceId,
            ...(recognized
              ? { start: recognized.start, displayText: recognized.displayText }
              : {}),
          }),
        },
        tx
      );
      const endState =
        recognized && recognized.start !== recognized.end
          ? await createAssetState(
              userId,
              item.instanceId,
              {
                ...source,
                data: { visualState: recognized.end },
                parentStateId: stateRevision.id,
                operationId: assetHash({
                  ...source,
                  instanceId: item.instanceId,
                  end: recognized.end,
                  parent: stateRevision.id,
                }),
              },
              tx
            )
          : stateRevision;
      items.push({
        ...item,
        startStateRevisionId: stateRevision.id,
        endStateRevisionId: endState.id,
      });
    }
    if (
      (items.length || previous.length) &&
      (binding?.scriptRevisionId !== sourceRevisionId ||
        assetHash(previous) !== assetHash(items))
    )
      await bindSceneAssets(
        userId,
        shot.sceneId,
        { ...source, items, expectedVersion: pointer?.version ?? 0 },
        tx
      );
    if (explicit) {
      const allAutomatic = new Set(
        storyboardShotMatches(set, shot).map((member) => member.assetId)
      );
      shot.manualIds = ids.filter(
        (id) =>
          (shot.manualIds ?? []).includes(id) ||
          !allAutomatic.has(id) ||
          !shot.selectedIds.includes(id)
      );
      shot.excludedIds = [
        ...new Set([
          ...(shot.excludedIds ?? []),
          ...shot.selectedIds.filter((memberId) => !ids.includes(memberId)),
        ]),
      ].filter((memberId) => !ids.includes(memberId));
    } else if (state.assetSet?.id !== set.id) {
      shot.excludedIds = [];
      shot.manualIds = [];
    } else {
      shot.manualIds ??= shot.selectedIds.filter(
        (id) =>
          !storyboardShotMatches(set, shot).some(
            (member) => member.assetId === id
          )
      );
    }
    shot.matchedAtSetId = set.id;
    shot.selectedIds = ids;
    shot.unavailableIds = ids.filter((memberId) => !available.has(memberId));
    const currentPointer = await tx.libraryShotPointer.findUnique({
      where: { sceneId: shot.sceneId },
      select: { currentBindingId: true },
    });
    shot.automaticBindingId = currentPointer?.currentBindingId ?? undefined;
    shot.matchIssues = storyboardMatchIssues(set, shot, ids);
  }
  state.assetSet = { id: set.id, name: set.name };
}

function storyboardImportRows(
  board: TimedDocument["boards"][number],
  source?: { scope: string; version: number }
) {
  const boardKey = assetHash({
    episodeId: board.episodeId,
    board: {
      ...board,
      assetSet: undefined,
      scenes: board.scenes.map((scene) => ({
        ...scene,
        assetIds: undefined,
      })),
    },
  });
  return board.scenes.flatMap((scene) =>
    scene.segments.flatMap((segment) =>
      segment.shots.map((shot) => ({
        key: assetHash({
          source: source?.scope ?? boardKey,
          episodeId: source ? board.episodeId : undefined,
          scene: scene.id,
          segment: segment.id,
          shot: shot.id,
        }),
        boardKey,
        board,
        scene,
        segment,
        shot,
      }))
    )
  );
}

export async function appendStoryboardScenes(
  tx: AssetTransaction,
  projectId: string,
  boards: TimedDocument["boards"],
  scenes: { order: number }[] = [],
  known = new Set<string>(),
  source?: { scope: string; version: number }
): Promise<ProjectStoryboardShot[]> {
  const additions = boards
    .flatMap((board) => storyboardImportRows(board, source))
    .filter(({ key }) => !known.has(key));
  if (scenes.length + additions.length > 500)
    throw new WritingHttpError(
      "此项目最多可编辑 500 镜，请分集或分批导入",
      409
    );
  const startOrder = scenes.reduce(
    (max, scene) => Math.max(max, scene.order),
    0
  );
  const created = additions.length
    ? await tx.scene.createManyAndReturn({
        data: additions.map(({ scene, shot }, index) => ({
          projectId,
          order: startOrder + index + 1,
          shotType: shot.shotSize,
          description: timedShotDirectionVisual(shot),
          dialogue: shot.dialogue || null,
          actionBeat: shot.direction?.performance ?? shot.action,
          lighting: shot.lighting,
          cameraMovement: shot.camera,
          locationKey: scene.location,
          duration: timedProductionSeconds(shot),
        })),
        select: { id: true, order: true },
      })
    : [];
  const ids = new Map(created.map((scene) => [scene.order, scene.id]));
  return additions.map(
    ({ key, boardKey, board, scene, segment, shot }, index) => ({
      sceneId: ids.get(startOrder + index + 1)!,
      key,
      episodeTitle: board.title,
      ...(source
        ? {
            source: {
              scope: source.scope,
              version: source.version,
              episodeId: board.episodeId,
            },
          }
        : {}),
      shotId: shot.id,
      ...(!source ? { sourceDocumentKey: boardKey } : {}),
      sourceEpisodeId: board.episodeId,
      sourceSceneId: scene.id,
      sceneDirection: {
        anchor: scene.anchor,
        axis: scene.axis,
        opening:
          shot === scene.segments[0]?.shots[0] ? scene.opening : undefined,
      },
      location: scene.location,
      startMs: shot.startMs,
      endMs: shot.endMs,
      segmentId: segment.id,
      sourceLine: shot.sourceLine,
      sound: shot.sound,
      continuity: shot.continuity,
      sourceContent: productionShotHash(scene.location, shot),
      characters:
        shot.direction?.characters.map(({ name }) => name) ?? scene.characters,
      props: shot.direction?.props ?? scene.props,
      direction: shot.direction,
      evidenceLayers: shot.evidenceLayers,
      generation: shot.generation,
      castReferences: shot.castReferences,
      stateBefore: shot.stateBefore,
      stateAfter: shot.stateAfter,
      propAssets: scene.propAssets?.filter(({ name }) =>
        shot.direction?.props.includes(name)
      ),
      speaker: shot.speaker,
      action: [
        timedShotDirectionVisual(shot),
        shot.direction?.performance ?? shot.action,
      ]
        .filter(Boolean)
        .join("\n"),
      selectedIds: [],
      unavailableIds: [],
    })
  );
}

export async function saveProjectStoryboard(
  userId: string,
  projectId: string,
  input: StoryboardRequest
): Promise<ProjectStoryboardContext> {
  const document =
    input.action === "import"
      ? input.source.kind === "internal"
        ? (
            await readTimedStoryboardSource(
              userId,
              input.source.scope,
              input.source.version
            )
          ).document
        : input.source.document
      : null;
  const boards =
    input.action === "import" && document
      ? productionBoards(document, input.episodeIds)
      : [];
  const set =
    input.action === "match" || input.action === "references"
      ? await readAssetSet(userId, input.assetSetId)
      : null;
  return assetTransaction(async (tx) => {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${`project-scenes:${projectId}`}, 0))`;
    const project = await tx.project.findFirst({
      where: { id: projectId, userId },
      select: {
        generationParams: true,
        aspectRatio: true,
        scenes: {
          select: {
            id: true,
            order: true,
            description: true,
            actionBeat: true,
            updatedAt: true,
            dialogue: true,
            locationKey: true,
            sceneCharacters: {
              select: { character: { select: { name: true } } },
            },
          },
        },
      },
    });
    if (!project) throw new WritingHttpError("项目不存在", 404);
    const state = projectStoryboardState(project.generationParams);
    const scenes = new Map(project.scenes.map((scene) => [scene.id, scene]));
    state.shots = state.shots.filter((shot) => scenes.has(shot.sceneId));
    for (const shot of state.shots) {
      const saved = scenes.get(shot.sceneId);
      if (saved)
        shot.action = [saved.description, saved.actionBeat]
          .filter(Boolean)
          .join("\n");
    }
    let imported = 0;
    if (input.action === "import") {
      const internal = input.source.kind === "internal" ? input.source : null;
      const selectedEpisodes = new Set(boards.map((board) => board.episodeId));
      const prior = state.shots.filter(
        ({ source }) =>
          source &&
          source.scope === internal?.scope &&
          selectedEpisodes.has(source.episodeId)
      );
      let importPreview: StoryboardImportPreview | undefined;
      if (
        input.preview ||
        input.token ||
        prior.some(({ source }) => source!.version < (internal?.version ?? 0))
      ) {
        const next = boards.flatMap((board) =>
          board.scenes.flatMap((scene) =>
            scene.segments.flatMap((segment) =>
              segment.shots.map((shot) => ({
                id: `${board.episodeId}/${shot.id}`,
                sourceContent: productionShotHash(scene.location, shot),
              }))
            )
          )
        );
        const previous = new Map(
          prior.map((shot) => [
            `${shot.source!.episodeId}/${shot.shotId}`,
            shot,
          ])
        );
        const incoming = new Map(next.map((shot) => [shot.id, shot]));
        const updated = next.filter(
          (shot) =>
            previous.has(shot.id) &&
            previous.get(shot.id)?.sourceContent !== shot.sourceContent
        );
        const deleted = [...previous.keys()].filter((id) => !incoming.has(id));
        const reordered =
          prior
            .filter((shot) =>
              incoming.has(`${shot.source!.episodeId}/${shot.shotId}`)
            )
            .map((shot) => `${shot.source!.episodeId}/${shot.shotId}`)
            .join("\n") !==
          next
            .filter((shot) => previous.has(shot.id))
            .map((shot) => shot.id)
            .join("\n");
        const known = new Set(state.shots.map(({ key }) => key));
        const added = internal
          ? next.filter((shot) => !previous.has(shot.id)).length
          : boards.reduce(
              (sum, board) =>
                sum +
                storyboardImportRows(board, undefined).filter(
                  ({ key }) => !known.has(key)
                ).length,
              0
            );
        const protectedCount = prior.some(
          ({ source }) => source!.version !== internal?.version
        )
          ? updated.length + deleted.length + (reordered || added ? 1 : 0)
          : 0;
        const token = assetHash({
          projectId,
          source: input.source,
          episodeIds: input.episodeIds,
          scenes: project.scenes.map(({ id, order, updatedAt }) => ({
            id,
            order,
            updatedAt: updatedAt.toISOString(),
          })),
          aspect: project.aspectRatio,
          prior,
        });
        importPreview = {
          token,
          added,
          changed: updated.length,
          removed: deleted.length,
          reordered,
          retained: next.length - added - updated.length,
          protectedCount,
          aspect: project.aspectRatio,
          sourceAspects: [
            ...new Set(boards.map(({ options }) => options.aspect)),
          ],
        };
        if (input.preview)
          return { ...(await context(userId, state)), importPreview };
        if (input.token && input.token !== token)
          throw new WritingHttpError(
            "制作项目或分镜已变化，请重新预览差异。",
            409
          );
        if (protectedCount)
          throw new WritingHttpError(
            "新版分镜会影响已制作镜头。请从新版创建独立制作草稿，现有项目保留。",
            409
          );
      }
      const additions = await appendStoryboardScenes(
        tx,
        projectId,
        boards,
        project.scenes,
        new Set([
          ...state.shots.map(({ key }) => key),
          ...boards.flatMap((board) =>
            storyboardImportRows(board, internal ?? undefined)
              .filter(({ shot }) =>
                prior.some(
                  (old) =>
                    old.source?.episodeId === board.episodeId &&
                    old.shotId === shot.id
                )
              )
              .map(({ key }) => key)
          ),
        ]),
        internal ?? undefined
      );
      state.shots.push(...additions);
      imported = additions.length;
    } else if (input.action === "video-input") {
      const shot = state.shots.find((entry) => entry.sceneId === input.sceneId);
      if (!shot) throw new WritingHttpError("请先匹配本镜素材", 409);
      const ordered = [...project.scenes].sort((a, b) => a.order - b.order);
      const index = ordered.findIndex(({ id }) => id === input.sceneId);
      const previous = state.shots.find(
        (entry) => entry.sceneId === ordered[index - 1]?.id
      );
      if (
        input.mode === "previous-tail" &&
        !canContinueStoryboardShot(previous, shot)
      )
        throw new WritingHttpError(
          "接上一镜尾帧仅适用于同一场景的相邻分镜",
          409
        );
      shot.videoInput = input.mode;
    } else if (set) {
      if (input.action === "match") {
        const existingIds = new Set(state.shots.map((shot) => shot.sceneId));
        for (const scene of project.scenes) {
          if (
            existingIds.has(scene.id) ||
            (input.sceneId && scene.id !== input.sceneId)
          )
            continue;
          state.shots.push({
            sceneId: scene.id,
            key: scene.id,
            episodeTitle: "项目分镜",
            shotId: String(scene.order),
            location: scene.locationKey ?? "",
            startMs: 0,
            characters: scene.sceneCharacters.map(
              ({ character }) => character.name
            ),
            props: [],
            action: [scene.description, scene.actionBeat, scene.dialogue]
              .filter(Boolean)
              .join("\n"),
            selectedIds: [],
            unavailableIds: [],
          });
        }
      }
      await synchronizeReferences(tx, userId, projectId, state, set, input);
    }
    await tx.project.update({
      where: { id: projectId },
      data: {
        generationParams: assetJson({
          ...projectParams(project.generationParams),
          ...(set &&
          state.shots.length &&
          state.shots.length === project.scenes.length &&
          !projectParams(project.generationParams).renderStrategy
            ? { renderStrategy: "full" }
            : {}),
          videoStoryboard: state,
        }),
      },
    });
    return { ...(await context(userId, state, set ?? undefined)), imported };
  });
}

export async function resolveStoryboardVoice(
  userId: string,
  projectId: string,
  sceneId: string
) {
  const project = await prisma.project.findFirst({
    where: { id: projectId, userId, scenes: { some: { id: sceneId } } },
    select: { generationParams: true },
  });
  if (!project) return null;
  const state = projectStoryboardState(project.generationParams);
  const shot = state.shots.find((item) => item.sceneId === sceneId);
  if (!state.assetSet || !shot?.speaker) return null;
  const set = await readAssetSet(userId, state.assetSet.id);
  const normalize = (value: string) =>
    value.normalize("NFKC").trim().toLowerCase();
  const possible = set.members.filter(
    (member) =>
      member.kind === "character" &&
      shot.selectedIds.includes(member.assetId) &&
      normalize(member.name) === normalize(shot.speaker!)
  );
  return possible.length === 1 ? assetSetVoice(possible[0]) : null;
}
