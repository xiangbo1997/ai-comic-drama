import { afterAll, afterEach, describe, expect, it } from "vitest";
import { PrismaClient } from "@prisma/client";
import { PrismaPg } from "@prisma/adapter-pg";
import { Pool } from "pg";
import { randomUUID } from "node:crypto";
import { prisma } from "@/lib/prisma";
import {
  claimCreationExportReconciliation,
  finishCreationExportReconciliation,
} from "@/services/production-scheduler";

const clients: Array<{ client: PrismaClient; pool: Pool }> = [];
const taskIds: string[] = [];
const projectIds: string[] = [];
const userIds: string[] = [];

function independentClient() {
  const pool = new Pool({
    connectionString: process.env.DATABASE_URL,
    max: 1,
    idleTimeoutMillis: 30_000,
    connectionTimeoutMillis: 5_000,
  });
  const client = new PrismaClient({ adapter: new PrismaPg(pool) });
  clients.push({ client, pool });
  return client;
}

async function createTask() {
  const id = randomUUID();
  taskIds.push(id);
  await prisma.generationTask.create({
    data: {
      id,
      type: "SCRIPT_PARSE",
      status: "COMPLETED",
      input: {
        kind: "creation_conversation_turn",
        userId: "scheduler-test-user",
        requestId: randomUUID(),
      },
      output: {
        conversationWrite: "作者原有内容",
        receipt: {
          executionId: randomUUID(),
          intent: { episode: 1 },
          exportAfterVideo: true,
        },
      },
    },
  });
  return id;
}

afterEach(async () => {
  if (taskIds.length)
    await prisma.generationTask.deleteMany({ where: { id: { in: taskIds } } });
  if (projectIds.length)
    await prisma.project.deleteMany({ where: { id: { in: projectIds } } });
  if (userIds.length)
    await prisma.user.deleteMany({ where: { id: { in: userIds } } });
  taskIds.length = 0;
  projectIds.length = 0;
  userIds.length = 0;
});

afterAll(async () => {
  await Promise.all(
    clients.map(async ({ client, pool }) => {
      await client.$disconnect();
      await pool.end();
    })
  );
  await prisma.$disconnect();
});

