import { seedJudgment } from "./episode-judgment";
vi.mock("@/services/ai", async (original) => ({
  ...(await original<typeof import("@/services/ai")>()),
  chatCompletion: vi.fn(),
}));
import { randomUUID } from "node:crypto";
import { afterAll, expect, it, vi } from "vitest";
import { prisma } from "@/lib/prisma";
import { getUserImageConfig } from "@/lib/ai-config";
import { createAsset } from "@/services/assets/store";
import { persistCanvasDraft } from "@/services/creation-canvas";
import { sharedImagesMessage } from "@/lib/creation-conversation";
import {
  readCreationConversation,
  submitCreationTurn,
} from "@/services/creation-conversation";
import { performCreationCommand } from "@/services/creation-conversation-production";
import type { CreationRun } from "@/lib/creation-agent";
import type { CreationIntent } from "@/lib/creation-conversation";

vi.mock("@/lib/ai-config", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/ai-config")>()),
  getUserImageConfig: vi.fn(),
}));
afterAll(() => prisma.$disconnect());

async function setupProject() {
  const user = await prisma.user.create({
    data: { email: randomUUID() + "@example.test", credits: 100 },
  });
  const provider = await prisma.aIProvider.create({
    data: {
      name: "test",
      slug: randomUUID(),
      category: "IMAGE",
      apiProtocol: "openai",
      baseUrl: "https://model.invalid",
      models: [],
    },
  });
  await prisma.userAIConfig.create({
    data: {
      userId: user.id,
      providerId: provider.id,
      apiKey: "mock",
      apiKeyIv: "mock",
      testStatus: "SUCCESS",
      selectedModel: "gpt-image-2",
    },
  });
  vi.mocked(getUserImageConfig).mockResolvedValue({
    apiKey: "mock",
    baseUrl: "https://model.invalid",
    model: "gpt-image-2",
    protocol: "openai",
  });
  const brief = {
    title: "归家",
    style: "国产都市写实",
    requirements: "年迈的母亲搬回自己的老家。",
    episodeCount: 2,
    audience: "家庭",
    aspectRatio: "9:16" as const,
    seconds: 60,
  };
  const result = {
    screenplayId: "workspace",
    storyboardId: "screenplay:workspace",
    episodes: [],
  };
  const row = await prisma.generationTask.create({
    data: {
      type: "SCRIPT_PARSE",
      status: "COMPLETED",
      input: {
        kind: "creation_agent",
        userId: user.id,
        brief,
        configId: "test",
        modelId: "model",
        workflow: "screenplay",
      },
      output: { status: "ready", brief, result },
    },
  });
  const run: CreationRun = {
    id: row.id,
    configId: "test",
    modelId: "model",
    error: null,
    brief,
    result,
    workflow: "screenplay",
    status: "ready",
    writingVersion: 47,
  };
  return { user, row, run };
}

