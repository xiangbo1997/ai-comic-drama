import { randomUUID } from "node:crypto";
import { execFile } from "node:child_process";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import { afterAll, beforeAll, beforeEach, expect, it, vi } from "vitest";
import { prisma } from "@/lib/prisma";
import { synthesizeSpeech } from "@/services/ai";
import {
  createMuseVoiceSample,
  quoteMuseVoiceSamples,
} from "@/services/muse-voice-samples";
import { ownedMuseMedia } from "@/services/video-board-muse";
import { seedVideoBoardQa } from "./video-board-qa-fixture";

vi.mock("@/lib/auth", () => ({ auth: vi.fn() }));
vi.mock("@/lib/ai-config", () => ({
  getUserTTSConfig: vi.fn(async () => ({
    apiKey: "test",
    baseUrl: "https://tts.example",
    protocol: "volcengine",
    model: "tts",
  })),
}));
vi.mock("@/lib/system-config", () => ({
  getSystemConfig: vi.fn(async () => 2),
}));
vi.mock("@/services/ai", () => ({ synthesizeSpeech: vi.fn() }));

let base: Awaited<ReturnType<typeof seedVideoBoardQa>>;
let directory: string;
let good: Buffer;
let short: Buffer;

async function tone(seconds: number) {
  const file = join(directory, seconds + ".wav");
  await promisify(execFile)("ffmpeg", [
    "-v",
    "error",
    "-f",
    "lavfi",
    "-i",
    "sine=frequency=330:duration=" + seconds,
    "-y",
    file,
  ]);
  return readFile(file);
}
async function character(voiceId?: string, voiceProvider = "volcano") {
  const revisionId = randomUUID();
  const { id } = await prisma.libraryAsset.create({
    data: {
      id: randomUUID(),
      userId: base.userId,
      projectId: base.projectId,
      kind: "character",
      name: "角色" + randomUUID().slice(0, 6),
      currentRevisionId: revisionId,
      operationId: randomUUID(),
      ...(voiceId && {
        voice: { voiceId, voiceProvider, voiceName: "验收声线" },
      }),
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
  return id;
}
const credits = async () =>
  (await prisma.user.findUniqueOrThrow({ where: { id: base.userId } })).credits;

beforeAll(async () => {
  directory = await mkdtemp(join(tmpdir(), "muse-voice-test-"));
  good = await tone(11);
  short = await tone(1);
});
beforeEach(async () => {
  base = await seedVideoBoardQa();
  await prisma.user.update({
    where: { id: base.userId },
    data: { credits: 20 },
  });
  vi.mocked(synthesizeSpeech).mockReset().mockResolvedValue(good);
});
afterAll(async () => {
  await rm(directory, { recursive: true, force: true });
  await prisma.$disconnect();
});

it("同音色只报价、合成和扣费一次，保存的附件可以用于本作品", async () => {
  const [a, b, silent] = [
    await character("qa-voice"),
    await character("qa-voice"),
    await character(),
  ];
  const quote = await quoteMuseVoiceSamples(base.userId, base.projectId, [
    a,
    b,
    silent,
    "missing",
  ]);
  expect(quote.total).toBe(2);
  expect(quote.voices.map((v) => [v.cost, "issue" in v && v.issue])).toEqual([
    [2, false],
    [0, false],
    [0, "还没有选音色"],
    [0, "角色资产不存在或已删除"],
  ]);
  expect(synthesizeSpeech).not.toHaveBeenCalled();
  const first = await createMuseVoiceSample(base.userId, base.projectId, {
    assetId: a,
    expectedCost: 2,
  });
  const second = await createMuseVoiceSample(base.userId, base.projectId, {
    assetId: b,
    expectedCost: 0,
  });
  expect(first.cost).toBe(2);
  expect(second).toEqual({ assetId: b, media: first.media, cost: 0 });
  expect(synthesizeSpeech).toHaveBeenCalledTimes(1);
  expect(await credits()).toBe(18);
  await expect(
    prisma.$transaction((tx) =>
      ownedMuseMedia(tx, base.userId, base.projectId, first.media)
    )
  ).resolves.toMatchObject({ mimeType: "audio/mpeg" });
  const again = await quoteMuseVoiceSamples(base.userId, base.projectId, [a]);
  expect(again).toMatchObject({ total: 0, voices: [{ media: first.media }] });
});

it("同时提交只扣一次", async () => {
  const assetId = await character("qa-voice");
  const results = await Promise.all(
    [1, 2].map(() =>
      createMuseVoiceSample(base.userId, base.projectId, {
        assetId,
        expectedCost: 2,
      })
    )
  );
  expect(results[0].media).toEqual(results[1].media);
  expect(results.reduce((n, r) => n + r.cost, 0)).toBe(2);
  expect(await credits()).toBe(18);
});

it("合成失败、样本过短、涨价、余额不足和厂商不符都不扣积分", async () => {
  const assetId = await character("qa-voice");
  const create = (expectedCost = 2, id = assetId) =>
    createMuseVoiceSample(base.userId, base.projectId, {
      assetId: id,
      expectedCost,
    });
  vi.mocked(synthesizeSpeech).mockRejectedValueOnce(new Error("TTS 失败"));
  await expect(create()).rejects.toThrow("TTS 失败");
  vi.mocked(synthesizeSpeech).mockResolvedValueOnce(short);
  await expect(create()).rejects.toMatchObject({ status: 502 });
  await expect(create(1)).rejects.toMatchObject({ status: 409 });
  await expect(
    create(2, await character("other", "elevenlabs"))
  ).rejects.toMatchObject({ status: 409 });
  expect(await credits()).toBe(20);
  await prisma.user.update({
    where: { id: base.userId },
    data: { credits: 1 },
  });
  await expect(create()).rejects.toMatchObject({ status: 402 });
  expect(await credits()).toBe(1);
});

it("不能读取或使用他人的角色和作品", async () => {
  const assetId = await character("qa-voice");
  const other = await seedVideoBoardQa();
  await expect(
    createMuseVoiceSample(other.userId, base.projectId, {
      assetId,
      expectedCost: 2,
    })
  ).rejects.toMatchObject({ status: 404 });
  await expect(
    createMuseVoiceSample(other.userId, other.projectId, {
      assetId,
      expectedCost: 2,
    })
  ).rejects.toMatchObject({ status: 409 });
  expect(synthesizeSpeech).not.toHaveBeenCalled();
});
