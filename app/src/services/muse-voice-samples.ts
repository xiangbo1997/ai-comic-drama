import { createHash } from "node:crypto";
import { execFile } from "node:child_process";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import { z } from "zod";
import { prisma } from "@/lib/prisma";
import { getUserTTSConfig } from "@/lib/ai-config";
import { chargeCredits, InsufficientCreditsError } from "@/lib/credits";
import { getSystemConfig } from "@/lib/system-config";
import { normalizeVoiceFamily } from "@/lib/tts-voice";
import { readAssetVoice } from "@/lib/assets/voice";
import {
  VOICE_SAMPLE_TEXT,
  VOICE_SAMPLE_VERSION,
  type MuseVoiceSample,
} from "@/lib/muse-voice-samples";
import { synthesizeSpeech } from "@/services/ai";
import { savePrivateDerivedFile } from "@/services/assets/derived-media";
import { WritingHttpError } from "@/services/screenplay/errors";
import { requireVideoBoardProject } from "./video-board-store";

const execute = promisify(execFile);
const assetIds = z.array(z.string().min(1).max(160)).min(1).max(50);
export const museVoiceSampleRequestSchema = z.discriminatedUnion("action", [
  z.object({ action: z.literal("quote"), assetIds }).strict(),
  z
    .object({
      action: z.literal("create"),
      assetId: z.string().min(1).max(160),
      expectedCost: z.number().int().nonnegative(),
    })
    .strict(),
]);

type Row = { id: string; name: string; contentHash: string };
type Target = {
  assetId: string;
  name: string;
  sampleId: string;
  voiceId: string;
  voiceName: string;
  family: string;
};

// 同一作品、同一音色固定一个编号。重复提交和两人并发都落在同一条记录上。
function sampleId(projectId: string, voiceId: string) {
  const hex = createHash("sha256")
    .update(
      JSON.stringify([
        "muse-voice-sample",
        VOICE_SAMPLE_VERSION,
        projectId,
        voiceId,
      ])
    )
    .digest("hex");
  return [
    hex.slice(0, 8),
    hex.slice(8, 12),
    "5" + hex.slice(13, 16),
    "8" + hex.slice(17, 20),
    hex.slice(20, 32),
  ].join("-");
}

async function targets(userId: string, projectId: string, ids: string[]) {
  const assets = await prisma.libraryAsset.findMany({
    where: { id: { in: ids }, userId, deletedAt: null, kind: "character" },
    select: { id: true, name: true, voice: true },
  });
  return ids.map((assetId) => {
    const asset = assets.find((a) => a.id === assetId);
    if (!asset) return { assetId, name: "", issue: "角色资产不存在或已删除" };
    const voice = readAssetVoice(asset.voice);
    const voiceId = voice?.voiceId.trim();
    if (!voice || !voiceId)
      return { assetId, name: asset.name, issue: "还没有选音色" };
    return {
      assetId,
      name: asset.name,
      sampleId: sampleId(projectId, voiceId),
      voiceId,
      voiceName: voice.voiceName.trim() || voiceId,
      family: normalizeVoiceFamily(voice.voiceProvider || "volcano"),
    };
  });
}

async function saved(userId: string, projectId: string, id: string) {
  const [row] = await prisma.$queryRaw<
    Row[]
  >`SELECT id,name,"contentHash" FROM "VideoBoardUpload" WHERE id=${id} AND "projectId"=${projectId} AND "userId"=${userId}`;
  return row;
}
const mediaOf = (row: Row): MuseVoiceSample["media"] => ({
  id: row.id,
  kind: "audio",
  name: row.name,
  contentHash: row.contentHash,
});

// 先用默认配音通道，厂商不符时再找同厂商的已启用通道，不拿别家的声音顶替。
async function channelFor(userId: string, family: string) {
  const preferred = await getUserTTSConfig(userId);
  const matches = (config: typeof preferred) =>
    !!config &&
    !!family &&
    normalizeVoiceFamily(config.protocol || config.baseUrl) === family;
  if (matches(preferred)) return preferred!;
  const others = await prisma.userAIConfig.findMany({
    where: {
      userId,
      isEnabled: true,
      provider: { category: "TTS", isActive: true },
    },
    select: { id: true },
    orderBy: [{ isDefault: "desc" }, { createdAt: "asc" }],
  });
  for (const { id } of others) {
    const config = await getUserTTSConfig(userId, id);
    if (matches(config)) return config!;
  }
  return null;
}

async function sampleCost() {
  const rate = await getSystemConfig("COST_TTS_PER_100_CHARS");
  return Math.max(1, Math.ceil(VOICE_SAMPLE_TEXT.length / 100) * rate);
}

