import {
  afterAll,
  afterEach,
  beforeAll,
  describe,
  expect,
  it,
  vi,
} from "vitest";
import { randomUUID } from "node:crypto";
import { mkdir, rm, writeFile, readFile } from "node:fs/promises";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
vi.hoisted(() => {
  process.env.LOCAL_STORAGE_DIR = `/tmp/comic-package-pg-${process.pid}`;
  process.env.LOCAL_STORAGE_URL_PREFIX = "/uploads";
  delete process.env.R2_ENDPOINT;
  delete process.env.R2_ACCESS_KEY_ID;
  delete process.env.R2_SECRET_ACCESS_KEY;
});
import { persistArtifact } from "@/services/short-video/artifacts";
import {
  ensureAutomationPackage,
  automationPackageDownload,
} from "@/services/short-video/automation-package";
import type { ShortVideoConnector } from "@/services/short-video/connectors/contracts";
const registry = vi.hoisted(() => ({ list: [] as ShortVideoConnector[] }));
vi.mock("@/services/short-video/connectors", async (original) => ({
  ...(await original<typeof import("@/services/short-video/connectors")>()),
  productionConnectors: registry.list,
}));
import { prisma } from "@/lib/prisma";
import {
  createAutomation,
  controlAutomation,
  listAutomations,
  readAutomation,
  updateAutomation,
} from "@/services/short-video/automations";
import { sweepAutomations } from "@/services/short-video/automation-runner";
import { automationAllowed } from "@/services/short-video/automation-access";
import { automationConfig } from "../fixtures/short-video-automation";
import { createAccount } from "@/services/short-video/accounts";
import { listTemplates, json } from "@/services/short-video/store";
import { encrypt } from "@/lib/encryption";
import { script } from "../fixtures/short-video";
import { directedScript } from "../fixtures/short-video-directed";
import { localDay } from "@/lib/short-video/automation";
import { insertScript } from "@/services/short-video/scripts";
import { operationId } from "@/services/short-video/automation-helpers";
import { controlRun } from "@/services/short-video/runs";
import { PlanZ, priceState } from "@/services/short-video/plans";
import { driveRun } from "@/services/short-video/worker";
import { acquireRunLease } from "@/services/short-video/leases";
import { chatCompletion } from "@/services/ai";
vi.mock("@/services/ai", () => ({
  chatCompletion: vi.fn(),
  synthesizeSpeech: vi.fn(),
}));

