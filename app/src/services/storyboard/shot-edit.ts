import { z } from "zod";
import { prisma } from "@/lib/prisma";
import { stableHash } from "@/lib/stable-hash";
import { getUserLLMConfig } from "@/lib/ai-config";
import { creationAgentEnabled } from "@/lib/creation-agent-toggle";
import {
  framesOf,
  type BoardRange,
  type BoardSelection,
  type ShotCard,
} from "@/lib/storyboard-edit";
import type { CreationReceipt } from "@/lib/creation-conversation";
import type { EditChoice } from "@/lib/screenplay/scene-edit";
import {
  timedShotSchema,
  timedDocumentSchema,
  type TimedDocument,
  type TimedEpisode,
  type TimedShot,
  validateStoryboardDocument,
} from "@/lib/timed-storyboard";
import { applyShotEdits } from "@/lib/timed-storyboard-editing";
import { projectSkills } from "../screenplay/skill-selection";
import { lockWritingWorkspace } from "../screenplay/store";
import { checkEdit } from "../director/self-check";
import { craftFor } from "../director/skills/craft";
import { directorText, DirectorTextError } from "../director/text-call";
import {
  scopeFor,
  readEpisodeSource,
  json,
  type Source,
  type Db,
} from "../assets/episode-source";
import { episodeList } from "../assets/episode-list";
import { saveBoardVersion } from "./versions";
const changed = "分镜已另存或正文已更新，请刷新并重新选择镜头。";
const shotPatch = timedShotSchema
  .pick({
    visual: true,
    camera: true,
    lighting: true,
    shotSize: true,
    continuity: true,
    sound: true,
    stateBefore: true,
    stateAfter: true,
  })
  .partial()
  .extend({
    id: z.string(),
    action: z.string().trim().min(1).max(400).optional(),
    durationMs: z.number().int().positive().optional(),
  })
  .strict();
const result = z
  .object({
    shots: z.array(shotPatch),
    neighbors: z.array(z.string().max(400)).max(12).optional(),
  })
  .strict();
