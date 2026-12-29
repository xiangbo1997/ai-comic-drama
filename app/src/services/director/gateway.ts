import { randomUUID } from "node:crypto";
import type { z } from "zod";
import { prisma } from "@/lib/prisma";
import { checkTextSafety } from "@/lib/content-safety";
import type { directorRequest } from "@/lib/director-production";
import { readCreationRun } from "../creation-agent";
import { editWritingArtifact, lockWritingWorkspace } from "../screenplay/store";
import {
  available,
  beginRun,
  event,
  savePlan,
  saveBible,
  saveIntents,
} from "./plan";
import { productionSnapshot } from "./state";
import { remember } from "./memory";
export class DirectorConflict extends Error {}
const conflict = (
  message = "作品或导演记录已有更新。请刷新后核对本版，输入已保留。"
): never => {
  throw new DirectorConflict(message);
};
export async function callDirectorTool(
  userId: string,
  { runId, baseVersion, operation: op }: z.infer<typeof directorRequest>
) {
  const run = await readCreationRun(userId, runId);
  if (!run || !(await available()))
    return conflict("作品或导演记录暂不可用，请刷新或联系管理员检查升级。");
  if (!checkTextSafety(JSON.stringify(op)).safe)
    return conflict("请调整输入内容再保存。");
  return prisma.$transaction(
    async (db) => {
      await db.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${"director:" + userId},0))`;
      const id = await beginRun(db, userId, run);
      if (run.writingWorkspaceId)
        await lockWritingWorkspace(db, userId, run.writingWorkspaceId);
      const { state, w, cp, edges, source } = await productionSnapshot(
        userId,
        run,
        undefined,
        db
      );
      if (baseVersion !== state.stateVersion) return conflict();
      const episode =
        "episode" in op
          ? state.episodes.find((e) => e.episode === op.episode)
          : undefined;
      if (cp.job && op.name !== "stop")
        return conflict("导演正在整理资料。请等待完成或停止本次整理。");
      let summary = "";
      if (op.name === "mode") {
        cp.mode = op.mode;
        summary = "协作偏好已保存。预算、定稿和对外发布仍需你确认。";
      } else if (op.name === "save_experience") {
        const suggestion = state.experience;
        if (!suggestion || state.memories.length >= 100) return conflict();
        await db.$executeRaw`INSERT INTO "DirectorMemory"(id,"userId","directorRunId",scope,content,source,model) VALUES(${randomUUID()},${userId},${id},'experience',${suggestion.content},${suggestion.source},${suggestion.model})`;
        summary = "已记下这次审片经验。换模型后仅供参考。";
      } else if (op.name === "remember" || op.name === "forget") {
        if (!(await remember(db, userId, id, op, state.memories)))
          return conflict("未能保存。请核对记录版本或清理不再使用的记忆。");
        summary =
          op.name === "forget"
            ? "已删除这条记忆。"
            : "已保存，下次对话会参考这条记忆。";
      } else if (op.name === "draft_bible") {
        await saveBible(db, id, cp.sequence + 1, "author", op.content);
        summary = "已保存新版作品设定。";
      } else if (op.name === "stop") {
        if (!cp.job) return conflict();
        delete cp.job;
        summary =
          "已停止整理。已发出的调用可能计入模型用量，返回内容不会覆盖原稿。";
      } else {
        const a = w?.artifacts.find(
          (a) => a.kind === "script" && a.revisionId === episode?.revisionId
        );
        if (
          !w ||
          !episode ||
          !a ||
          a.stale ||
          w.activeJob ||
          state.inFlight.some((j) => j.unknown)
        )
          return conflict("请先核对当前正文和原任务，再继续操作。");
        if (op.name === "adopt_script") {
          if (!episode.ready || episode.confirmed) return conflict();
          await editWritingArtifact(
            userId,
            w.id,
            { artifactId: a.id, confirmed: true, expectedVersion: w.version },
            db
          );
          summary =
            "第 " +
            episode.episode +
            " 集已按当前审核版定稿，下一步可核对主角和画风。";
        } else if (op.name === "write_scene_intent") {
          if (Number(op.content.scene) > episode.scenes) return conflict();
          await saveIntents(db, id, episode.revisionId, cp.sequence + 1, [
            op.content,
          ]);
          summary = "本场意图已另存新版。";
        } else {
          if (!episode.scenes || episode.scenes > 40)
            return conflict("请先在剧本页核对场次，单次可整理 1 至 40 场。");
          if (
            op.name === "retention" &&
            op.points.some(
              (point, i) => i > 0 && point.second <= op.points[i - 1].second
            )
          )
            return conflict("请按播放时间顺序填写留存，时间不能重复。");
          const [counts] = await db.$queryRaw<
            { busy: boolean; calls: number }[]
          >`
       SELECT EXISTS(SELECT FROM "DirectorRun" WHERE "userId"=${userId} AND context->>'kind'='creation-v2' AND checkpoint ? 'job') busy,
       (SELECT count(*)::int FROM "DirectorEvent" e JOIN "DirectorRun" r ON r.id=e."directorRunId"
         WHERE r."userId"=${userId} AND e."actionTaken" IN ('direct','retention') AND e.timestamp>now()-interval '1 day') AS calls`;
          if (counts.busy || counts.calls >= 30)
            return conflict(
              counts.busy
                ? "已有导演整理任务，请等待原任务。"
                : "今日导演整理次数已达上限，请稍后再试。"
            );
          cp.job = {
            name: op.name,
            episode: episode.episode,
            revisionId: a.revisionId,
            source,
            token: randomUUID(),
            ...(op.name === "retention" && { points: op.points }),
          };
          summary =
            op.name === "direct"
              ? "场次意图已排队，可关闭页面。"
              : "留存复盘已排队，可关闭页面。";
        }
      }
      cp.notice = summary;
      await savePlan(db, id, state, edges);
      const status = cp.job ? "queued" : "done";
      const receiptId = await event(
        db,
        id,
        cp,
        op.name,
        summary,
        {
          status,
          baseVersion,
          episode: episode?.episode,
          revision: episode?.revisionId,
        },
        op.name === "adopt_script" ? "APPROVED" : "USER_RESPONSE"
      );
      return { status, summary, receiptId, jobId: cp.job?.token };
    },
    { isolationLevel: "RepeatableRead", timeout: 15000 }
  );
}
