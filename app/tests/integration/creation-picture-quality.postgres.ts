import { randomUUID } from "node:crypto";
import { readFile, rm } from "node:fs/promises";
import { afterAll, beforeAll, expect, it, vi } from "vitest";
import { prisma } from "@/lib/prisma";
import { seedVideoBoardQa } from "./video-board-qa-fixture";
import {
  runOneQualityReview,
  readQuality,
  updateQuality,
  queuePictureOnlyRechecks,
} from "@/services/video-quality";
vi.mock("@/lib/auth", () => ({ auth: vi.fn() }));

beforeAll(async () => {
  for (const file of [
    "migrations/20261209060000_video_board/migration.sql",
    "sql/video-board-generation.sql",
    "sql/video-quality.sql",
  ]) {
    const sql = await readFile(
      new URL("../../prisma/" + file, import.meta.url),
      "utf8"
    );
    for (const statement of sql
      .split(";")
      .map((s) => s.trim())
      .filter(Boolean))
      await prisma.$executeRawUnsafe(statement);
  }
});
afterAll(async () => prisma.$disconnect());

it("创作 Agent 的无声片段按原回执复查，不影响普通对白，保留旧报告且不自动采用", async () => {
  const { userId, projectId, results, directory } = await seedVideoBoardQa();
  try {
    const requests = results.map(() => randomUUID());
    const prompt =
      "角色说：请进。\n仅生成无声画面，不生成音乐、人声、音效和字幕。对白用于指导人物表演与口型。参考图只作身份和空间对照，不拼图、不分屏。";
    for (const [index, r] of results.entries()) {
      const requestId = requests[index];
      const operationId = "creation:" + requestId;
      await prisma.$executeRaw`UPDATE "VideoBoardGeneration" SET "operationId"=${operationId},snapshot=jsonb_set(snapshot,'{card,prompt}',to_jsonb(${prompt}::text))||'{"qualityPolicy":"v1"}'::jsonb WHERE id=${r.groupId}`;
      if (index === 1) continue;
      await prisma.generationTask.create({
        data: {
          type: "SCRIPT_PARSE",
          status: "COMPLETED",
          input: {
            kind: "creation_conversation_turn",
            userId,
            thread: randomUUID(),
            requestId,
          },
          output: {
            screenplayIntent: "confirm_quote",
            receipt: {
              episodeBoard: { projectId },
              intent: { command: "video", episode: 1 },
            },
          },
        },
      });
    }
    const inspect = async (n: number) => {
      await updateQuality(userId, projectId, {
        action: "inspect",
        operationId: randomUUID(),
        kind: "candidate",
        targetId: results[n].id,
      });
      expect(await runOneQualityReview(projectId)).toBe(true);
      return (await readQuality(userId, projectId)).reviews.find(
        (r) => r.targetId === results[n].id
      )!;
    };
    const a = await inspect(0);
    expect(a.report?.metrics.dialogueCheck).toBe("not_requested");
    expect(a.report?.findings.map((f) => f.code)).not.toContain(
      "MISSING_AUDIO"
    );
    const b = await inspect(1);
    expect(b.report?.findings.map((f) => f.code)).toContain("MISSING_AUDIO");
    // 即使已有报价回执，也不能将未执行的报价当作无声交付依据。
    await prisma.generationTask.create({
      data: {
        type: "SCRIPT_PARSE",
        status: "COMPLETED",
        input: {
          kind: "creation_conversation_turn",
          userId,
          requestId: requests[1],
        },
        output: {
          screenplayIntent: "confirm_quote",
          receipt: {
            episodeBoard: { projectId },
            intent: { command: "video", episode: 1 },
            pending: { command: "video", budget: 10 },
          },
        },
      },
    });
    const pending = await inspect(1);
    expect(pending.report?.findings.map((f) => f.code)).toContain(
      "MISSING_AUDIO"
    );
    const missed = results[2];
    const oldId = randomUUID();
    await prisma.$executeRaw`INSERT INTO "VideoQualityReview" (id,"userId","projectId",kind,"targetId","operationId","inputHash","contentHash",status,report)
 SELECT ${oldId},g."userId",g."projectId",'candidate',c.id,'auto:'||c.id,g.snapshot->>'inputHash',c."contentHash",'completed',${JSON.stringify(b.report)}::jsonb FROM "VideoBoardGeneration" g JOIN "VideoBoardCandidate" c ON g.id=c."groupId" WHERE c.id=${missed.id}`;
    await prisma.$executeRaw`UPDATE "VideoQualityReview" SET decision='{"approved":false}'::jsonb WHERE id=${oldId}`;
    expect(await queuePictureOnlyRechecks()).toBe(0);
    await prisma.$executeRaw`UPDATE "VideoQualityReview" SET decision=NULL WHERE id=${oldId}`;
    expect(await queuePictureOnlyRechecks()).toBe(1);
    expect(await queuePictureOnlyRechecks()).toBe(0);
    expect(await runOneQualityReview(projectId)).toBe(true);
    expect(await queuePictureOnlyRechecks()).toBe(0);
    const final = await readQuality(userId, projectId);
    expect(final.reviews).toHaveLength(5);
    const after = final.reviews.filter((r) => r.targetId === missed.id);
    expect(after[0].report?.metrics.dialogueCheck).toBe("not_requested");
    expect(after[0].decision).toBeNull();
    expect(after[1].id).toBe(oldId);
    expect(after[1].report).toEqual(b.report);
    expect(final.clips).toHaveLength(0);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});
