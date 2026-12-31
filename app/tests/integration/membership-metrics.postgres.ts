import { randomUUID } from "node:crypto";
import { afterAll, beforeEach, expect, it } from "vitest";
import { fulfillPaidOrder, refundOrder } from "@/lib/orders";
import { prisma } from "@/lib/prisma";
import { expireSubscriptions } from "@/lib/subscription";
import { recordGenerationModel } from "@/services/generation/jobs/operation";
import { readProviderMetrics } from "@/services/provider-metrics";

let userId = "";
beforeEach(async () => {
  userId = randomUUID();
  await prisma.user.create({
    data: { id: userId, email: `${userId}@test.invalid`, credits: 0 },
  });
});
afterAll(() => prisma.$disconnect());

const buy = async () => {
  const orderNo = randomUUID();
  await prisma.order.create({
    data: {
      orderNo,
      userId,
      type: "SUBSCRIPTION",
      productId: "monthly",
      productName: "月度会员",
      amount: 99,
      credits: 1500,
    },
  });
  return orderNo;
};
const pay = (orderNo: string) =>
  fulfillPaidOrder({ orderNo, paymentMethod: "ALIPAY" });
const refund = (orderNo: string) =>
  refundOrder({
    orderNo,
    adminId: userId,
    reason: "测试退款",
    deductCredits: false,
  });
const memberships = () =>
  prisma.subscription.findMany({
    where: { userId },
    orderBy: { createdAt: "asc" },
  });

it("同一回调到达两次只建一条会员，退款只取消对应的那条", async () => {
  const [first, second] = [await buy(), await buy()];
  await Promise.all([pay(first), pay(first)]);
  expect(await memberships()).toHaveLength(1);
  await pay(second);
  expect((await refund(first)).subscription).toBe("cancelled");
  expect((await memberships()).map(({ status }) => status)).toEqual([
    "CANCELLED",
    "ACTIVE",
  ]);
  expect(
    (await prisma.user.findUniqueOrThrow({ where: { id: userId } })).credits
  ).toBe(3000);
});

it("历史订单没有会员编号时按到期时间匹配，不唯一就不改", async () => {
  const orderNo = await buy();
  await pay(orderNo);
  await prisma.order.update({
    where: { orderNo },
    data: { subscriptionId: null },
  });
  expect((await refund(orderNo)).subscription).toBe("cancelled");

  const other = await buy();
  await pay(other);
  const order = await prisma.order.update({
    where: { orderNo: other },
    data: { subscriptionId: null },
  });
  await prisma.subscription.create({
    data: {
      userId,
      planId: "monthly",
      planName: "月度会员",
      currentPeriodStart: new Date(),
      currentPeriodEnd: order.expiresAt!,
      creditsPerPeriod: 1500,
    },
  });
  expect((await refund(other)).subscription).toBe("manual");
  expect(
    (await memberships()).filter(({ status }) => status === "ACTIVE")
  ).toHaveLength(2);
});

it("到期处理重复执行结果相同，不动未到期的会员和积分", async () => {
  await pay(await buy());
  await pay(await buy());
  const [first] = await memberships();
  await prisma.subscription.update({
    where: { id: first.id },
    data: { currentPeriodEnd: new Date(Date.now() - 1000) },
  });
  await expireSubscriptions(prisma);
  await expireSubscriptions(prisma);
  expect((await memberships()).map(({ status }) => status)).toEqual([
    "EXPIRED",
    "ACTIVE",
  ]);
  expect(
    (await prisma.user.findUniqueOrThrow({ where: { id: userId } })).credits
  ).toBe(3000);
});

it("补写模型后计入本账号统计，不混入别人的和没有模型的任务", async () => {
  const task = (owner: string, input = {}) =>
    prisma.generationTask.create({
      data: {
        type: "IMAGE_GENERATE",
        status: "COMPLETED",
        input: { userId: owner, prompt: "原内容", ...input },
        startedAt: new Date(Date.now() - 4000),
        completedAt: new Date(),
      },
    });
  const { id } = await task(userId);
  await task(userId);
  await task(randomUUID(), { model: "image-x" });
  await recordGenerationModel(id, { model: "image-x", protocol: "openai" });
  expect(
    (await prisma.generationTask.findUniqueOrThrow({ where: { id } })).input
  ).toEqual({
    userId,
    prompt: "原内容",
    model: "image-x",
    protocol: "openai",
  });
  await prisma.generationTask.create({
    data: {
      type: "VIDEO_GENERATE",
      status: "FAILED",
      error: "请求超时",
      input: { userId, model: "video-x" },
    },
  });
  const { models } = await readProviderMetrics(userId, 30);
  expect(models).toHaveLength(2);
  expect(models).toEqual(
    expect.arrayContaining([
      expect.objectContaining({
        category: "IMAGE",
        model: "image-x",
        succeeded: 1,
        medianMs: 4000,
      }),
      expect.objectContaining({
        category: "VIDEO",
        failures: [{ reason: "timeout", count: 1 }],
      }),
    ])
  );
});
