import { afterAll, beforeAll, beforeEach, expect, it, vi } from "vitest";
import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { join } from "node:path";
import { prisma } from "@/lib/prisma";
import { synthesizeSpeech } from "@/services/ai";
import {
  listVideoBoardVoiceJobs,
  submitVideoBoardVoice,
  runOneVideoBoardVoice,
  mixVideoBoardVoice,
} from "@/services/video-board-voice";
import { readVideoBoardResult } from "@/services/video-board-generation";
import { privateDerivedFilePath } from "@/services/assets/derived-media";
import { seedVideoBoardQa } from "./video-board-qa-fixture";
const execute = promisify(execFile);
const control = vi.hoisted(() => ({
  config: {
    apiKey: "test",
    baseUrl: "https://tts.example",
    protocol: "volcengine",
    model: "tts",
  },
}));
vi.mock("@/lib/auth", () => ({ auth: vi.fn() }));
vi.mock("@/lib/ai-config", () => ({
  getUserTTSConfig: vi.fn(async () => control.config),
}));
vi.mock("@/lib/system-config", () => ({
  getSystemConfig: vi.fn(async () => 2),
}));
vi.mock("@/services/ai", () => ({ synthesizeSpeech: vi.fn() }));
type Fixture = Awaited<ReturnType<typeof setup>>;
let f: Fixture;
async function setup() {
  const base = await seedVideoBoardQa();
  const revisionId = randomUUID(),
    assetId = randomUUID();
  await prisma.libraryAsset.create({
    data: {
      id: assetId,
      userId: base.userId,
      projectId: base.projectId,
      kind: "character",
      name: "林秀兰",
      currentRevisionId: revisionId,
      operationId: randomUUID(),
      voice: {
        voiceId: "qa-voice",
        voiceProvider: "volcano",
        voiceName: "验收声线",
      },
      revisions: {
        create: {
          id: revisionId,
          number: 1,
          definition: {},
          source: {},
          contentHash: randomUUID(),
        },
      },
    },
  });
  const reference = {
    id: "voice-ref",
    type: "voice" as const,
    alias: "@林秀兰的声音-1",
    name: "林秀兰",
    assetId,
    revisionId,
    voiceId: "qa-voice",
    provider: "volcano",
  };
  const prompt = "镜头一：中景，人物保持原位。\n台词（林秀兰）：你好。";
  const rows = await prisma.$queryRaw<
    Array<{ snapshot: Record<string, unknown> }>
  >`SELECT snapshot FROM "VideoBoardGeneration" WHERE id=${base.results[0].groupId}`;
  const snapshot = {
    ...rows[0].snapshot,
    sourcePrompt: prompt,
    compiledPrompt: prompt,
    card: { ...base.board.document.cards[0], prompt, references: [reference] },
  };
  await prisma.$executeRaw`UPDATE "VideoBoardGeneration" SET snapshot=${JSON.stringify(snapshot)}::jsonb WHERE id=${base.results[0].groupId}`;
  const wav = join(base.directory, "voice.wav");
  await execute("ffmpeg", [
    "-v",
    "error",
    "-f",
    "lavfi",
    "-i",
    "sine=frequency=440:duration=0.2",
    "-threads",
    "1",
    "-y",
    wav,
  ]);
  const bytes = await readFile(wav);
  vi.mocked(synthesizeSpeech).mockResolvedValue(bytes);
  const start = prompt.indexOf("你好。");
  const request = {
    operationId: randomUUID(),
    resultId: base.results[0].id,
    lines: [
      { start, end: prompt.length, startMs: 100, referenceId: reference.id },
    ],
    mixOriginalAudio: true,
  };
  return { ...base, assetId, reference, prompt, request, bytes, wav };
}
async function job(id: string) {
  return (
    await prisma.$queryRaw<
      Array<{
        id: string;
        status: string;
        resultId: string;
        cost: number;
        refunded: boolean;
      }>
    >`SELECT * FROM "VideoBoardVoiceJob" WHERE id=${id}`
  )[0];
}
beforeAll(async () => {
  for (const name of ["video-board-voice.sql"]) {
    const sql = await readFile(
      new URL("../../prisma/sql/" + name, import.meta.url),
      "utf8"
    );
    for (const statement of sql
      .split(";")
      .map((s) => s.trim())
      .filter(Boolean))
      await prisma.$executeRawUnsafe(statement);
  }
  await prisma.$executeRawUnsafe(
    await readFile(
      new URL("../../prisma/sql/credit-idempotency-index.sql", import.meta.url),
      "utf8"
    )
  );
});
beforeEach(async () => {
  control.config.apiKey = "test";
  vi.mocked(synthesizeSpeech).mockReset();
  f = await setup();
});
afterAll(() => prisma.$disconnect());
it("并发重放只扣一次，真实混音结果可私有读取，完成后再重放不下单", async () => {
  const [a, b] = await Promise.all([
    submitVideoBoardVoice(f.userId, f.projectId, f.request),
    submitVideoBoardVoice(f.userId, f.projectId, f.request),
  ]);
  expect(a.job.id).toBe(b.job.id);
  await expect(
    submitVideoBoardVoice(f.userId, f.projectId, {
      ...f.request,
      mixOriginalAudio: false,
    })
  ).rejects.toMatchObject({ status: 409 });
  await Promise.all([runOneVideoBoardVoice(), runOneVideoBoardVoice()]);
  expect(synthesizeSpeech).toHaveBeenCalledTimes(1);
  expect(synthesizeSpeech).toHaveBeenCalledWith(
    expect.objectContaining({ text: "你好。", voiceId: "qa-voice" })
  );
  const completed = await job(a.job.id);
  expect(completed.status).toBe("COMPLETED");
  const result = await readVideoBoardResult(f.userId, completed.resultId);
  const file = await privateDerivedFilePath(
    f.userId,
    result.outputKey!,
    result.contentHash!
  );
  const { stdout } = await execute("ffprobe", [
    "-v",
    "error",
    "-show_entries",
    "stream=codec_type",
    "-of",
    "json",
    file.file,
  ]);
  expect(
    JSON.parse(stdout).streams.map((s: { codec_type: string }) => s.codec_type)
  ).toEqual(["video", "audio"]);
  await execute("ffmpeg", [
    "-v",
    "error",
    "-xerror",
    "-i",
    file.file,
    "-f",
    "null",
    "-",
  ]);
  await expect(
    readVideoBoardResult(f.strangerId, completed.resultId)
  ).rejects.toMatchObject({ status: 404 });
  await expect(
    submitVideoBoardVoice(f.userId, f.projectId, f.request)
  ).resolves.toMatchObject({ job: { id: a.job.id, status: "COMPLETED" } });
  expect(
    (await prisma.user.findUniqueOrThrow({ where: { id: f.userId } })).credits
  ).toBe(9998);
  expect(
    (await listVideoBoardVoiceJobs(f.userId, f.projectId)).jobs
  ).toHaveLength(1);
  await prisma.libraryAsset.update({
    where: { id: f.assetId },
    data: { deletedAt: new Date() },
  });
  await expect(
    readVideoBoardResult(f.userId, completed.resultId)
  ).rejects.toMatchObject({ status: 404 });
});
it("越权、错角色、无效原文范围与视频外起点在扣费前受阻", async () => {
  await expect(
    submitVideoBoardVoice(f.strangerId, f.projectId, f.request)
  ).rejects.toMatchObject({ status: 404 });
  for (const patch of [
    { start: 0 },
    { startMs: 1000 },
    { referenceId: "missing" },
  ])
    await expect(
      submitVideoBoardVoice(f.userId, f.projectId, {
        ...f.request,
        lines: [{ ...f.request.lines[0], ...patch }],
      })
    ).rejects.toMatchObject({ status: 409 });
  expect(
    (await prisma.user.findUniqueOrThrow({ where: { id: f.userId } })).credits
  ).toBe(10000);
  expect(synthesizeSpeech).not.toHaveBeenCalled();
});
it("不能通过伪造引用里的角色名把他人的音色绑定给台词", async () => {
  const rows = await prisma.$queryRaw<
    Array<{ snapshot: Record<string, unknown> }>
  >`SELECT snapshot FROM "VideoBoardGeneration" WHERE id=${f.results[0].groupId}`;
  const prompt = f.prompt.replace("林秀兰", "陈国栋");
  const snapshot = {
    ...rows[0].snapshot,
    sourcePrompt: prompt,
    card: {
      ...f.board.document.cards[0],
      prompt,
      references: [{ ...f.reference, name: "陈国栋" }],
    },
  };
  await prisma.$executeRaw`UPDATE "VideoBoardGeneration" SET snapshot=${JSON.stringify(snapshot)}::jsonb WHERE id=${f.results[0].groupId}`;
  await expect(
    submitVideoBoardVoice(f.userId, f.projectId, f.request)
  ).rejects.toMatchObject({ status: 409 });
  expect(synthesizeSpeech).not.toHaveBeenCalled();
});
it("外部提交结果未知保留原任务且禁止重复下单和退款", async () => {
  vi.mocked(synthesizeSpeech).mockRejectedValue(new Error("network lost"));
  const submitted = await submitVideoBoardVoice(
    f.userId,
    f.projectId,
    f.request
  );
  await runOneVideoBoardVoice();
  await runOneVideoBoardVoice();
  expect((await job(submitted.job.id)).status).toBe("UNKNOWN");
  await expect(
    submitVideoBoardVoice(f.userId, f.projectId, f.request)
  ).resolves.toMatchObject({ job: { status: "UNKNOWN" } });
  await expect(
    submitVideoBoardVoice(f.userId, f.projectId, {
      ...f.request,
      operationId: randomUUID(),
    })
  ).rejects.toMatchObject({ status: 409 });
  expect(synthesizeSpeech).toHaveBeenCalledTimes(1);
  expect(
    (await prisma.user.findUniqueOrThrow({ where: { id: f.userId } })).credits
  ).toBe(9998);
});
it("过期租约已提交的行转未知，不重复外部提交", async () => {
  const submitted = await submitVideoBoardVoice(
    f.userId,
    f.projectId,
    f.request
  );
  await prisma.$executeRaw`UPDATE "VideoBoardVoiceJob" SET status='PROCESSING',"leaseToken"='expired',"leaseUntil"=now()-interval '1 second' WHERE id=${submitted.job.id}`;
  await prisma.$executeRaw`UPDATE "VideoBoardVoiceLine" SET status='SUBMITTING' WHERE "jobId"=${submitted.job.id}`;
  await runOneVideoBoardVoice();
  expect((await job(submitted.job.id)).status).toBe("UNKNOWN");
  expect(synthesizeSpeech).not.toHaveBeenCalled();
});
it("通道身份变化失败且退款幂等，不调用新账号", async () => {
  const submitted = await submitVideoBoardVoice(
    f.userId,
    f.projectId,
    f.request
  );
  control.config.apiKey = "changed";
  await runOneVideoBoardVoice();
  expect((await job(submitted.job.id)).status).toBe("FAILED");
  await Promise.all([runOneVideoBoardVoice(), runOneVideoBoardVoice()]);
  expect((await job(submitted.job.id)).refunded).toBe(true);
  expect(
    (await prisma.user.findUniqueOrThrow({ where: { id: f.userId } })).credits
  ).toBe(10000);
  expect(synthesizeSpeech).not.toHaveBeenCalled();
});
it("音轨越界明确失败，完整输入保留并可调整后重试", async () => {
  const submitted = await submitVideoBoardVoice(f.userId, f.projectId, {
    ...f.request,
    lines: [{ ...f.request.lines[0], startMs: 950 }],
  });
  await runOneVideoBoardVoice();
  expect((await job(submitted.job.id)).status).toBe("FAILED");
  await runOneVideoBoardVoice();
  const next = await submitVideoBoardVoice(f.userId, f.projectId, {
    ...f.request,
    operationId: randomUUID(),
  });
  await runOneVideoBoardVoice();
  expect((await job(next.job.id)).status).toBe("COMPLETED");
});
it("丢失租约后不会发布旧工作结果，已回写音轨可安全恢复且不重新合成", async () => {
  const submitted = await submitVideoBoardVoice(
    f.userId,
    f.projectId,
    f.request
  );
  vi.mocked(synthesizeSpeech).mockImplementationOnce(async () => {
    await prisma.$executeRaw`UPDATE "VideoBoardVoiceJob" SET "leaseToken"='replacement',"leaseUntil"=now()-interval '1 second' WHERE id=${submitted.job.id}`;
    return f.bytes;
  });
  await runOneVideoBoardVoice();
  expect((await job(submitted.job.id)).resultId).toBeNull();
  await runOneVideoBoardVoice();
  expect((await job(submitted.job.id)).status).toBe("COMPLETED");
  expect(synthesizeSpeech).toHaveBeenCalledTimes(1);
});
it("真实ffmpeg保留原声音并混入新音轨，拒绝无轨或超长音频", async () => {
  const source = join(f.directory, "original-audio.mp4");
  await execute("ffmpeg", [
    "-v",
    "error",
    "-i",
    join(f.directory, "simulated.mp4"),
    "-f",
    "lavfi",
    "-i",
    "sine=frequency=660:duration=1",
    "-c:v",
    "copy",
    "-c:a",
    "aac",
    "-threads",
    "1",
    "-shortest",
    "-y",
    source,
  ]);
  await expect(
    mixVideoBoardVoice({
      source,
      output: join(f.directory, "mixed.mp4"),
      lines: [{ file: f.wav, startMs: 100 }],
      mixOriginalAudio: true,
    })
  ).resolves.toBe(1);
  await expect(
    mixVideoBoardVoice({
      source: join(f.directory, "simulated.mp4"),
      output: join(f.directory, "empty.mp4"),
      lines: [],
      mixOriginalAudio: false,
    })
  ).rejects.toMatchObject({ status: 422 });
  await expect(
    mixVideoBoardVoice({
      source,
      output: join(f.directory, "too-long.mp4"),
      lines: [{ file: f.wav, startMs: 950 }],
      mixOriginalAudio: false,
    })
  ).rejects.toMatchObject({ status: 422 });
});
