import { prisma } from "@/lib/prisma";
import type { ScriptEditor } from "@/lib/screenplay/scene-edit";
import type { WritingSettings } from "@/lib/screenplay/types";
import { resolveScene, reselect } from "../screenplay/scene-range";
import { snapshotWritingWorkspace } from "../screenplay/store";
import { WritingHttpError } from "../screenplay/errors";
import { creationAgentEnabled } from "@/lib/creation-agent-toggle";

// 浏览时只查询。同一手动作业的第一条消息串行绑定，不更换原工作区的 operationId。
export async function scriptThread(
  userId: string,
  workspaceId: string,
  editor?: ScriptEditor,
  create = !!editor
) {
  if (!creationAgentEnabled()) throw Error("创作 Agent 已关闭");
  return prisma.$transaction(async (tx) => {
    if (create)
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${"script-thread:" + workspaceId},0))`;
    const w = await tx.writingWorkspace.findFirst({
      where: { id: workspaceId, userId, deletedAt: null },
    });
    if (!w) throw Error("找不到当前剧本。");
    if (editor?.selection)
      resolveScene(await snapshotWritingWorkspace(tx, userId, w.id), {
        selection: editor.selection,
      });
    const project = await tx.generationTask.findFirst({
      where: {
        type: "SCRIPT_PARSE",
        AND: [
          { input: { path: ["kind"], equals: "creation_agent" } },
          { input: { path: ["userId"], equals: userId } },
          {
            OR: [
              ...(w.operationId.startsWith("creation:")
                ? [{ id: w.operationId.slice(9) }]
                : []),
              { input: { path: ["linkedWorkspace"], equals: w.id } },
              { output: { path: ["writingWorkspaceId"], equals: w.id } },
              { output: { path: ["result", "screenplayId"], equals: w.id } },
            ],
          },
        ],
      },
      orderBy: { createdAt: "asc" },
    });
    if (project) {
      const canonical =
        (project.input as { conversationThread?: string }).conversationThread ??
        project.id;
      const recent = await tx.generationTask.findFirst({
        where: {
          type: "SCRIPT_PARSE",
          AND: [
            { input: { path: ["kind"], equals: "creation_conversation_turn" } },
            { input: { path: ["userId"], equals: userId } },
            {
              OR: [
                { input: { path: ["thread"], equals: canonical } },
                { input: { path: ["thread"], equals: project.id } },
              ],
            },
          ],
        },
        orderBy: { createdAt: "desc" },
      });
      const input = recent?.input as
        | { thread?: string; sessionId?: string }
        | undefined;
      return {
        thread: input?.thread ?? canonical,
        sessionId: input?.sessionId,
      };
    }
    if (!create) return;
    const s = w.settings as unknown as WritingSettings;
    const spec = s.specification;
    const brief = {
      title: w.title.slice(0, 200),
      requirements:
        s.requirements.trim().length >= 10
          ? s.requirements.slice(0, 30000)
          : "请参照当前工作区保存的剧本及需求。" + s.requirements,
      style: s.style?.slice(0, 100) || "沿用原稿",
      // Agent 创作只做竖屏和横屏，方形按竖屏接。
      aspectRatio: s.aspectRatio === "16:9" ? "16:9" : "9:16",
      audience: "沿用原稿",
      episodeCount: spec.medium === "short_drama" ? spec.episodeCount : 1,
      seconds: spec.medium === "short_drama" ? spec.targetEpisodeSeconds : 60,
    };
    const task = await tx.generationTask.create({
      data: {
        type: "SCRIPT_PARSE",
        status: "COMPLETED",
        startedAt: new Date(),
        completedAt: new Date(),
        input: {
          kind: "creation_agent",
          userId,
          linkedWorkspace: w.id,
          brief,
          workflow: "screenplay",
          configId: s.configId,
          modelId: s.modelId,
        },
        output: {
          status: "ready",
          workflow: "screenplay",
          brief,
          writingWorkspaceId: w.id,
          result: {
            screenplayId: w.id,
            storyboardId: "screenplay:" + w.id,
            episodes: [],
            assetIds: [],
          },
        },
      },
    });
    return { thread: task.id, sessionId: undefined };
  });
}

/** 从剧本页去 Agent 创作。没有会话时建立关联，重复点击回到同一个会话。 */
export async function openInAgent(userId: string, workspaceId: string) {
  if (!creationAgentEnabled())
    throw new WritingHttpError("Agent 创作暂时关闭，请稍后再试");
  const bound = await scriptThread(userId, workspaceId, undefined, true);
  return { href: "/creation-agent?project=" + bound!.thread };
}

export function editorRange(
  draft: Parameters<typeof resolveScene>[0],
  editor: ScriptEditor | undefined,
  goal: Pick<import("./turn-goal").TurnGoal, "episode" | "scene" | "range">
) {
  const wholeEpisode = goal.range === "episode";
  const fixed = wholeEpisode ? undefined : editor?.selection;
  if (goal.range === "lines" && !fixed) return;
  if (editor && editor.workspaceId !== draft.id) throw Error(reselect);
  if (
    fixed &&
    ((goal.scene && goal.scene !== fixed.scene) ||
      (goal.episode && goal.episode !== fixed.episode))
  )
    return;
  const selection = resolveScene(draft, {
    selection: fixed,
    scene: wholeEpisode ? undefined : goal.scene,
    wholeEpisode,
    episode: goal.episode ?? editor?.episode,
  });
  if (
    fixed &&
    (editor?.episode !== fixed.episode ||
      editor.revisionId !== fixed.revisionId)
  )
    throw Error(reselect);
  if (selection && editor?.episode === selection.episode) {
    if (editor.revisionId !== selection.revisionId) throw Error(reselect);
    if (wholeEpisode && editor.dirty)
      throw Error("本集有未保存的修改，请先保存正文。");
    if (editor.dirtyEpisode || editor.dirtyScenes.includes(selection.scene))
      throw Error("这一场有未保存的修改，请先保存正文，再重新选择。");
  }
  return selection;
}