/** 报价只读，不合成。同一音色在一次报价里只计一次。 */
export async function quoteMuseVoiceSamples(
  userId: string,
  projectId: string,
  ids: string[]
) {
  await requireVideoBoardProject(userId, projectId);
  const cost = await sampleCost();
  const channels = new Map<string, boolean>();
  const counted = new Set<string>();
  const voices = [];
  for (const target of await targets(userId, projectId, [...new Set(ids)])) {
    if ("issue" in target) {
      voices.push({ ...target, cost: 0 });
      continue;
    }
    const { assetId, name, voiceName } = target;
    const row = await saved(userId, projectId, target.sampleId);
    if (row) {
      voices.push({ assetId, name, voiceName, cost: 0, media: mediaOf(row) });
      continue;
    }
    if (!channels.has(target.family))
      channels.set(target.family, !!(await channelFor(userId, target.family)));
    if (!channels.get(target.family)) {
      voices.push({
        assetId,
        name,
        voiceName,
        cost: 0,
        issue: "没有能用这个音色的配音通道",
      });
      continue;
    }
    voices.push({
      assetId,
      name,
      voiceName,
      cost: counted.has(target.sampleId) ? 0 : cost,
    });
    counted.add(target.sampleId);
  }
  return { voices, total: voices.reduce((sum, v) => sum + v.cost, 0) };
}

async function synthesize(target: Target, userId: string, directory: string) {
  const config = await channelFor(userId, target.family);
  if (!config)
    throw new WritingHttpError("没有能用这个音色的配音通道，请先配置。", 409);
  const source = join(directory, "source");
  const output = join(directory, "sample.mp3");
  await writeFile(
    source,
    await synthesizeSpeech({
      text: VOICE_SAMPLE_TEXT,
      voiceId: target.voiceId,
      config,
      speed: 1,
    }),
    { mode: 0o600 }
  );
  try {
    await execute(
      "ffmpeg",
      [
        "-v",
        "error",
        "-i",
        source,
        "-vn",
        "-ac",
        "1",
        "-ar",
        "48000",
        "-c:a",
        "libmp3lame",
        "-b:a",
        "192k",
        "-y",
        output,
      ],
      { timeout: 60_000, maxBuffer: 100_000 }
    );
    const { stdout } = await execute(
      "ffprobe",
      [
        "-v",
        "error",
        "-show_entries",
        "format=duration",
        "-of",
        "default=nw=1:nk=1",
        output,
      ],
      { timeout: 15_000, maxBuffer: 10_000 }
    );
    const seconds = Number(stdout.trim());
    // 官方建议 10–12 秒。过短不足以参考嗓音，过长多半是合成异常。
    if (!(seconds >= 5 && seconds <= 30)) throw Error("时长异常");
  } catch {
    throw new WritingHttpError(
      "合成的声音样本无法使用，请试听该音色后重试，本次不扣积分。",
      502
    );
  }
  return output;
}

/** 合成并保存成功后才扣积分。同一音色已有样本时直接返回，不再合成。 */
export async function createMuseVoiceSample(
  userId: string,
  projectId: string,
  input: { assetId: string; expectedCost: number }
): Promise<MuseVoiceSample & { cost: number }> {
  await requireVideoBoardProject(userId, projectId);
  const { assetId } = input;
  const [target] = await targets(userId, projectId, [assetId]);
  if ("issue" in target)
    throw new WritingHttpError(
      (target.name || "角色") + "：" + target.issue + "。",
      409
    );
  const existing = await saved(userId, projectId, target.sampleId);
  if (existing) return { assetId, media: mediaOf(existing), cost: 0 };
  const cost = await sampleCost();
  if (cost > input.expectedCost)
    throw new WritingHttpError("积分价格已变化，请重新核价。", 409);
  const user = await prisma.user.findUnique({
    where: { id: userId },
    select: { credits: true },
  });
  if (!user || user.credits < cost)
    throw new WritingHttpError("积分不足，请充值后重试。", 402);
  const directory = await mkdtemp(join(tmpdir(), "muse-voice-"));
  try {
    const path = await synthesize(target, userId, directory);
    const file = await savePrivateDerivedFile(
      userId,
      path,
      "application/x-muse-reference"
    );
    const name = (target.voiceName + " 声音样本")
      .replace(/[@＠\r\n]/gu, " ")
      .slice(0, 120);
    const charged = await prisma.$transaction(async (tx) => {
      const added =
        await tx.$executeRaw`INSERT INTO "VideoBoardUpload" (id,"userId","projectId",name,"objectKey","contentHash","mimeType") VALUES (${target.sampleId},${userId},${projectId},${name},${file.objectKey},${file.contentHash},'audio/mpeg') ON CONFLICT (id) DO NOTHING`;
      // 并发时只有写入记录的一方扣积分。
      if (!added) return 0;
      await chargeCredits(tx, {
        userId,
        amount: cost,
        type: "GENERATE_TTS",
        source: "muse-voice-sample",
        sourceId: target.sampleId,
      });
      return cost;
    });
    const row = await saved(userId, projectId, target.sampleId);
    if (!row) throw new WritingHttpError("声音样本保存失败，请重试。", 500);
    return { assetId, media: mediaOf(row), cost: charged };
  } catch (error) {
    if (error instanceof InsufficientCreditsError)
      throw new WritingHttpError("积分不足，请充值后重试。", 402);
    throw error;
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
}
