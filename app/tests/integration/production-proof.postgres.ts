import { randomUUID } from "node:crypto";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { copyFile } from "node:fs/promises";
import { join } from "node:path";
import { afterAll, expect, it, vi } from "vitest";
import { prisma } from "@/lib/prisma";
import { isAigcMetadata } from "@/lib/ai-disclosure";
import { adoptVideoBoardResult } from "@/services/video-board-adoption";
import { createProductionProof } from "@/services/production-proof";
import { seedVideoBoardQa } from "./video-board-qa-fixture";

const upload = vi.hoisted(() => vi.fn());
vi.mock("@/lib/auth", () => ({ auth: vi.fn() }));
vi.mock("@/services/storage", async (original) => ({
  ...(await original<typeof import("@/services/storage")>()),
  uploadFileFromPath: upload,
}));
afterAll(() => prisma.$disconnect());
const run = promisify(execFile);

it("制作证明读取私有画板成片，写当次提交的提示词，时长与选择一致", async () => {
  const { userId, strangerId, projectId, results, directory } =
    await seedVideoBoardQa();
  await adoptVideoBoardResult(userId, projectId, {
    operationId: randomUUID(),
    resultId: results[0].id,
    expectedTimelineVersion: 0,
  });
  const file = join(directory, "proof.mp4");
  upload.mockImplementation(async (source: string) => {
    await copyFile(source, file);
    return { url: "/uploads/proof.mp4", size: 1 };
  });
  await expect(createProductionProof(strangerId, projectId)).rejects.toThrow(
    "无权访问"
  );
  const proof = await createProductionProof(userId, projectId, {
    durationSec: 60,
  });
  expect(proof).toMatchObject({
    duration: 60,
    includedClips: 1,
    unavailableClips: 0,
  });
  const { stdout } = await run("ffprobe", [
    "-v",
    "error",
    "-show_entries",
    "format=duration:format_tags",
    "-of",
    "json",
    file,
  ]);
  const { format } = JSON.parse(stdout);
  expect(Math.abs(Number(format.duration) - 60)).toBeLessThan(1);
  expect(isAigcMetadata(format.tags.AIGC)).toBe(true);
  if (process.env.PROOF_SAMPLE) await copyFile(file, process.env.PROOF_SAMPLE);
}, 120_000);
