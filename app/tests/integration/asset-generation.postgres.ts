import { randomUUID } from "node:crypto";
import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { beforeAll, beforeEach, afterAll, expect, it, vi } from "vitest";
import sharp from "sharp";
import { prisma } from "@/lib/prisma";
import { safeFetch, safeDownload } from "@/lib/url-guard";
import { stableHash } from "@/lib/short-video/hash";
import { requireAssetImageConfig } from "@/services/assets/generation";
import { compileAssetImageRequest } from "@/services/assets/generation-provider";
import {
  claimAssetJob,
  recoverAssetJobs,
  recordAssetAttemptActualSent,
  runOneAssetJob,
} from "@/services/assets/worker";
import {
  assetJson,
  confirmAssetPlan,
  createAsset,
  createAssetPlan,
  pauseAssetPlan,
  readAsset,
  readAssetPlan,
  reviseAsset,
} from "@/services/assets/store";
import type { AssetPlanRequest } from "@/lib/assets/types";
vi.mock("@/services/assets/generation", () => ({
  requireAssetImageConfig: vi.fn(),
}));
vi.mock("@/lib/url-guard", () => ({
  safeFetch: vi.fn(),
  safeDownload: vi.fn(),
}));
vi.mock("@/lib/system-config", () => ({
  getSystemConfigs: vi.fn(async () => ({
    COST_IMAGE_NORMAL: 1,
    COST_IMAGE_WITH_REF: 3,
  })),
}));
const config = {
  apiKey: "private-test",
  baseUrl: "https://images.invalid/v1",
  model: "gpt-image-1",
  protocol: "openai" as const,
};
let userId: string, png: Buffer;
beforeAll(async () => {
  process.env.UNIFIED_ASSETS_ENABLED = "true";
  process.env.ASSET_PRIVATE_MEDIA_DIR = await mkdtemp(
    path.join(tmpdir(), "asset-generation-db-")
  );
  png = await sharp({
    create: { width: 64, height: 64, channels: 3, background: "blue" },
  })
    .png()
    .toBuffer();
});
beforeEach(async () => {
  vi.clearAllMocks();
  userId = `asset-worker-${randomUUID()}`;
  await prisma.user.create({
    data: { id: userId, email: `${userId}@test.invalid`, credits: 100 },
  });
  vi.mocked(requireAssetImageConfig).mockResolvedValue(config);
  vi.mocked(safeFetch).mockImplementation(
    async () =>
      new Response(
        JSON.stringify({ data: [{ b64_json: png.toString("base64") }] }),
        {
          headers: {
            "content-type": "application/json",
            "x-request-id": "test-request",
          },
        }
      )
  );
});
afterAll(async () => {
  delete process.env.UNIFIED_ASSETS_ENABLED;
  await prisma.$disconnect();
});
async function queued(
  count = 1,
  kind: "character" | "location" | "prop" = "prop"
) {
  const asset = await createAsset(userId, {
    kind,
    name: `${kind}主参考`,
    definition: { description: "蓝色主参考" },
    operationId: randomUUID(),
  });
  const variant = asset.revision.variants[0];
  const compiled = compileAssetImageRequest({
    prompt: "测试主参考",
    aspectRatio: "1:1",
    references: [],
    config,
  });
  const request: AssetPlanRequest = {
    configId: "test-config",
    modelId: config.model,
    count,
    aspectRatio: "1:1",
    prompt: compiled.prompt,
    capability: compiled.capability,
    planned: [],
    compiled: [],
    compilerVersion: compiled.compilerVersion,
    compiledRequest: compiled,
    costPerCall: 1,
    maxCredits: count,
    estimatedCredits: count,
    target: "asset",
    revisionId: asset.currentRevisionId,
    parentSelections: [],
  };
  const plan = await createAssetPlan(userId, asset.id, {
    variantId: variant.id,
    expectedVersion: asset.version,
    request,
    maxCalls: count,
  });
  await confirmAssetPlan(userId, plan.id, {
    expectedVersion: plan.version,
    planHash: plan.planHash,
    idempotencyKey: randomUUID(),
  });
  return { asset, variant, plan };
}
it("人物/场景/道具分别执行真实worker合同，独立私有候选、三层回执、逐次积分", async () => {
  for (const kind of ["character", "location", "prop"] as const) {
    const { asset, plan } = await queued(1, kind);
    expect(await runOneAssetJob(userId)).toBe(true);
    const current = await readAsset(userId, asset.id);
    const media = current.revision.variants[0].media[0];
    expect(media.technicalStatus).toBe("valid");
    expect(current.revision.variants[0].selectedMediaId).toBeNull();
    const attempt = await prisma.libraryAssetAttempt.findFirstOrThrow({
      where: { job: { planId: plan.id } },
    });
    expect(attempt.status).toBe("COMMITTED");
    const stored = await prisma.libraryAssetMedia.findUniqueOrThrow({
      where: { id: attempt.outputMediaId! },
    });
    expect(stored.receipt).toMatchObject({
      planned: [],
      compiled: [],
      actualSent: [],
      accepted: null,
    });
    expect((await readAssetPlan(userId, plan.id)).status).toBe("COMPLETED");
  }
  expect(safeFetch).toHaveBeenCalledTimes(3);
  expect(
    (await prisma.user.findUniqueOrThrow({ where: { id: userId } })).credits
  ).toBe(97);
});
it("两个worker并发同用户只有一个领取并提交，不双扣", async () => {
  const { plan } = await queued(2);
  await Promise.all([runOneAssetJob(userId), runOneAssetJob(userId)]);
  const p = await readAssetPlan(userId, plan.id);
  expect(p.usedCalls).toBe(1);
  expect(safeFetch).toHaveBeenCalledTimes(1);
  expect(
    (await prisma.user.findUniqueOrThrow({ where: { id: userId } })).credits
  ).toBe(99);
});
it("网络不确定只记unknown与可能费用，后续不自动重发或启动下一候选", async () => {
  const { plan } = await queued(2);
  vi.mocked(safeFetch).mockRejectedValue(
    new Error("network lost private signed-url")
  );
  await runOneAssetJob(userId);
  await runOneAssetJob(userId);
  const p = await readAssetPlan(userId, plan.id);
  expect(p.status).toBe("UNKNOWN");
  expect(p.usedCalls).toBe(1);
  expect(safeFetch).toHaveBeenCalledTimes(1);
  expect(
    (await prisma.user.findUniqueOrThrow({ where: { id: userId } })).credits
  ).toBe(99);
  expect(JSON.stringify(p)).not.toContain("signed-url");
});
it("明确HTTP拒绝只提交一次并退还平台预占，不fallback", async () => {
  const { plan } = await queued();
  vi.mocked(safeFetch).mockResolvedValue(
    new Response("private provider body", { status: 404 })
  );
  await runOneAssetJob(userId);
  expect((await readAssetPlan(userId, plan.id)).status).toBe("NEEDS_REVIEW");
  expect(
    (await prisma.user.findUniqueOrThrow({ where: { id: userId } })).credits
  ).toBe(100);
  expect(safeFetch).toHaveBeenCalledTimes(1);
});
it("输出已保存但转存失败，租约恢复只下载不再生图", async () => {
  const { asset, plan } = await queued();
  vi.mocked(safeFetch).mockResolvedValue(
    new Response(
      JSON.stringify({ data: [{ url: "https://output.invalid/a.png" }] }),
      { headers: { "content-type": "application/json" } }
    )
  );
  vi.mocked(safeDownload).mockRejectedValueOnce(new Error("storage transient"));
  await runOneAssetJob(userId);
  let p = await readAssetPlan(userId, plan.id);
  expect(p.jobs[0].status).toBe("STORAGE_PENDING");
  vi.mocked(safeDownload).mockResolvedValue({
    status: 200,
    contentType: "image/png",
    buffer: png,
  });
  await prisma.libraryAssetJob.update({
    where: { id: p.jobs[0].id },
    data: { leaseUntil: new Date(0) },
  });
  await recoverAssetJobs(userId);
  p = await readAssetPlan(userId, plan.id);
  expect(p.jobs[0].status).toBe("COMPLETED");
  expect(
    (await readAsset(userId, asset.id)).revision.variants[0].media
  ).toHaveLength(1);
  expect(safeFetch).toHaveBeenCalledTimes(1);
  expect(safeDownload).toHaveBeenCalledTimes(2);
});
it("暂停在途调用的返回保存late候选，不选图不启动下一收费项", async () => {
  const { asset, plan } = await queued(2);
  let resolve!: (response: Response) => void;
  const deferred = new Promise<Response>((r) => {
    resolve = r;
  });
  vi.mocked(safeFetch).mockReturnValueOnce(deferred);
  const running = runOneAssetJob(userId);
  await vi.waitFor(() => expect(safeFetch).toHaveBeenCalledTimes(1));
  await pauseAssetPlan(userId, plan.id);
  resolve(
    new Response(
      JSON.stringify({ data: [{ b64_json: png.toString("base64") }] }),
      { headers: { "content-type": "application/json" } }
    )
  );
  await running;
  const p = await readAssetPlan(userId, plan.id);
  expect(p.status).toBe("PAUSED");
  expect(p.jobs[0].status).toBe("LATE_CANDIDATE");
  expect(p.jobs[1].status).toBe("CANCELLED");
  expect(
    (await readAsset(userId, asset.id)).revision.variants[0].selectedMediaId
  ).toBeNull();
  expect(safeFetch).toHaveBeenCalledTimes(1);
});
it("提交前设定变更可安全失败，不调用不扣费", async () => {
  const { asset, plan } = await queued();
  await reviseAsset(userId, asset.id, {
    name: asset.name,
    expectedVersion: asset.version,
    definition: { description: "新颜色" },
  });
  await runOneAssetJob(userId);
  expect((await readAssetPlan(userId, plan.id)).jobs[0].status).toBe(
    "FAILED_SAFE"
  );
  expect(safeFetch).not.toHaveBeenCalled();
  expect(
    (await prisma.user.findUniqueOrThrow({ where: { id: userId } })).credits
  ).toBe(100);
});
it("意图后worker崩溃恢复为unknown，未发新请求也不丢旧凭证", async () => {
  const { plan } = await queued();
  const job = await claimAssetJob(userId);
  expect(job).not.toBeNull();
  await prisma.libraryAssetAttempt.create({
    data: {
      jobId: job!.id,
      number: 1,
      status: "SUBMITTING",
      fence: job!.fence,
      inputHash: stableHash({}),
      configId: "test",
      model: "test",
      submissionIntentAt: new Date(),
    },
  });
  await prisma.libraryAssetJob.update({
    where: { id: job!.id },
    data: { status: "SUBMITTING", leaseUntil: new Date(0) },
  });
  await recoverAssetJobs(userId);
  expect((await readAssetPlan(userId, plan.id)).status).toBe("UNKNOWN");
  expect(safeFetch).not.toHaveBeenCalled();
});