describe("production scheduler export reconciliation", () => {
  it("两个独立连接抢同一条导出时只有一个领取成功", async () => {
    const id = await createTask();
    const first = independentClient();
    const second = independentClient();
    const claims = await Promise.all([
      claimCreationExportReconciliation(id, first),
      claimCreationExportReconciliation(id, second),
    ]);
    expect(claims.filter(Boolean)).toHaveLength(1);
  });

  it("租约到期后可以接管，旧执行者不能写回", async () => {
    const id = await createTask();
    const first = independentClient();
    const second = independentClient();
    const original = await claimCreationExportReconciliation(id, first);
    expect(original).toBeDefined();
    const expiredOutput = await prisma.generationTask.findUniqueOrThrow({
      where: { id },
      select: { output: true },
    });
    await prisma.generationTask.update({
      where: { id },
      data: {
        output: {
          ...(expiredOutput.output as object),
          reconcileLease: {
            token: original!.token,
            expires: Date.now() - 1,
          },
        },
      },
    });
    const takeover = await claimCreationExportReconciliation(id, second);
    expect(takeover).toBeDefined();
    expect(takeover!.token).not.toBe(original!.token);
    await finishCreationExportReconciliation(
      original!,
      { text: "旧执行者不应写入" },
      first
    );
    const current = await prisma.generationTask.findUniqueOrThrow({
      where: { id },
    });
    expect(
      (current.output as { receipt: { exportAfterVideo: boolean } }).receipt
    ).toMatchObject({ exportAfterVideo: true });
  });

  it("对账和对话同时写回时保留对话内容", async () => {
    const id = await createTask();
    const first = independentClient();
    const claim = await claimCreationExportReconciliation(id, first);
    expect(claim).toBeDefined();
    const current = await prisma.generationTask.findUniqueOrThrow({
      where: { id },
      select: { output: true },
    });
    await prisma.generationTask.update({
      where: { id },
      data: {
        output: {
          ...(current.output as object),
          conversationWrite: "作者刚刚补充的内容",
        },
      },
    });
    await finishCreationExportReconciliation(
      claim!,
      { text: "对账结果不应覆盖对话" },
      first
    );
    const saved = await prisma.generationTask.findUniqueOrThrow({
      where: { id },
    });
    expect(saved.output).toMatchObject({
      conversationWrite: "作者刚刚补充的内容",
      receipt: { exportAfterVideo: true },
    });
  });

  it("中断重启后新执行者接管并完成一次写回", async () => {
    const id = await createTask();
    const first = independentClient();
    const second = independentClient();
    const interrupted = await claimCreationExportReconciliation(id, first);
    expect(interrupted).toBeDefined();
    const claimedOutput = await prisma.generationTask.findUniqueOrThrow({
      where: { id },
      select: { output: true },
    });
    await prisma.generationTask.update({
      where: { id },
      data: {
        output: {
          ...(claimedOutput.output as object),
          reconcileLease: {
            token: interrupted!.token,
            expires: Date.now() - 1,
          },
        },
      },
    });
    const resumed = await claimCreationExportReconciliation(id, second);
    expect(resumed).toBeDefined();
    await finishCreationExportReconciliation(
      resumed!,
      { text: "恢复后只写回一次" },
      second
    );
    await finishCreationExportReconciliation(
      interrupted!,
      { text: "中断进程不能重复写回" },
      first
    );
    const saved = await prisma.generationTask.findUniqueOrThrow({
      where: { id },
    });
    expect(saved.output).toMatchObject({
      conversationWrite: "作者原有内容",
      receipt: { exportAfterVideo: false, text: "恢复后只写回一次" },
    });
  });

  it("场景重排和角色删除清理用 UTC 写入无时区 updatedAt", async () => {
    const user = await prisma.user.create({
      data: { email: `${randomUUID()}@scheduler.test` },
    });
    userIds.push(user.id);
    const project = await prisma.project.create({
      data: { userId: user.id, title: "调度器时间测试" },
    });
    projectIds.push(project.id);
    const character = await prisma.character.create({
      data: { userId: user.id, name: "时间角色", referenceImages: [] },
    });
    const scene = await prisma.scene.create({
      data: {
        projectId: project.id,
        order: 0,
        description: "时间场景",
        selectedCharacterIds: [character.id],
      },
    });
    const before = Date.now();

    await prisma.$transaction(async (tx) => {
      await tx.$executeRaw`SET LOCAL TIME ZONE 'Asia/Shanghai'`;
      await tx.$executeRaw`
        UPDATE "Scene"
        SET "order" = 1, "updatedAt" = timezone('UTC', now())
        WHERE id = ${scene.id} AND "projectId" = ${project.id}
      `;
      await tx.$executeRaw`
        UPDATE "Scene"
        SET "selectedCharacterIds" = array_remove("selectedCharacterIds", ${character.id}), "updatedAt" = timezone('UTC', now())
        WHERE ${character.id} = ANY("selectedCharacterIds")
      `;
      const saved = await tx.scene.findUniqueOrThrow({
        where: { id: scene.id },
      });
      expect(saved.order).toBe(1);
      expect(saved.selectedCharacterIds).toEqual([]);
      expect(Math.abs(saved.updatedAt.getTime() - Date.now())).toBeLessThan(
        5000
      );
    });

    const saved = await prisma.scene.findUniqueOrThrow({
      where: { id: scene.id },
    });
    expect(saved.updatedAt.getTime()).toBeGreaterThanOrEqual(before - 1000);
    expect(saved.updatedAt.getTime()).toBeLessThanOrEqual(Date.now() + 1000);
  });
});