const auth = vi.hoisted(() => ({ session: vi.fn() }));
vi.mock("@/lib/auth", () => ({ auth: auth.session }));
vi.mock("@/lib/rate-limit", () => ({
  rateLimiters: { default: async () => ({ success: true }) },
  rateLimitHeaders: () => ({}),
}));
import { GET, POST } from "@/app/api/short-videos/[...path]/route";
import { NextRequest } from "next/server";
const userId = `auto-test-${randomUUID()}`;
const otherId = `${userId}-other`;
const providers: string[] = [];
let config = { ...automationConfig };
beforeAll(async () => {
  await mkdir(process.env.LOCAL_STORAGE_DIR!, { recursive: true });
  await promisify(execFile)("ffmpeg", [
    "-y",
    "-v",
    "error",
    "-f",
    "lavfi",
    "-i",
    "color=c=blue:s=64x96:d=15:r=5",
    "-c:v",
    "libx264",
    "-threads",
    "1",
    "-pix_fmt",
    "yuv420p",
    `${process.env.LOCAL_STORAGE_DIR}/source.mp4`,
  ]);
  process.env.ENCRYPTION_KEY = "0".repeat(64);
  process.env.SHORT_VIDEO_ENABLED = "true";
  process.env.SHORT_VIDEO_AUTOMATION_ENABLED = "true";
  process.env.SHORT_VIDEO_AUTO_SUBMIT_ENABLED = "true";
  for (const id of [userId, otherId])
    await prisma.user.create({
      data: { id, email: `${id}@example.test`, role: "ADMIN", credits: 10000 },
    });
  for (const category of ["LLM", "IMAGE"] as const) {
    const p = await prisma.aIProvider.create({
      data: {
        name: category,
        slug: `${userId}-${category}`,
        category,
        baseUrl: "https://invalid.example.test",
        isActive: true,
        models: [],
      },
    });
    providers.push(p.id);
    const key = encrypt("test-key");
    const c = await prisma.userAIConfig.create({
      data: {
        userId,
        providerId: p.id,
        selectedModel: "test-model",
        isEnabled: true,
        apiKey: key.encrypted,
        apiKeyIv: key.iv,
      },
    });
    config = {
      ...config,
      [category === "LLM" ? "llmConfigId" : "imageConfigId"]: c.id,
    };
  }
  const account = await createAccount(userId, {
    requestId: randomUUID(),
    platform: "DOUYIN",
    displayName: "隔离人工账号",
    mode: "MANUAL",
  });
  const templates = await listTemplates(userId, {});
  config = {
    ...config,
    accountId: account.id,
    templateId: templates.items[0].id,
    allowPaidCalls: true,
  };
});
afterAll(async () => {
  // 只清理本测试拥有的记录；保留其他隔离测试及生产数据。
  const ids = [userId, otherId];
  await prisma.svPublicationEvent.deleteMany({
    where: { userId: { in: ids } },
  });
  await prisma.svPublication.deleteMany({ where: { userId: { in: ids } } });
  await prisma.svVideo.updateMany({
    where: { userId: { in: ids } },
    data: { currentArtifactId: null },
  });
  await prisma.svArtifact.deleteMany({ where: { userId: { in: ids } } });
  await prisma.svRequestReceipt.deleteMany({ where: { userId: { in: ids } } });
  await prisma.svAutomationItem.deleteMany({
    where: { automation: { userId: { in: ids } } },
  });
  await prisma.svAutomationDay.deleteMany({
    where: { automation: { userId: { in: ids } } },
  });
  await prisma.svRunStep.deleteMany({ where: { userId: { in: ids } } });
  await prisma.svRun.deleteMany({ where: { userId: { in: ids } } });
  await prisma.svVideo.updateMany({
    where: { userId: { in: ids } },
    data: { currentScriptVersionId: null },
  });
  await prisma.svScriptVersion.deleteMany({ where: { userId: { in: ids } } });
  await prisma.svVideoSource.deleteMany({ where: { userId: { in: ids } } });
  await prisma.svVideo.deleteMany({ where: { userId: { in: ids } } });
  await prisma.scene.deleteMany({
    where: { project: { userId: { in: ids } } },
  });
  await prisma.project.deleteMany({ where: { userId: { in: ids } } });
  await prisma.svDiscoveryJob.deleteMany({ where: { userId: { in: ids } } });
  await prisma.svAutomation.deleteMany({ where: { userId: { in: ids } } });
  await prisma.svSource.deleteMany({ where: { userId: { in: ids } } });
  await prisma.svTemplate.deleteMany({ where: { userId: { in: ids } } });
  await prisma.svAccount.deleteMany({ where: { userId: { in: ids } } });
  await prisma.userAIConfig.deleteMany({ where: { userId: { in: ids } } });
  await prisma.aIProvider.deleteMany({ where: { id: { in: providers } } });
  await prisma.user.deleteMany({ where: { id: { in: ids } } });
  await prisma.$disconnect();
  await rm(process.env.LOCAL_STORAGE_DIR!, { recursive: true, force: true });
});
afterEach(async () => {
  registry.list.length = 0;
  await prisma.svAccount.updateMany({
    where: { userId },
    data: { status: "MANUAL", connectorId: null },
  });
  await prisma.svAutomation.updateMany({
    where: { userId },
    data: { enabled: false },
  });
});
async function task(patch = {}) {
  return createAutomation(userId, {
    requestId: randomUUID(),
    config: { ...config, ...patch },
  });
}
async function act(id: string, version: number, action: string) {
  return controlAutomation(userId, id, {
    requestId: randomUUID(),
    expectedVersion: version,
    action,
  });
}
async function searched(patch = {}, count = 1, reportPatch = {}) {
  const a = await task(patch);
  const enabled = await act(a.id, 1, "enable");
  await act(a.id, enabled.version, "run_now");
  await sweepAutomations();
  const day = await prisma.svAutomationDay.findFirstOrThrow({
    where: { automationId: a.id },
  });
  const topics = Array.from({ length: count }, (_, i) => ({
    id: `topic-${i}`,
    platform: "DOUYIN",
    title: `猫咪打工${i}`,
    url: `https://www.douyin.com/video/${i + 100}`,
    sourceName: "测试公开榜",
    sourceUrl: "https://www.douyin.com/hot",
    evidenceKind: "PUBLIC_BOARD",
    rank: i + 1,
    heat: null,
    heatLabel: null,
    fetchedAt: new Date().toISOString(),
    snapshotAt: null,
    publishedAt: null,
    timeBasis: "UNKNOWN",
    snippet: "测试话题",
  }));
  await prisma.svDiscoveryJob.update({
    where: { id: day.discoveryId! },
    data: {
      status: "COMPLETED",
      resultSourceIds: json({
        schemaVersion: 1,
        query: config.query,
        style: config.style,
        generatedAt: new Date().toISOString(),
        summary: "测试简报",
        sources: [],
        topics,
        ideas: topics.map((t, i) => ({
          id: `idea-${i}`,
          topicId: t.id,
          title: `原创猫咪${i}`,
          category: "WORK",
          outline: "反差打工",
          rationale: "原创",
          firstFrame: "水豚打工",
          difficulty: "低",
          durationSec: 15,
          script,
        })),
        recommendation: null,
        notes: [],
        ...reportPatch,
      }),
    },
  });
  await sweepAutomations();
  return { task: a, dayId: day.id };
}
async function firstItem(dayId: string) {
  return prisma.svAutomationItem.findFirstOrThrow({
    where: { dayId },
    orderBy: { slot: "asc" },
  });
}
async function scriptComplete(dayId: string) {
  await sweepAutomations(); // 保存来源与初始草案
  await sweepAutomations(); // 创建脚本计划
  await sweepAutomations(); // 确认原脚本计划
  const item = await firstItem(dayId);
  await prisma.$transaction(async (tx) => {
    const version = await insertScript(
      tx,
      userId,
      item.videoId!,
      script,
      { runId: item.scriptRunId },
      "MODEL"
    );
    await tx.svRun.update({
      where: { id: item.scriptRunId! },
      data: { status: "COMPLETED", scriptVersionId: version.id },
    });
    await tx.svRunStep.updateMany({
      where: { runId: item.scriptRunId! },
      data: { status: "COMPLETED" },
    });
  });
  return item;
}
async function renderComplete(dayId: string) {
  await scriptComplete(dayId);
  await sweepAutomations(); // 分配预算与渲染计划
  const item = await firstItem(dayId);
  const run = await prisma.svRun.findUniqueOrThrow({
    where: { id: item.renderRunId! },
  });
  await controlRun(userId, run.id, {
    requestId: operationId(item.id, `confirm:${run.id}`),
    expectedVersion: run.version,
    action: "confirm",
    planHash: run.planHash,
  });
  const a = await persistArtifact(
    userId,
    item.videoId!,
    `${process.env.LOCAL_STORAGE_DIR}/source.mp4`,
    "VIDEO",
    { runId: run.id }
  );
  await prisma.$transaction(async (tx) => {
    await tx.svVideo.update({
      where: { id: item.videoId! },
      data: { currentArtifactId: a.id },
    });
    await tx.svRun.update({
      where: { id: run.id },
      data: { status: "COMPLETED" },
    });
    await tx.svRunStep.updateMany({
      where: { runId: run.id },
      data: { status: "COMPLETED" },
    });
  });
  return item;
}
describe("每日自动运营持久化", () => {
  it("默认暂停，创建收据幂等，拒绝跨用户及版本覆盖", async () => {
    const input = { requestId: randomUUID(), config };
    const a = await createAutomation(userId, input);
    expect(a.enabled).toBe(false);
    expect((await createAutomation(userId, input)).id).toBe(a.id);
    await expect(
      controlAutomation(otherId, a.id, {
        requestId: randomUUID(),
        expectedVersion: 1,
        action: "enable",
      })
    ).rejects.toMatchObject({ code: "NOT_FOUND" });
    await expect(act(a.id, 99, "enable")).rejects.toMatchObject({
      status: 409,
    });
    expect((await listAutomations(otherId)).items).toEqual([]);
    await expect(
      updateAutomation(otherId, a.id, {
        requestId: randomUUID(),
        expectedVersion: 1,
        config,
      })
    ).rejects.toMatchObject({ code: "NOT_FOUND" });
  });
  it("未同意持续费用或全局开关关闭时不允许启用", async () => {
    const a = await task({ allowPaidCalls: false });
    await expect(act(a.id, 1, "enable")).rejects.toMatchObject({
      code: "AUTOMATION_CONSENT_REQUIRED",
    });
    process.env.SHORT_VIDEO_AUTOMATION_ENABLED = "false";
    expect(await automationAllowed(a.id)).toBe(false);
    await expect(act(a.id, 1, "enable")).rejects.toMatchObject({
      code: "AUTOMATION_DISABLED",
    });
    process.env.SHORT_VIDEO_AUTOMATION_ENABLED = "true";
  });
  it("并发立即执行与worker重复扫描每天只建一个批次和搜索；暂停阻止后续副作用", async () => {
    const a = await task();
    const enabled = await act(a.id, 1, "enable");
    const input = {
      requestId: randomUUID(),
      expectedVersion: enabled.version,
      action: "run_now",
    };
    await Promise.all([
      controlAutomation(userId, a.id, input),
      controlAutomation(userId, a.id, input),
    ]);
    const now = new Date();
    await Promise.all([sweepAutomations(now), sweepAutomations(now)]);
    await sweepAutomations(now);
    const days = await prisma.svAutomationDay.findMany({
      where: { automationId: a.id },
    });
    expect(days).toHaveLength(1);
    expect(
      await prisma.svDiscoveryJob.count({ where: { automationId: a.id } })
    ).toBe(1);
    expect(await automationAllowed(a.id)).toBe(true);
    const current = await prisma.svAutomation.findUniqueOrThrow({
      where: { id: a.id },
    });
    await act(a.id, current.version, "pause");
    expect(await automationAllowed(a.id)).toBe(false);
    await sweepAutomations(now);
    expect(
      await prisma.svAutomationItem.count({ where: { automationId: a.id } })
    ).toBe(0);
  });
  it("免费公开搜索无结果时明确失败，无脚本或生成调用", async () => {
    const a = await task();
    const enabled = await act(a.id, 1, "enable");
    await act(a.id, enabled.version, "run_now");
    await sweepAutomations();
    const day = await prisma.svAutomationDay.findFirstOrThrow({
      where: { automationId: a.id },
    });
    await prisma.svDiscoveryJob.update({
      where: { id: day.discoveryId! },
      data: {
        status: "COMPLETED",
        resultSourceIds: json({
          schemaVersion: 1,
          query: config.query,
          style: config.style,
          generatedAt: new Date().toISOString(),
          summary: "无结果",
          sources: [],
          topics: [],
          ideas: [],
          recommendation: null,
          notes: [],
        }),
      },
    });
    await sweepAutomations();
    expect(
      (
        await prisma.svAutomationDay.findUniqueOrThrow({
          where: { id: day.id },
        })
      ).errorCode
    ).toBe("NO_FRESH_IDEAS");
    expect(await prisma.svRun.count({ where: { automationId: a.id } })).toBe(0);
  });
  it("API要求登录和同源，返回个人任务与能力而不泄露内部租约", async () => {
    auth.session.mockResolvedValue(null);
    const ctx = { params: Promise.resolve({ path: ["automations"] }) };
    expect(
      (
        await GET(
          new NextRequest("http://localhost/api/short-videos/automations"),
          ctx
        )
      ).status
    ).toBe(401);
    auth.session.mockResolvedValue({ user: { id: userId } });
    expect(
      (
        await POST(
          new NextRequest("http://localhost/api/short-videos/automations", {
            method: "POST",
            headers: {
              "content-type": "application/json",
              origin: "https://evil.example",
            },
            body: JSON.stringify({ requestId: randomUUID(), config }),
          }),
          ctx
        )
      ).status
    ).toBe(403);
    const r = await GET(
      new NextRequest("http://localhost/api/short-videos/automations"),
      ctx
    );
    expect(r.status).toBe(200);
    const body = await r.json();
    expect(body.items.length).toBeGreaterThan(0);
    expect(JSON.stringify(body)).not.toContain("leaseToken");
  });
  it("逐阶段持久化下载包，重复扫描不重复创建计划或投稿", async () => {
    const { dayId } = await searched();
    const item = await renderComplete(dayId);
    await sweepAutomations();
    await sweepAutomations();
    const saved = await firstItem(dayId);
    expect(saved.status).toBe("PACKAGE_READY");
    expect(saved.publicationId).toBeNull();
    expect(
      (await prisma.svAutomationDay.findUniqueOrThrow({ where: { id: dayId } }))
        .status
    ).toBe("COMPLETED");
    expect(
      await prisma.svRun.count({ where: { videoId: item.videoId! } })
    ).toBe(2);
    expect(
      await prisma.svPublication.count({ where: { videoId: item.videoId! } })
    ).toBe(0);
    const render = await prisma.svRun.findUniqueOrThrow({
      where: { id: item.renderRunId! },
    });
    expect(
      (await prisma.svAutomationDay.findUniqueOrThrow({ where: { id: dayId } }))
        .allocatedCredits
    ).toBe(PlanZ.parse(render.plan).upperBoundCredits);
  });
  it("无账号即可生成完整ZIP；旧AUTO配置也不投稿，重复打包复用原文件", async () => {
    const { dayId, task: a } = await searched({
      accountId: null,
      publishMode: "AUTO",
    });
    await renderComplete(dayId);
    await sweepAutomations();
    await sweepAutomations();
    const item = await firstItem(dayId);
    expect(item.status).toBe("PACKAGE_READY");
    const pkg = await ensureAutomationPackage(userId, item.id);
    expect((await ensureAutomationPackage(userId, item.id)).id).toBe(pkg.id);
    expect(
      await prisma.svArtifact.count({
        where: { videoId: item.videoId!, kind: "PACKAGE" },
      })
    ).toBe(1);
    expect(
      await prisma.svPublication.count({ where: { automationId: a.id } })
    ).toBe(0);
    const ctx = {
      params: Promise.resolve({
        path: ["automations", a.id, "items", item.id, "package"],
      }),
    };
    const request = () =>
      new NextRequest(
        `http://localhost/api/short-videos/automations/${a.id}/items/${item.id}/package`
      );
    auth.session.mockResolvedValue(null);
    expect((await GET(request(), ctx)).status).toBe(401);
    auth.session.mockResolvedValue({ user: { id: otherId } });
    expect((await GET(request(), ctx)).status).toBe(404);
    auth.session.mockResolvedValue({ user: { id: userId } });
    const response = await GET(request(), ctx);
    expect(response.status).toBe(200);
    expect(response.headers.get("content-type")).toBe("application/zip");
    expect(response.headers.get("cache-control")).toContain("no-store");
    const stream = response.body!;
    const zip = `${process.env.LOCAL_STORAGE_DIR}/download.zip`;
    await writeFile(zip, Buffer.from(await new Response(stream).arrayBuffer()));
    const { stdout } = await promisify(execFile)("unzip", ["-Z1", zip]);
    for (const file of [
      "video.mp4",
      "cover.jpg",
      "caption.txt",
      "script.json",
      "script.txt",
      "subtitles.txt",
      "sources.json",
      "manifest.json",
      "README.txt",
    ])
      expect(stdout.split("\n")).toContain(file);
    const manifest = JSON.parse(
      (await promisify(execFile)("unzip", ["-p", zip, "manifest.json"])).stdout
    );
    expect(manifest.delivery).toBe("DOWNLOAD_PACKAGE");
    expect(manifest).not.toHaveProperty("accountId");
    expect(
      (await promisify(execFile)("unzip", ["-p", zip, "caption.txt"])).stdout
    ).toContain(script.suggestedCaption);
    await expect(
      automationPackageDownload(otherId, a.id, item.id)
    ).rejects.toMatchObject({ code: "NOT_FOUND" });
    await expect(
      automationPackageDownload(userId, "wrong-task", item.id)
    ).rejects.toMatchObject({ code: "NOT_FOUND" });
    const row = await prisma.svArtifact.findUniqueOrThrow({
      where: { id: pkg.id },
    });
    const file = `${process.env.LOCAL_STORAGE_DIR}/${row.storageKey}`;
    const original = await readFile(file);
    await writeFile(file, Buffer.from("broken"));
    await expect(
      automationPackageDownload(userId, a.id, item.id)
    ).rejects.toMatchObject({ code: "PACKAGE_CHANGED" });
    await writeFile(file, original);
  });
  it("未完成或成片摘要被破坏时不能产生就绪包，恢复只打包原成片", async () => {
    const { dayId, task: a } = await searched({
      accountId: null,
      publishMode: "PACKAGE",
    });
    const early = await firstItem(dayId);
    await expect(
      automationPackageDownload(userId, a.id, early.id)
    ).rejects.toMatchObject({ code: "PACKAGE_NOT_READY" });
    const item = await renderComplete(dayId);
    const artifact = await prisma.svArtifact.findFirstOrThrow({
      where: { runId: item.renderRunId!, kind: "VIDEO" },
    });
    await prisma.svArtifact.update({
      where: { id: artifact.id },
      data: { sha256: "0".repeat(64) },
    });
    await sweepAutomations();
    expect((await firstItem(dayId)).errorCode).toBe("MEDIA_CHANGED");
    expect(
      await prisma.svArtifact.count({
        where: { videoId: item.videoId!, kind: "PACKAGE" },
      })
    ).toBe(0);
    await prisma.svArtifact.update({
      where: { id: artifact.id },
      data: { sha256: artifact.sha256 },
    });
    const [one, two] = await Promise.all([
      ensureAutomationPackage(userId, item.id),
      ensureAutomationPackage(userId, item.id),
    ]);
    expect(one.id).toBe(two.id);
    expect(
      await prisma.svArtifact.count({
        where: { videoId: item.videoId!, kind: "PACKAGE" },
      })
    ).toBe(1);
    expect(
      await prisma.svRun.count({ where: { videoId: item.videoId! } })
    ).toBe(2);
  });
  it("旧待审核批次恢复为打包，不创建新生成计划或平台草稿", async () => {
    const { dayId, task: a } = await searched({
      accountId: null,
      publishMode: "PACKAGE",
    });
    const item = await renderComplete(dayId);
    await prisma.svAutomationItem.update({
      where: { id: item.id },
      data: { status: "AWAITING_REVIEW" },
    });
    await prisma.svAutomationDay.update({
      where: { id: dayId },
      data: { status: "AWAITING_REVIEW" },
    });
    const fresh = await prisma.svAutomation.findUniqueOrThrow({
      where: { id: a.id },
    });
    await act(a.id, fresh.version, "run_now");
    await sweepAutomations();
    await sweepAutomations();
    expect((await firstItem(dayId)).status).toBe("PACKAGE_READY");
    expect(
      await prisma.svRun.count({ where: { videoId: item.videoId! } })
    ).toBe(2);
    expect(
      await prisma.svPublication.count({ where: { videoId: item.videoId! } })
    ).toBe(0);
  });
  it("预算不足时保留脚本，不确认渲染也不重复消耗预算", async () => {
    const { dayId } = await searched({ dailyMaxCredits: 1 });
    const item = await scriptComplete(dayId);
    await sweepAutomations();
    await sweepAutomations();
    expect((await firstItem(dayId)).errorCode).toBe("BUDGET_EXCEEDED");
    expect(
      await prisma.svRun.count({
        where: { videoId: item.videoId!, kind: "RENDER" },
      })
    ).toBe(0);
    expect(
      (await prisma.svAutomationDay.findUniqueOrThrow({ where: { id: dayId } }))
        .allocatedCredits
    ).toBe(0);
  });
  it("跨日期不继续旧批次，暂停后的queued计划不能继续产生副作用", async () => {
    const { task: a, dayId } = await searched();
    await sweepAutomations();
    await sweepAutomations();
    await sweepAutomations();
    const item = await firstItem(dayId);
    expect(
      await automationAllowed(a.id, prisma, { runId: item.scriptRunId! })
    ).toBe(true);
    const tomorrow = new Date(Date.now() + 86400000);
    expect(
      await automationAllowed(
        a.id,
        prisma,
        { runId: item.scriptRunId! },
        tomorrow
      )
    ).toBe(false);
    await prisma.svAutomationDay.update({
      where: { id: dayId },
      data: {
        localDate: localDay(new Date(Date.now() - 86400000), config.timeZone),
      },
    });
    await sweepAutomations();
    expect(
      (await prisma.svAutomationDay.findUniqueOrThrow({ where: { id: dayId } }))
        .errorCode
    ).toBe("DAY_EXPIRED");
  });
  it("修改设置只更新后续快照，原批次仍保留同一配置和凭证", async () => {
    const { task: a, dayId } = await searched();
    let current = await prisma.svAutomation.findUniqueOrThrow({
      where: { id: a.id },
    });
    current = await act(a.id, current.version, "pause");
    const updated = await updateAutomation(userId, a.id, {
      requestId: randomUUID(),
      expectedVersion: current.version,
      config: { ...config, dailyMaxCredits: 200 },
    });
    expect(updated.config).toMatchObject({ dailyMaxCredits: 200 });
    expect(
      (await prisma.svAutomationDay.findUniqueOrThrow({ where: { id: dayId } }))
        .config
    ).toMatchObject({ dailyMaxCredits: 100 });
  });
  it("两条作品共享每天预算，第一条用完后第二条不再调用脚本或渲染", async () => {
    const price = await priceState("motion");
    const { dayId } = await searched(
      { videosPerDay: 2, dailyMaxCredits: price.image },
      2
    );
    await renderComplete(dayId);
    await sweepAutomations();
    await sweepAutomations();
    await sweepAutomations();
    const items = await prisma.svAutomationItem.findMany({
      where: { dayId },
      orderBy: { slot: "asc" },
    });
    expect(items[0].status).toBe("PACKAGE_READY");
    expect(items[1].errorCode).toBe("BUDGET_EXCEEDED");
    expect(items[1].scriptRunId).toBeNull();
    expect(
      (await prisma.svAutomationDay.findUniqueOrThrow({ where: { id: dayId } }))
        .allocatedCredits
    ).toBe(price.image);
  });
  it("只有带引用的联网搜索结果时也能进入原创脚本制作", async () => {
    const { dayId } = await searched({}, 0, {
      ai: {
        answer: "推荐原创改编：猫咪打工时把闹钟请假了。来源仅为灵感。",
        responseId: "isolated-response",
        model: "test-search",
        retrievedAt: new Date().toISOString(),
        toolCalls: 1,
        sources: [{ title: "猫咪打工", url: "https://example.test/cat" }],
        usage: { inputTokens: 10, outputTokens: 20, totalTokens: 30 },
      },
    });
    expect((await firstItem(dayId)).ideaId).toBe("ai-recommendation");
    await sweepAutomations();
    await sweepAutomations();
    const item = await firstItem(dayId);
    expect(item.videoId).toBeTruthy();
    expect(item.scriptRunId).toBeTruthy();
    expect(
      (await prisma.svVideo.findUniqueOrThrow({ where: { id: item.videoId! } }))
        .brief
    ).toContain("AI热点简报");
  });
  it("暂停queued脚本在worker提交前生效，恢复后只调用一次原模型", async () => {
    const { task: a, dayId } = await searched();
    await sweepAutomations();
    await sweepAutomations();
    await sweepAutomations();
    const item = await firstItem(dayId);
    const lease = await acquireRunLease(
      item.scriptRunId!,
      randomUUID(),
      "automation-test"
    );
    expect(lease).toBeTruthy();
    let current = await prisma.svAutomation.findUniqueOrThrow({
      where: { id: a.id },
    });
    current = await act(a.id, current.version, "pause");
    vi.mocked(chatCompletion)
      .mockClear()
      .mockResolvedValue(
        JSON.stringify({
          ...directedScript,
          shots: directedScript.shots.map((shot) => ({
            ...shot,
            dialogue: "",
            narration: "",
            subtitle: "关键帧反差",
          })),
          memeDirection: {
            mode: "ORIGINAL_INSPIRED",
            sourceClaim: "UNVERIFIED",
            mechanism: "仅为测试的原创画面递进规则",
            anchorShots: [
              {
                anchorId: "a",
                shotKeys: ["s1"],
                visibleCue: "第1个静态关键帧",
              },
              {
                anchorId: "b",
                shotKeys: ["s2"],
                visibleCue: "第2个静态关键帧",
              },
            ],
            originalTwist: "本片原创反转",
          },
        })
      );
    await driveRun(lease!);
    expect(chatCompletion).not.toHaveBeenCalled();
    await act(a.id, current.version, "enable");
    await driveRun(lease!);
    await driveRun(lease!);
    expect(chatCompletion).toHaveBeenCalledTimes(1);
    expect(
      (
        await prisma.svRun.findUniqueOrThrow({
          where: { id: item.scriptRunId! },
        })
      ).status
    ).toBe("COMPLETED");
  });
  it("新动态漫脚本质量拒绝为确定失败且保留输出，不进入UNKNOWN或开始生图", async () => {
    const { dayId } = await searched();
    await sweepAutomations();
    await sweepAutomations();
    await sweepAutomations();
    const item = await firstItem(dayId);
    const lease = await acquireRunLease(
      item.scriptRunId!,
      randomUUID(),
      "quality-rejection"
    );
    vi.mocked(chatCompletion).mockResolvedValue(JSON.stringify(script));
    await driveRun(lease!);
    const run = await prisma.svRun.findUniqueOrThrow({
      where: { id: item.scriptRunId! },
      include: { steps: true },
    });
    expect(run.status).toBe("FAILED");
    expect(run.reservedCredits).toBe(0);
    expect(run.steps[0].status).toBe("FAILED");
    expect(run.steps[0].output).toMatchObject({
      reviewRequired: true,
      rejectionCode: "SCRIPT_DIRECTION_INVALID",
      rejectedScript: { title: script.title },
    });
    expect(await prisma.svArtifact.count({ where: { runId: run.id } })).toBe(0);
  });
  it("计划落库但条目未记录时，重启按同一请求键找回原计划", async () => {
    const { dayId } = await searched();
    await sweepAutomations();
    await sweepAutomations();
    const before = await firstItem(dayId);
    await prisma.svAutomationItem.update({
      where: { id: before.id },
      data: { scriptRunId: null },
    });
    await sweepAutomations();
    expect((await firstItem(dayId)).scriptRunId).toBe(before.scriptRunId);
    expect(
      await prisma.svRun.count({ where: { videoId: before.videoId! } })
    ).toBe(1);
  });
  it("即使旧任务有账号和自动发布配置，也只生成包；发布worker失去每日任务授权", async () => {
    const { dayId, task: a } = await searched({ publishMode: "AUTO" });
    await renderComplete(dayId);
    await sweepAutomations();
    await sweepAutomations();
    expect((await firstItem(dayId)).status).toBe("PACKAGE_READY");
    expect(
      await automationAllowed(a.id, prisma, {
        publicationId: "legacy-publication",
      })
    ).toBe(false);
    expect(
      await prisma.svPublication.count({ where: { automationId: a.id } })
    ).toBe(0);
  });
  it("生活物理配置写入真实PostgreSQL，独立场景与平台快照可回读且不依赖图片模板", async () => {
    const runtimeFile = `${process.env.LOCAL_STORAGE_DIR}/science-runtime.json`;
    await writeFile(
      runtimeFile,
      JSON.stringify({
        python: "/usr/bin/python3",
        pythonPackages: process.env.LOCAL_STORAGE_DIR,
        scriptsDir: `${process.cwd()}/scripts/science-daily`,
        stateRoot: process.env.LOCAL_STORAGE_DIR,
        publicOrigin: "https://example.test",
      })
    );
    process.env.SHORT_VIDEO_SCIENCE_PROFILE = runtimeFile;
    try {
      const a = await task({
        contentType: "LIFE_PHYSICS",
        videosPerDay: 3,
        scienceCategory: "SOUND",
        sourcePlatforms: ["XIAOHONGSHU"],
        targetPlatform: "XIAOHONGSHU",
        imageConfigId: "",
        templateId: "",
        scienceSkills: [],
      });
      expect(a.config).toMatchObject({
        contentType: "LIFE_PHYSICS",
        scienceCategory: "SOUND",
        sourcePlatforms: ["XIAOHONGSHU"],
      });
      const enabled = await act(a.id, a.version, "enable");
      await act(a.id, enabled.version, "run_now");
      const day = await prisma.svAutomationDay.findFirstOrThrow({
        where: { automationId: a.id },
      });
      expect(day.config).toMatchObject({
        contentType: "LIFE_PHYSICS",
        scienceCategory: "SOUND",
        sourcePlatforms: ["XIAOHONGSHU"],
      });
      expect(day.discoveryId).toBeNull(); // 未运行通用热梗检索或提交模型。
    } finally {
      delete process.env.SHORT_VIDEO_SCIENCE_PROFILE;
    }
  });
  it("选择平台发布后生成待审草稿，绑定当前成片且重复扫描不创建第二份、不伪造批准", async () => {
    const account = await createAccount(userId, {
      requestId: randomUUID(),
      platform: "XIAOHONGSHU",
      mode: "MANUAL",
      displayName: "科普小红书",
    });
    const { dayId, task: a } = await searched({
      deliveryMode: "REVIEW",
      targetPlatform: "XIAOHONGSHU",
      accountId: account.id,
    });
    await renderComplete(dayId);
    await sweepAutomations();
    await sweepAutomations();
    const item = await firstItem(dayId);
    expect(item.status).toBe("AWAITING_REVIEW");
    const publication = await prisma.svPublication.findUniqueOrThrow({
      where: { id: item.publicationId! },
    });
    expect(publication).toMatchObject({
      userId,
      accountId: account.id,
      automationId: a.id,
      status: "DRAFT",
      mode: "MANUAL",
      approvedAt: null,
      scheduledAt: null,
    });
    expect(
      await prisma.svPublication.count({ where: { automationId: a.id } })
    ).toBe(1);
    await prisma.svPublication.update({
      where: { id: publication.id },
      data: { status: "PUBLISHED" },
    });
    const refreshed = await readAutomation(userId, a.id);
    expect(refreshed.days[0].items[0].status).toBe("PUBLISHED");
    const pack = await automationPackageDownload(userId, a.id, item.id);
    await pack.cancel();
  });
});