it("整批核价排除已生成、在途及未知图片，版本变化重报，已提交请求不重复排队", async () => {
  const { user, row, run } = await setupProject();
  for (const name of ["已有图片", "排队中", "未知", "缺图"])
    await createAsset(user.id, {
      kind: "prop",
      name,
      definition: { description: "深蓝色手机壳" },
      source: { kind: "creation_agent", runId: row.id },
      operationId: randomUUID(),
    });
  const variants = await prisma.libraryAssetVariant.findMany({
    where: { userId: user.id },
    include: { revision: { include: { asset: true } } },
  });
  const base = (name: string) =>
    variants.find((v) => v.revision.asset.name === name)!;
  const image = await prisma.libraryAssetMedia.create({
    data: {
      userId: user.id,
      variantId: base("已有图片").id,
      source: "generated",
      technicalStatus: "valid",
      objectKey: "test",
      contentHash: "test",
      mimeType: "image/png",
      width: 512,
      height: 512,
      byteSize: 512,
    },
  });
  for (const [name, status] of [
    ["排队中", "QUEUED"],
    ["未知", "UNKNOWN"],
  ]) {
    const v = base(name);
    await prisma.libraryAssetPlan.create({
      data: {
        userId: user.id,
        assetId: v.assetId,
        variantId: v.id,
        baseAssetVersion: 1,
        baseSelectionVersion: 0,
        planHash: "test",
        request: { target: "asset" },
        maxCalls: 1,
        status,
      },
    });
  }
  const read = () => readCreationConversation(user.id, row.id);
  const first = await read();
  expect(first.nodes.find((n) => n.title === "已有图片")).toMatchObject({
    image: "/api/asset-media/" + image.id + "/content",
    detail: "候选图待选择",
  });
  expect(first.nodes.find((n) => n.title === "未知")?.detail).toContain(
    "待核对"
  );
  expect(first.nodes.find((n) => n.title === "排队中")?.detail).toContain(
    "排队"
  );
  const act = (intent: CreationIntent) =>
    performCreationCommand(user.id, run, intent, randomUUID());
  // 无筛选结果时不应以全部缺图作为默认范围。
  for (const assetDecisionIds of [undefined, []]) {
    const empty = await act({
      command: "assets",
      assetDecisionIds,
      budget: 100,
    });
    expect(empty.pending).toBeUndefined();
    expect(empty.nodeId).toBeUndefined();
    expect(empty.text).toContain("没有匹配");
  }
  const quote = await act({
    command: "assets",
    allSharedAssets: true,
    budget: 100,
  });
  expect(quote.pending?.budget).toBe(1);
  expect(quote.text).toContain("1 项结果待核对");
  expect(
    await prisma.libraryAssetJob.count({ where: { userId: user.id } })
  ).toBe(0);
  await prisma.libraryAsset.update({
    where: { id: base("缺图").assetId },
    data: { version: { increment: 1 } },
  });
  const refreshed = await act(quote.pending!);
  expect(refreshed.text).toContain("重新确认");
  expect(refreshed.pending?.assetDecisionHash).not.toEqual(
    quote.pending?.assetDecisionHash
  );
  expect((await act(refreshed.pending!)).assetPlanIds).toHaveLength(1);
  expect((await act(refreshed.pending!)).assetPlanIds).toBeUndefined();
  const jobs = await prisma.libraryAssetJob.findMany({
    where: { userId: user.id },
    include: { plan: true },
  });
  expect(jobs).toHaveLength(1);
  expect(jobs[0].plan.assetId).toBe(base("缺图").assetId);
  expect(jobs[0].plan.request).toMatchObject({
    maxCredits: 1,
    prompt: expect.stringContaining("国产都市写实"),
  });
  expect(
    (await read()).nodes.find((n) => n.title === "缺图")?.detail
  ).toContain("排队");
  expect(
    (
      await prisma.libraryAssetVariant.findUniqueOrThrow({
        where: { id: base("已有图片").id },
      })
    ).selectedMediaId
  ).toBeNull();

  // 同一项目再加入两类档案，验证语义限定范围贯穿核价和编译请求。
  const cast = await createAsset(user.id, {
    kind: "character",
    name: "回家的母亲",
    definition: { description: "灰白短发，深蓝针织衫" },
    source: { kind: "creation_agent", runId: row.id },
    operationId: randomUUID(),
  });
  await createAsset(user.id, {
    kind: "location",
    name: "老屋",
    definition: { description: "窄小的厨房" },
    source: { kind: "creation_agent", runId: row.id },
    operationId: randomUUID(),
  });
  const missingName = await act({
    command: "assets",
    allSharedAssets: true,
    assetNames: ["回家的母亲", "不存在的角色"],
  });
  expect(missingName.questions).toHaveLength(1);
  expect(missingName.pending).toBeUndefined();
  const one = await act({
    command: "assets",
    allSharedAssets: true,
    assetKinds: ["character"],
  });
  expect(one.text).toContain("四栏");
  expect(one.pending?.layout).toBe("sheet");
  expect(one.pending?.budget).toBe(1);
  const changedLayout = await act({ ...one.pending!, layout: "single" });
  expect(changedLayout.text).toContain("重新确认");
  expect(changedLayout.assetPlanIds).toBeUndefined();
  const started = await act(one.pending!);
  expect(started.assetPlanIds, started.text).toHaveLength(1);
  const compiled = await prisma.libraryAssetPlan.findFirstOrThrow({
    where: { id: started.assetPlanIds![0], userId: user.id },
  });
  expect(compiled.assetId).toBe(cast.id);
  expect(compiled.request).toMatchObject({
    aspectRatio: "16:9",
    maxCredits: 1,
    prompt: expect.stringContaining("四栏从左到右"),
  });
  expect(JSON.stringify(compiled.request)).not.toContain("不额外拼接多套服装");
  expect(
    (
      await act({
        command: "assets",
        allSharedAssets: true,
        assetNames: ["老屋"],
      })
    ).pending?.budget
  ).toBe(1);
  expect(
    await prisma.libraryAssetJob.count({ where: { userId: user.id } })
  ).toBe(2);
});

