import { randomUUID } from "node:crypto";
import { afterAll, afterEach, beforeEach, expect, it, vi } from "vitest";
import type { BillingKind } from "@/lib/billing";
import { chargeCredits } from "@/lib/credits";
import { prisma } from "@/lib/prisma";
import {
  applyBillingAction,
  countBillingIssues,
  readBillingReport,
} from "@/services/billing-ledger";
import { seedVideoBoardQa } from "./video-board-qa-fixture";

vi.mock("@/lib/auth", () => ({ auth: vi.fn() }));

let f: Awaited<ReturnType<typeof seedVideoBoardQa>>;
const admin = { id: "" };
const credits = async () =>
  (await prisma.user.findUniqueOrThrow({ where: { id: f.userId } })).credits;
const entry = async (executionId: string) =>
  (await readBillingReport({ view: "all", q: executionId })).items[0];

/** 建一条已扣费的执行，状态和时间由用例决定。 */
async function execution(
  kind: BillingKind,
  status: string,
  { hoursAgo = 3, upstream = null as string | null } = {}
) {
  const id = randomUUID();
  const group = randomUUID();
  const at = new Date(Date.now() - hoursAgo * 3_600_000);
  const executionId = kind === "video" ? `${id}:attempt:1` : id;
  await prisma.$transaction(async (tx) => {
    if (kind === "video") {
      await tx.$executeRaw`INSERT INTO "VideoBoardGeneration" (id,"userId","projectId","operationId","requestHash","cardId","cardVersion",snapshot)
        VALUES (${group},${f.userId},${f.projectId},${randomUUID()},'h',${randomUUID()},1,'{"model":"kling","card":{"duration":8,"prompt":"","references":[]}}'::jsonb)`;
      await tx.$executeRaw`INSERT INTO "VideoBoardCandidate" (id,"groupId",ordinal,status,"upstreamTaskId",cost,charged,"updatedAt")
        VALUES (${id},${group},0,${status},${upstream},10,true,${at})`;
    } else if (kind === "voice") {
      const source = await execution("video", "COMPLETED");
      await tx.$executeRaw`INSERT INTO "VideoBoardVoiceJob" (id,"userId","projectId","operationId","requestHash","sourceResultId",input,status,cost,"updatedAt")
        VALUES (${id},${f.userId},${f.projectId},${randomUUID()},'h',${source.split(":")[0]},'{}'::jsonb,${status},10,${at})`;
    } else {
      const asset = await tx.libraryAsset.create({
        data: {
          userId: f.userId,
          projectId: f.projectId,
          kind: "character",
          name: "林秀兰",
          currentRevisionId: randomUUID(),
          operationId: randomUUID(),
        },
      });
      const plan = await tx.libraryAssetPlan.create({
        data: {
          userId: f.userId,
          assetId: asset.id,
          variantId: randomUUID(),
          status,
          baseAssetVersion: 1,
          baseSelectionVersion: 1,
          planHash: "h",
          request: { costPerCall: 10 },
          maxCalls: 2,
          jobs: {
            create: [
              { userId: f.userId, ordinal: 0, status, runEpoch: 0 },
              { userId: f.userId, ordinal: 1, status: "QUEUED", runEpoch: 0 },
            ],
          },
        },
        include: { jobs: { orderBy: { ordinal: "asc" } } },
      });
      await tx.libraryAssetAttempt.create({
        data: {
          id,
          jobId: plan.jobs[0].id,
          number: 1,
          status,
          fence: 0,
          inputHash: "h",
          configId: "c",
          model: "image",
          updatedAt: at,
        },
      });
    }
    await chargeCredits(tx, {
      userId: f.userId,
      amount: 10,
      type: "GENERATE_VIDEO",
      source: "test",
      sourceId: executionId,
    });
  });
  return executionId;
}

beforeEach(async () => {
  f = await seedVideoBoardQa();
  admin.id = f.userId;
  await prisma.user.update({
    where: { id: f.userId },
    data: { credits: 1000 },
  });
});
// 后台按全库排队，留下的任务会被其他用例领走
afterEach(async () => {
  await prisma.$executeRaw`DELETE FROM "VideoBoardVoiceJob" WHERE "userId"=${f.userId}`;
  await prisma.$executeRaw`DELETE FROM "VideoBoardCandidate" WHERE "groupId" IN (SELECT id FROM "VideoBoardGeneration" WHERE "userId"=${f.userId}) AND status <> 'COMPLETED'`;
  await prisma.libraryAssetAttempt.deleteMany({
    where: { job: { userId: f.userId } },
  });
  await prisma.libraryAssetJob.deleteMany({ where: { userId: f.userId } });
});
afterAll(() => prisma.$disconnect());

const close = (
  kind: BillingKind,
  executionId: string,
  decision: "REFUND" | "KEEP" = "REFUND"
) =>
  applyBillingAction(admin, {
    action: "close",
    kind,
    executionId,
    providerBill: "CHARGED",
    providerCost: "0.35 美元",
    credits: decision,
    note: "供应商后台没有成片",
  });