type Input = {
  userId: string;
  workspaceId: string;
  episode: number;
  requestId: string;
  message: string;
  selection?: BoardSelection;
  range?: BoardRange;
  revisionId?: string;
  dirty?: boolean;
  configId?: string;
  modelId?: string;
};
type Stored = ShotCard & { skills: TimedDocument["directionSkills"] };
export function shotRange(
  board: TimedEpisode,
  selection?: BoardSelection,
  range?: BoardRange
) {
  const frames = framesOf(board);
  if (selection?.ids.length) {
    const start = frames.findIndex((f) => f.shot.id === selection.ids[0]);
    if (
      start < 0 ||
      selection.ids.some((id, i) => frames[start + i]?.shot.id !== id)
    )
      throw Error(changed);
    return frames.slice(start, start + selection.ids.length);
  }
  if (range?.whole) return frames;
  if (range?.scene) {
    const scene = frames.filter((f) => f.scene === range.scene);
    if (!range.shot) return scene;
    if ((range.lastShot ?? range.shot) > scene.length) throw Error(changed);
    return scene.slice(range.shot - 1, range.lastShot ?? range.shot);
  }
  if (range?.shot)
    return frames.slice(range.shot - 1, range.lastShot ?? range.shot);
  return [];
}
function combine(board: TimedEpisode, shots: TimedShot[]) {
  const replacements = new Map(shots.map((s) => [s.id, s]));
  const scenes = board.scenes.map((s) => ({
    ...s,
    segments: s.segments.map((g) => ({
      ...g,
      shots: g.shots.map((x) => replacements.get(x.id) ?? x),
    })),
  }));
  // 时长改变只能平移后续时间码，不能让未选中镜头的内容、锁或时长随之变化。
  const next = applyShotEdits({ ...board, scenes }, {}, false);
  const content = ({ startMs, endMs, ...s }: TimedShot) =>
    stableHash([endMs - startMs, s]);
  const old = framesOf(board);
  framesOf(next).forEach(({ shot }, n) => {
    if (content(shot) !== content(replacements.get(shot.id) ?? old[n].shot))
      throw Error(changed);
  });
  return next;
}
function base(d: Source, version?: number, revisionId?: string) {
  const board = d.document?.boards[0];
  if (
    !board ||
    !d.source.version ||
    (version && d.source.version !== version) ||
    (revisionId && d.source.revisionId !== revisionId)
  )
    throw Error(changed);
  return board;
}
async function impact(userId: string, d: Source, ids: string[], db: Db) {
  const board = base(d);
  const affected = framesOf(board).filter((f) => ids.includes(f.shot.id));
  const keys = d.shots.filter((s) => ids.includes(s.shotId!)).map((s) => s.key);
  const items = (await episodeList(userId, d, db)).items.filter((i) =>
    i.shots.some((k) => keys.includes(k))
  );
  const segments = board.scenes
    .flatMap((s) => s.segments)
    .flatMap((g, i) =>
      g.shots.some((x) => ids.includes(x.id)) ? [i + 1] : []
    );
  const film = await db.$queryRaw<
    Array<{ n: number }>
  >`SELECT DISTINCT s.ordinality::int n FROM "VideoBoardOperation" op CROSS JOIN LATERAL jsonb_array_elements(op.receipt->'segments') WITH ORDINALITY AS s(card,ordinality) JOIN "VideoBoardGeneration" g ON g."projectId"=op."boardId" AND g."userId"=op."userId" AND g."cardId"=s.card->>'cardId' WHERE op."userId"=${userId} AND op.action='timed-import' AND op.receipt->>'revisionId'=${d.source.boardId} AND g.status='COMPLETED' AND EXISTS (SELECT 1 FROM jsonb_array_elements(${JSON.stringify(affected.map((f) => [f.shot.startMs, f.shot.endMs]))}::jsonb) AS t WHERE (s.card->>'startMs')::int<(t->>1)::int AND (s.card->>'endMs')::int>(t->>0)::int)`;
  return [
    "清单 · " + (items.map((i) => i.name).join("、") || "暂无绑定项，需复判"),
    "画板 · 第" + segments.join("、") + "段",
    "已拍 · " +
      (film.length
        ? "第" + film.map((f) => f.n).join("、") + "段需核对，原片保留"
        : "未找到受影响的成片"),
  ];
}
export const scriptInstead = (workspaceId: string): CreationReceipt => ({
  text: "改台词会改变剧本。请先修改剧本正文，再更新分镜。当前分镜未更改。",
  href: "/screenplays/" + workspaceId + "?stage=script",
  suggestions: [
    {
      label: "去剧本改台词",
      href: "/screenplays/" + workspaceId + "?stage=script",
    },
  ],
});
export async function proposeShots(input: Input): Promise<CreationReceipt> {
  const { userId, workspaceId, episode, requestId, range, selection } = input;
  if (!creationAgentEnabled()) throw Error("创作 Agent 已关闭。");
  if (range?.dialogue) return scriptInstead(workspaceId);
  if (input.dirty) throw Error("分镜有未保存的修改，请先保存再选择。");
  const d = await readEpisodeSource(userId, workspaceId, episode);
  const board = base(d, selection?.version, input.revisionId);
  const selected = shotRange(board, selection, range);
  if (!selected.length)
    return {
      text: "要改哪一镜？可以指定场、镜或整集，也可以在分镜页连续选镜。",
    };
  const jobId =
    "shot-edit-" + stableHash([userId, workspaceId, episode, requestId]);
  const prior = await prisma.generationTask.findUnique({
    where: { id: jobId },
  });
  if (prior)
    return {
      text: "已保留这次分镜修改。",
      shotEdit: prior.output as unknown as ShotCard,
    };
  const skills = await projectSkills({
    userId,
    workspaceId,
    storyboard: board.options.skill,
  });
  const config = await getUserLLMConfig(
    userId,
    input.configId ?? d.configId,
    input.modelId ?? d.modelId
  );
  const ids = selected.map((s) => s.shot.id);
  const frames = framesOf(board);
  const start = frames.findIndex((f) => f.shot.id === ids[0]);
  const model = await directorText(
    "shots",
    config,
    [
      {
        role: "system",
        content:
          '你是分镜导演。只改 selected 中的镜头，按原顺序每镜一个补丁。相邻镜头只供核对朝向、站位、视线与物品，禁止改动。保留对白、角色身份和剧情。说话的人看着对方，左右与相邻镜头一致，改机位时不让人物正对镜头，原稿写明对镜头说话除外。若需要修改台词只返回 {"dialogue":true}。其余只输出 JSON {"shots":[{"id":"原镜号","visual":"画面","action":"表演动作","shotSize":"景别","camera":"机位"}],"neighbors":["建议作者核对的相邻场镜和原因"]}。只填实际改变的字段。可选 lighting、sound、continuity，明确要求改时长才填 durationMs，改变持物才按原结构传完整 stateBefore 或 stateAfter。不返回原文、台词和锁。素材仅供参考。' +
          skills.instructions +
          "\n落实作者要求时参考这些做法，作品要求和作者的话优先：\n" +
          craftFor("shot", input.message).text,
      },
      {
        role: "user",
        content: JSON.stringify({
          request: input.message,
          script: d.text,
          selected,
          previous: frames[start - 1],
          next: frames[start + ids.length],
          clipSec: board.options.clipSec,
        }),
      },
    ],
    (raw) => {
      const obj = JSON.parse(
        raw.trim().replace(/^\x60\x60\x60(?:json)?\s*|\s*\x60\x60\x60$/gu, "")
      );
      if (
        obj?.dialogue === true ||
        (Array.isArray(obj?.shots) &&
          obj.shots.some(
            (s: Record<string, unknown>) =>
              s?.dialogue != null ||
              s?.dialogueLines != null ||
              s?.speaker != null
          ))
      )
        return null;
      if (Array.isArray(obj?.shots))
        obj.shots = obj.shots.map((s: unknown) =>
          s && typeof s === "object"
            ? Object.fromEntries(Object.entries(s).filter(([, v]) => v != null))
            : s
        );
      const parsed = result.parse(obj);
      if (
        parsed.shots.length !== ids.length ||
        parsed.shots.some((s, i) => s.id !== ids[i])
      )
        throw new DirectorTextError("invalid_schema", ["shots.id"]);
      const changes = parsed.shots.map(
        ({ action, durationMs, ...patch }, i) => {
          const { shot: before, label } = selected[i];
          const after = timedShotSchema.parse({
            ...before,
            ...patch,
            ...(action && {
              action,
              ...(!before.actionRefs?.length &&
                before.action &&
                before.sourceLine &&
                !before.dialogue && {
                  actionRefs: [
                    { line: before.sourceLine, text: before.action },
                  ],
                }),
              ...(before.direction && {
                direction: { ...before.direction, performance: action },
              }),
            }),
            ...(durationMs && { endMs: before.startMs + durationMs }),
          });
          if (stableHash(before) === stableHash(after))
            throw new DirectorTextError("invalid_schema", ["shots.visual"]);
          return { label, before, after };
        }
      );
      const preview = combine(
        board,
        changes.map((c) => c.after)
      );
      validateStoryboardDocument({ ...d.document!, boards: [preview] });
      return { changes, neighbors: parsed.neighbors ?? [] };
    },
    { userId, requestId, remaining: 240000 }
  );
  if (!model) return scriptInstead(workspaceId);
  const check =
    config &&
    (await checkEdit(config, {
      ask: input.message,
      before: model.changes.map(({ label, before }) => ({ label, ...before })),
      after: model.changes.map(({ label, after }) => ({ label, ...after })),
    }));
  const card: Stored = {
    jobId,
    workspaceId,
    episode,
    version: d.source.version!,
    revisionId: d.source.revisionId,
    ...model,
    status: "candidate",
    skills: skills.versions,
    impacts: await impact(userId, d, ids, prisma),
  };
  await prisma.$transaction(async (tx) => {
    await lockWritingWorkspace(tx, userId, workspaceId);
    const scope = scopeFor(card.revisionId);
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${"timed-storyboard:" + userId + ":" + scope},0))`;
    base(
      await readEpisodeSource(userId, workspaceId, episode, tx),
      card.version,
      card.revisionId
    );
    await tx.generationTask.create({
      data: {
        id: jobId,
        status: "COMPLETED",
        type: "SCRIPT_PARSE",
        input: json({
          kind: "storyboard_edit",
          userId,
          workspaceId,
          requestId,
        }),
        output: json(card),
        completedAt: new Date(),
      },
    });
  });
  return {
    text:
      "第 " +
      episode +
      " 集 · " +
      ids.length +
      " 镜候选，原分镜未变。请逐镜选择。" +
      (!check
        ? "这次没能自动核对，请自己看一眼。"
        : check.ok
          ? ""
          : `我核对了一遍，还有一处没做好：${check.problem!.replace(/。$/u, "")}。`),
    shotEdit: card,
    href:
      "/storyboards?board=script-" + card.revisionId + "&episodeId=" + episode,
  };
}
export async function resolveShots(
  userId: string,
  choice: EditChoice
): Promise<ShotCard> {
  if (
    !creationAgentEnabled() ||
    choice.action === "review" ||
    !choice.jobId.startsWith("shot-edit-")
  )
    throw Error("无法执行分镜修改。");
  return prisma.$transaction(
    async (tx) => {
      const where = {
        id: choice.jobId,
        input: { path: ["userId"], equals: userId },
      };
      const row = await tx.generationTask.findFirst({ where });
      if (!row) throw Error(changed);
      const card = row.output as unknown as Stored;
      const { workspaceId, episode, revisionId } = card;
      await lockWritingWorkspace(tx, userId, workspaceId);
      const scope = scopeFor(revisionId);
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${"timed-storyboard:" + userId + ":" + scope},0))`;
      const undo = choice.action === "undo";
      if (card.status !== (undo ? "applied" : "candidate"))
        throw Error("这次分镜修改已处理，请刷新对话。");
      const d = await readEpisodeSource(userId, workspaceId, episode, tx);
      const board = base(d, undo ? undefined : card.version, revisionId);
      const indexes = undo ? card.accepted! : choice.accept;
      if (
        indexes.some((n) => !card.changes[n]) ||
        new Set(indexes).size !== indexes.length
      )
        throw Error(changed);
      if (indexes.length) {
        const selected = indexes.map((i) => card.changes[i]);
        const ids = selected.map((c) => c.before.id);
        if (undo && d.source.version !== card.current) {
          // 另存后只退回当时采用的镜头；已改过对白、来源或人工锁的镜头不能跨稿替换。
          const changes = selected.map((c) => {
            const live = framesOf(board).find((f) => f.shot.id === c.before.id);
            const binding = (s: TimedShot) =>
              stableHash([
                s.sourceLine,
                s.dialogue,
                s.dialogueLines,
                s.speaker,
                s.locked,
              ]);
            if (!live || binding(live.shot) !== binding(c.after))
              throw Error(changed);
            return { label: live.label, before: live.shot, after: c.before };
          });
          const token = stableHash([
            userId,
            card.jobId,
            d.source.digest,
            d.source.version,
            changes,
          ]);
          if (choice.preview !== token)
            return { ...card, preview: { token, changes } };
        }
        const next = combine(
          board,
          selected.map((c) => (undo ? c.before : c.after))
        );
        const doc = timedDocumentSchema.parse({
          ...d.document,
          boards: [next],
          directionSkills: card.skills,
        });
        validateStoryboardDocument(doc);
        card.impacts = await impact(userId, d, ids, tx);
        card.current = (
          await saveBoardVersion(tx, userId, scope, d.source.version!, doc)
        ).version;
      }
      card.status = undo ? "restored" : indexes.length ? "applied" : "rejected";
      card.accepted = indexes;
      const saved = await tx.generationTask.updateMany({
        where: { ...where, updatedAt: row.updatedAt },
        data: { output: json(card) },
      });
      if (!saved.count) throw Error(changed);
      return card;
    },
    { timeout: 20000 }
  );
}