it("已有图按档案重画需绑定报价和原候选，锁内复核，保留主图，重复或未知任务不重发", async () => {
  const { user, row, run } = await setupProject();

  const cast = await createAsset(user.id, {
    kind: "character",
    name: "刘秀兰",
    definition: { description: "60 岁，短发夹灰" },
    source: { kind: "creation_agent", runId: row.id },
    operationId: randomUUID(),
  });
  const base = cast.revision.variants.find((v) => v.role === "base")!;
  const addMedia = () =>
    prisma.libraryAssetMedia.create({
      data: {
        userId: user.id,
        variantId: base.id,
        source: "generated",
        technicalStatus: "valid",
        objectKey: randomUUID(),
        contentHash: randomUUID(),
        mimeType: "image/png",
        width: 512,
        height: 512,
        byteSize: 1024,
      },
    });
  const first = await addMedia();
  const act = (intent: CreationIntent) =>
    performCreationCommand(user.id, run, intent, randomUUID());
  const missing: CreationIntent = {
    command: "assets",
    allSharedAssets: true,
    assetNames: ["刘秀兰"],
    layout: "sheet",
  };
  const redraw: CreationIntent = { ...missing, regenerate: true };
  expect((await act(missing)).pending).toBeUndefined();
  expect(
    (await act({ ...redraw, assetNames: undefined })).questions
  ).toHaveLength(1);
  const quote = await act({ ...redraw, budget: 1 });
  expect(quote.text).toContain("刘秀兰");
  expect(quote.text).toContain("重画");
  expect(quote.pending).toMatchObject({
    regenerate: true,
    budget: 1,
    layout: "sheet",
  });
  const second = await addMedia();
  const changed = await act(quote.pending!);
  expect(changed.text).toContain("重新确认");
  await prisma.libraryAssetVariant.update({
    where: { id: base.id },
    data: { selectedMediaId: first.id, selectionVersion: { increment: 1 } },
  });
  const selected = await act(changed.pending!);
  expect(selected.text).toContain("重新确认");
  expect(
    (await act({ ...selected.pending!, budget: 0 })).assetPlanIds
  ).toBeUndefined();
  expect(
    await prisma.libraryAssetJob.count({ where: { userId: user.id } })
  ).toBe(0);
  const queued = await act(selected.pending!);
  expect(queued.assetPlanIds).toHaveLength(1);
  expect(queued.imageQuery?.names).toEqual(["刘秀兰"]);
  expect((await act(selected.pending!)).assetPlanIds).toBeUndefined();
  const plan = await prisma.libraryAssetPlan.findUniqueOrThrow({
    where: { id: queued.assetPlanIds![0] },
  });
  expect(plan.request).toMatchObject({
    aspectRatio: "16:9",
    maxCredits: 1,
    prompt: expect.stringContaining("四栏"),
  });
  const node = (await readCreationConversation(user.id, row.id)).nodes.find(
    (n) => n.title === "刘秀兰"
  );
  expect(node?.detail).toContain("排队");
  expect(node?.image).toContain(first.id);
  await prisma.libraryAssetPlan.update({
    where: { id: plan.id },
    data: { status: "UNKNOWN" },
  });
  expect((await act(redraw)).text).toContain("待核对");
  expect(
    await prisma.libraryAssetJob.count({ where: { userId: user.id } })
  ).toBe(1);
  expect(
    await prisma.libraryAssetMedia.count({
      where: { id: { in: [first.id, second.id] } },
    })
  ).toBe(2);
});

