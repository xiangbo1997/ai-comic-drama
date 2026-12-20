import { randomUUID } from "node:crypto";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { hash } from "bcryptjs";
import { prisma } from "@/lib/prisma";
import { savePrivateDerivedFile } from "@/services/assets/derived-media";
import { saveVideoBoardWorkspace } from "@/services/video-board-store";
const execute = promisify(execFile);
export async function seedVideoBoardQa() {
  const target = new URL(process.env.DATABASE_URL!);
  if (
    target.hostname !== "127.0.0.1" ||
    (target.port !== "55441" &&
      !(
        process.env.VITEST &&
        process.env.COMIC_POSTGRES_TEST_URL === process.env.DATABASE_URL
      )) ||
    !target.pathname.startsWith("/ai_comic_verify")
  )
    throw new Error("QA仅允许本机 55441 或显式指定的 Vitest 隔离数据库");
  const email = `board-qa-${randomUUID()}@test.invalid`,
    password = randomUUID();
  const user = await prisma.user.create({
    data: { email, password: await hash(password, 8), credits: 10000 },
  });
  const stranger = await prisma.user.create({
    data: { email: `stranger-${randomUUID()}@test.invalid` },
  });
  const project = await prisma.project.create({
    data: {
      userId: user.id,
      title: "视频画板正式构建验收",
      aspectRatio: "9:16",
    },
  });
  const scene = await prisma.scene.create({
    data: {
      projectId: project.id,
      order: 1,
      description: "宴会厅主桌，三人未移动。",
      duration: 1,
    },
  });
  const directory = await mkdtemp(join(tmpdir(), "video-board-qa-"));
  const mp4 = join(directory, "simulated.mp4");
  await execute("ffmpeg", [
    "-v",
    "error",
    "-threads",
    "1",
    "-f",
    "lavfi",
    "-i",
    "color=c=black:s=64x64:r=10:d=1",
    "-c:v",
    "libx264",
    "-threads",
    "1",
    "-pix_fmt",
    "yuv420p",
    "-y",
    mp4,
  ]);
  const media = await savePrivateDerivedFile(user.id, mp4, "video/mp4");
  const cards = [0, 1, 2].map((index) => ({
    id: `card-${randomUUID()}`,
    title: `模拟视频卡 ${index + 1}`,
    prompt: "场景：云川市酒店宴会厅。\n镜头一：中景，三人未移动。",
    references: [],
    duration: 1,
    aspectRatio: "9:16" as const,
    sourceSceneIds: [scene.id],
  }));
  const board = await saveVideoBoardWorkspace(user.id, project.id, {
    operationId: randomUUID(),
    expectedVersion: 0,
    document: {
      name: "QA画板",
      defaults: { duration: 8, aspectRatio: "9:16" },
      cards,
    },
  });
  const results = [];
  for (const card of board.document.cards) {
    const groupId = randomUUID(),
      id = randomUUID();
    const snapshot = {
      card,
      sourcePrompt: card.prompt,
      compiledPrompt: card.prompt,
      compilerVersion: "qa-simulated",
      attachments: [],
      occurrences: [],
      resolved: [],
      model: "not-submitted",
      protocol: "qa",
      boardVersion: board.version,
      inputHash: randomUUID(),
      soundStrategy: "picture-only",
    };
    await prisma.$executeRaw`INSERT INTO "VideoBoardGeneration" (id,"userId","projectId","operationId","requestHash","cardId","cardVersion",snapshot,status) VALUES (${groupId},${user.id},${project.id},${randomUUID()},${randomUUID()},${card.id},${card.version ?? 1},${JSON.stringify(snapshot)}::jsonb,'COMPLETED')`;
    await prisma.$executeRaw`INSERT INTO "VideoBoardCandidate" (id,"groupId",ordinal,status,"outputKey","contentHash","mimeType",duration,cost,charged) VALUES (${id},${groupId},0,'COMPLETED',${media.objectKey},${media.contentHash},'video/mp4',1,0,false)`;
    results.push({ id, groupId, cardId: card.id });
  }
  return {
    userId: user.id,
    strangerId: stranger.id,
    email,
    password,
    projectId: project.id,
    sceneId: scene.id,
    board,
    results,
    media,
    directory,
  };
}