it("claimed未提交崩溃可重领；paused未提交崩溃只取消", async () => {
  const { plan } = await queued();
  const first = await claimAssetJob(userId);
  await prisma.libraryAssetJob.update({
    where: { id: first!.id },
    data: { leaseUntil: new Date(0) },
  });
  await recoverAssetJobs(userId);
  expect((await readAssetPlan(userId, plan.id)).jobs[0].status).toBe("QUEUED");
  const second = await claimAssetJob(userId);
  expect(second!.fence).toBe(first!.fence + 1);
  await pauseAssetPlan(userId, plan.id);
  await prisma.libraryAssetJob.update({
    where: { id: second!.id },
    data: { leaseUntil: new Date(0) },
  });
  await recoverAssetJobs(userId);
  expect((await readAssetPlan(userId, plan.id)).jobs[0].status).toBe(
    "CANCELLED"
  );
  expect(safeFetch).not.toHaveBeenCalled();
});
it("已保存inline响应worker重启后仅提交候选，既无外发也无重复扣费", async () => {
  const { asset } = await queued();
  const job = await claimAssetJob(userId);
  await prisma.libraryAssetAttempt.create({
    data: {
      jobId: job!.id,
      number: 1,
      status: "RESPONSE_SAVED",
      fence: job!.fence,
      inputHash: stableHash({}),
      configId: "test",
      model: "test",
      submissionIntentAt: new Date(),
      responseSavedAt: new Date(),
      response: {
        output: `data:image/png;base64,${png.toString("base64")}`,
        receipt: { actualSent: [], accepted: null },
      },
    },
  });
  await prisma.libraryAssetJob.update({
    where: { id: job!.id },
    data: { status: "RESPONSE_SAVED", leaseUntil: new Date(0) },
  });
  await recoverAssetJobs(userId);
  expect(
    (await readAsset(userId, asset.id)).revision.variants[0].media
  ).toHaveLength(1);
  expect(safeFetch).not.toHaveBeenCalled();
  expect(
    (await prisma.user.findUniqueOrThrow({ where: { id: userId } })).credits
  ).toBe(100);
});
it("实际提交清单不符或重复提交被阻止，已提交回执不重复发出", async () => {
  const { plan } = await queued();
  const job = await claimAssetJob(userId);
  const attempt = await prisma.libraryAssetAttempt.create({
    data: {
      jobId: job!.id,
      number: 1,
      status: "SUBMITTING",
      fence: job!.fence,
      inputHash: stableHash({}),
      configId: "test",
      model: "test",
      submissionIntentAt: new Date(),
    },
  });
  await prisma.libraryAssetJob.update({
    where: { id: job!.id },
    data: { status: "SUBMITTING" },
  });
  await recordAssetAttemptActualSent(
    attempt.id,
    job!.id,
    job!.leaseToken!,
    job!.fence,
    []
  );
  await expect(
    recordAssetAttemptActualSent(
      attempt.id,
      job!.id,
      job!.leaseToken!,
      job!.fence,
      []
    )
  ).rejects.toThrow("禁止再次");
  expect(safeFetch).not.toHaveBeenCalled();
  await pauseAssetPlan(userId, plan.id);
});
it("计划预算耗尽、价格不符与全局关闭均不外发", async () => {
  const { plan } = await queued();
  await prisma.libraryAssetPlan.update({
    where: { id: plan.id },
    data: { usedCalls: 1 },
  });
  await runOneAssetJob(userId);
  expect(safeFetch).not.toHaveBeenCalled();
  expect((await readAssetPlan(userId, plan.id)).jobs[0].status).toBe(
    "FAILED_SAFE"
  );
  const next = await queued();
  await prisma.libraryAssetPlan.update({
    where: { id: next.plan.id },
    data: {
      request: assetJson({
        ...next.plan.request,
        costPerCall: 2,
        maxCredits: 2,
        estimatedCredits: 2,
      }),
    },
  });
  await runOneAssetJob(userId);
  expect(safeFetch).not.toHaveBeenCalled();
  process.env.UNIFIED_ASSETS_ENABLED = "false";
  expect(await runOneAssetJob(userId)).toBe(false);
  process.env.UNIFIED_ASSETS_ENABLED = "true";
});