it("画布默认只核算保留项，补图使用四栏人物、普通场景和关键道具，版本变化需重新确认", async () => {
  const { user, run } = await setupProject();
  const thread = "new-" + randomUUID();
  await prisma.$transaction((tx) =>
    persistCanvasDraft(
      tx,
      { userId: user.id, thread, requestId: randomUUID() },
      {
        brief: { ...run.brief, episodeCount: 1 },
        text: [
          "## 第一场：抉择",
          "**场景：站台·日·外**",
          "**人物：阿梅、广播员**",
          "**阿梅：**",
          "“我不走了。”",
          "站台上风声渐紧。",
          "【车票特写】",
          "背景是纸杯。",
          "**广播员（画外音）：**",
          "“停止检票。”",
        ].join("\n"),
        assets: [
          { kind: "character", name: "阿梅", description: "红围巾" },
          { kind: "character", name: "广播员", description: "画外音" },
          { kind: "location", name: "站台", description: "有雨棚" },
          { kind: "prop", name: "车票", description: "红色" },
          { kind: "prop", name: "纸杯", description: "摆设" },
        ],
      },
      randomUUID(),
      "",
      ""
    )
  );
  const read = () => readCreationConversation(user.id, thread);
  await seedJudgment(user.id, (await read()).run!.writingWorkspaceId!, 1, [
    ["character", "阿梅", "image"],
    ["character", "广播员", "describe"],
    ["location", "站台", "image"],
    ["prop", "车票", "image"],
    ["prop", "纸杯", "describe"],
  ]);
  const cup = await prisma.libraryAssetVariant.findFirstOrThrow({
    where: {
      userId: user.id,
      role: "base",
      revision: { asset: { name: "纸杯" } },
    },
  });
  const media = await prisma.libraryAssetMedia.create({
    data: {
      userId: user.id,
      variantId: cup.id,
      source: "generated",
      technicalStatus: "valid",
      objectKey: "cup",
      contentHash: "cup",
      mimeType: "image/png",
      width: 512,
      height: 512,
      byteSize: 512,
    },
  });
  const initial = await read();
  expect(initial.turns).toHaveLength(0);
  const saved = initial.nodes.filter((n) => n.type === "asset");
  expect(saved).toHaveLength(5);
  expect(saved.find((n) => n.title === "纸杯")?.image).toContain(media.id);
  const skipped = initial.canvasSkippedAssetIds;
  expect(skipped).toHaveLength(2);
  expect(
    saved
      .filter((n) => skipped?.includes(n.id.slice(6)))
      .map((n) => n.title)
      .sort()
  ).toEqual(["纸杯", "广播员"].sort());
  expect(
    await prisma.libraryAssetJob.count({ where: { userId: user.id } })
  ).toBe(0);
  const submit = async (
    control: "asset_images" | "confirm_quote",
    quoteTurnId?: string
  ) => {
    const requestId = randomUUID();
    await submitCreationTurn(user.id, {
      thread,
      requestId,
      message: quoteTurnId ? "确认共享资产补图 3 积分" : sharedImagesMessage,
      control,
      quoteTurnId,
    });
    await expect
      .poll(
        async () =>
          (await read()).turns.find((t) => t.id === requestId)?.status,
        { timeout: 8000 }
      )
      .toBe("ready");
    return (await read()).turns.at(-1)!;
  };
  const quote = await submit("asset_images");
  expect(quote.receipt?.pending).toMatchObject({ layout: "sheet", budget: 3 });
  expect(quote.receipt?.pending?.assetDecisionIds?.sort()).toEqual(
    saved
      .map((n) => n.id.slice(6))
      .filter((id) => !skipped?.includes(id))
      .sort()
  );
  expect(quote.receipt?.text).toContain("四栏");
  expect(quote.receipt?.text).toContain("阿梅");
  expect(
    quote.receipt?.decisions
      ?.filter((d) => !d.selected)
      .map((d) => d.name)
      .sort()
  ).toEqual(["纸杯", "广播员"].sort());
  await prisma.writingWorkspace.update({
    where: { id: (await read()).run!.writingWorkspaceId },
    data: { version: { increment: 1 } },
  });
  const revised = await submit("confirm_quote", quote.id);
  expect(revised.receipt?.text).toContain("重新确认");
  expect(
    await prisma.libraryAssetJob.count({ where: { userId: user.id } })
  ).toBe(0);
  const sent = await submit("confirm_quote", revised.id);
  expect(sent.receipt?.assetPlanIds).toHaveLength(3);
  const plans = await prisma.libraryAssetPlan.findMany({
    where: { userId: user.id },
    include: { asset: true },
  });
  expect(plans.map((p) => p.asset.name).sort()).toEqual(
    ["阿梅", "车票", "站台"].sort()
  );
  for (const plan of plans)
    expect(JSON.stringify(plan.request).includes("四栏从左到右")).toBe(
      plan.asset.kind === "character"
    );
  const again = await submit("asset_images");
  expect(again.receipt?.pending).toBeUndefined();
  expect(
    await prisma.libraryAssetJob.count({ where: { userId: user.id } })
  ).toBe(3);
});