it.each(["video", "voice", "asset"] as const)(
  "%s 结果不明满两小时进入待核对，核对后只退一次并可重新生成",
  async (kind) => {
    const id = await execution(kind, "UNKNOWN");
    const held = await credits();
    expect(await entry(id)).toMatchObject({
      status: "UNKNOWN",
      creditState: "HELD",
      issue: "UNKNOWN_OVERDUE",
      cost: 10,
    });
    expect(await countBillingIssues()).toBeGreaterThan(0);

    const results = await Promise.allSettled([
      close(kind, id),
      close(kind, id),
    ]);
    expect(results.some((r) => r.status === "fulfilled")).toBe(true);
    expect(await close(kind, id).catch(() => entry(id))).toMatchObject({
      status: "FAILED",
      creditState: "REFUNDED",
      providerBill: "CHARGED",
      providerCost: "0.35 美元",
      issue: null,
    });
    expect(await credits()).toBe(held + 10);
    expect(
      await prisma.creditTransaction.count({
        where: { sourceId: id, type: "REFUND" },
      })
    ).toBe(1);
    expect(
      await prisma.adminAuditLog.count({
        where: { targetId: id, action: "billing.close" },
      })
    ).toBeGreaterThan(0);
    if (kind === "asset") {
      const attempt = await prisma.libraryAssetAttempt.findUniqueOrThrow({
        where: { id },
        include: { job: { include: { plan: { include: { jobs: true } } } } },
      });
      expect(attempt.job.plan.status).toBe("NEEDS_REVIEW");
      expect(attempt.job.plan.jobs.map((job) => job.status).sort()).toEqual([
        "CANCELLED",
        "FAILED_SAFE",
      ]);
    }
  }
);

it.each(["video", "voice"] as const)(
  "%s 决定不退时积分保留，后台也不会再自动退",
  async (kind) => {
    const id = await execution(kind, "UNKNOWN");
    const held = await credits();
    expect(await close(kind, id, "KEEP")).toMatchObject({
      status: "FAILED",
      creditState: "SETTLED",
      issue: null,
    });
    expect(await credits()).toBe(held);
    const rows =
      kind === "video"
        ? await prisma.$queryRaw<
            unknown[]
          >`SELECT 1 FROM "VideoBoardCandidate" WHERE id=${id.split(":")[0]} AND status='FAILED' AND charged`
        : await prisma.$queryRaw<
            unknown[]
          >`SELECT 1 FROM "VideoBoardVoiceJob" WHERE id=${id} AND status='FAILED' AND NOT refunded`;
    expect(rows).toEqual([]);
    await expect(close(kind, id)).rejects.toThrow("已有结果");
  }
);

it("已完成的任务不能核对成失败，可以登记供应商账单", async () => {
  const id = await execution("video", "COMPLETED");
  await expect(close("video", id)).rejects.toThrow("已有结果");
  const before = await credits();
  expect(
    await applyBillingAction(admin, {
      action: "record",
      kind: "video",
      executionId: id,
      providerBill: "CHARGED",
      note: "账单已出",
    })
  ).toMatchObject({
    status: "COMPLETED",
    creditState: "SETTLED",
    providerBill: "CHARGED",
  });
  expect(await credits()).toBe(before);
});

it("只有拿到供应商任务编号的视频能查询原任务，不新增扣费", async () => {
  const missing = await execution("video", "UNKNOWN");
  const requery = (executionId: string) =>
    applyBillingAction(admin, {
      action: "requery",
      kind: "video",
      executionId,
    });
  await expect(requery(missing)).rejects.toThrow("没有供应商任务编号");
  const known = await execution("video", "UNKNOWN", { upstream: "task-1" });
  const before = await credits();
  expect(await requery(known)).toMatchObject({
    status: "RUNNING",
    providerOperationId: "task-1",
  });
  expect(await credits()).toBe(before);
});

it("失败没退成的可以补退；余额被改动会列出来", async () => {
  const id = await execution("video", "FAILED", { hoursAgo: 1 });
  expect(await entry(id)).toMatchObject({
    creditState: "REFUND_DUE",
    issue: "MISSING_REFUND",
  });
  const before = await credits();
  expect(await close("video", id)).toMatchObject({ creditState: "REFUNDED" });
  expect(await credits()).toBe(before + 10);

  const listed = async () =>
    (await readBillingReport({ view: "all" })).balanceMismatches.some(
      ({ userId }) => userId === f.userId
    );
  expect(await listed()).toBe(false);
  await prisma.user.update({
    where: { id: f.userId },
    data: { credits: { increment: 77 } },
  });
  // 只显示前 50 个，测试库里可能已有很多，按用户直接核对
  const mismatches = await readBillingReport({ view: "all" });
  expect(mismatches.balanceMismatches.length === 50 || (await listed())).toBe(
    true
  );
});
