import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import { beforeAll, afterAll, expect, it } from "vitest";
import { prisma } from "@/lib/prisma";
import { refundCredits } from "@/lib/credits";
let userId: string;
beforeAll(async () => {
  userId = `asset-refund-${randomUUID()}`;
  await prisma.user.create({
    data: { id: userId, email: `${userId}@test.invalid`, credits: 10 },
  });
  const migration = await readFile(
    "prisma/migrations/20261204071000_asset_credit_idempotency/migration.sql",
    "utf8"
  );
  await prisma.$executeRawUnsafe(migration);
});
afterAll(async () => {
  await prisma.$disconnect();
});
it("资产退款依赖的部分唯一索引存在且覆盖REFUND及非空sourceId", async () => {
  const rows = await prisma.$queryRaw<
    Array<{ indexdef: string }>
  >`SELECT indexdef FROM pg_indexes WHERE schemaname=current_schema() AND tablename='CreditTransaction' AND indexname='CreditTransaction_idempotency_key'`;
  expect(rows).toHaveLength(1);
  expect(rows[0].indexdef).toContain("CREATE UNIQUE INDEX");
  expect(rows[0].indexdef).toContain("REFUND");
  expect(rows[0].indexdef).toContain('"sourceId" IS NOT NULL');
});
it("同一个attempt六并发退款只新增一条流水且余额只涨一次", async () => {
  const sourceId = `asset-attempt-${randomUUID()}`;
  await Promise.all(
    Array.from({ length: 6 }, () =>
      refundCredits({
        userId,
        sourceId,
        amount: 3,
        source: "asset-library:rejected",
      })
    )
  );
  expect(
    (await prisma.user.findUniqueOrThrow({ where: { id: userId } })).credits
  ).toBe(13);
  expect(
    await prisma.creditTransaction.count({
      where: { userId, sourceId, type: "REFUND" },
    })
  ).toBe(1);
  await refundCredits({
    userId,
    sourceId,
    amount: 3,
    source: "asset-library:rejected",
  });
  expect(
    (await prisma.user.findUniqueOrThrow({ where: { id: userId } })).credits
  ).toBe(13);
});
it("同一迁移重复应用幂等，不改既有退款记录", async () => {
  const prior = await prisma.creditTransaction.count({
    where: { userId, type: "REFUND" },
  });
  const migration = await readFile(
    "prisma/migrations/20261204071000_asset_credit_idempotency/migration.sql",
    "utf8"
  );
  await prisma.$executeRawUnsafe(migration);
  expect(
    await prisma.creditTransaction.count({ where: { userId, type: "REFUND" } })
  ).toBe(prior);
});
