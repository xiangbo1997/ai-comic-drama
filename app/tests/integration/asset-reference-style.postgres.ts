import { randomUUID } from "node:crypto";
import { afterAll, expect, it, vi } from "vitest";
import { prisma } from "@/lib/prisma";
import { getStylePrefix } from "@/lib/prompts/image-prompt";
import { createAssetGenerationPlan } from "@/services/assets/generation";
import { createAsset, readAssetPlan } from "@/services/assets/store";
import type { AssetPlanRequest } from "@/lib/assets/types";
import type { CompiledAssetImageRequest } from "@/services/assets/generation-provider";

vi.mock("@/lib/ai-config", () => ({
  getUserImageConfig: vi.fn(async () => ({
    apiKey: "isolated-style-fixture",
    baseUrl: "https://never-called.invalid/v1",
    model: "gpt-image-1",
    protocol: "openai",
  })),
}));
vi.mock("@/lib/system-config", () => ({
  getSystemConfigs: vi.fn(async () => ({
    COST_IMAGE_NORMAL: 1,
    COST_IMAGE_WITH_REF: 3,
  })),
}));

afterAll(() => prisma.$disconnect());

async function fixture(style: string) {
  const suffix = randomUUID();
  const user = await prisma.user.create({
    data: { email: `asset-reference-style-${suffix}@test.invalid` },
  });
  const project = await prisma.project.create({
    data: { userId: user.id, title: "项目画风冻结验证", style },
  });
  const provider = await prisma.aIProvider.create({
    data: {
      name: "不外发的画风夹具",
      slug: `asset-reference-style-${suffix}`,
      category: "IMAGE",
      models: [],
      isCustom: true,
      userId: user.id,
    },
  });
  const config = await prisma.userAIConfig.create({
    data: {
      userId: user.id,
      providerId: provider.id,
      apiKey: "test-placeholder",
      apiKeyIv: "test-placeholder",
      selectedModel: "gpt-image-1",
    },
  });
  const asset = await createAsset(user.id, {
    kind: "character",
    name: "唯一角色",
    projectId: project.id,
    definition: { description: "已确认的棉布外套" },
    operationId: randomUUID(),
  });
  const makePlan = () =>
    createAssetGenerationPlan(user.id, asset.id, {
      variantId: asset.revision.variants[0].id,
      expectedVersion: asset.version,
      configId: config.id,
      modelId: "gpt-image-1",
      count: 1,
      aspectRatio: "1:1",
      framing: "头像",
    });
  return { user, project, asset, makePlan };
}

it.each(["anime", "3d", "realistic"])(
  "真实计划从当前项目读取 %s 并冻结 prompt，项目后续改风格不改旧计划",
  async (style) => {
    const f = await fixture(style);
    const plan = await f.makePlan();
    const stored = await readAssetPlan(f.user.id, plan.id);
    const request = stored.request as AssetPlanRequest;
    const expected = `沿用以下项目风格：${getStylePrefix(style)}`;
    expect(request.prompt).toContain(expected);
    expect((request.compiledRequest as CompiledAssetImageRequest).prompt).toBe(
      request.prompt
    );
    expect(request.prompt).toContain("主体构图：头像");
    expect(request.prompt).toContain("一个人物的一套造型");
    await prisma.project.update({
      where: { id: f.project.id },
      data: { style: "watercolor" },
    });
    const retained = await readAssetPlan(f.user.id, plan.id);
    expect(retained.request.prompt).toBe(request.prompt);
    expect(retained.planHash).toBe(stored.planHash);
    expect(retained.request.prompt).not.toContain(getStylePrefix("watercolor"));
  }
);

it("历史异常关联到别人的项目时不读取或冻结对方画风", async () => {
  const f = await fixture("anime");
  const stranger = await prisma.user.create({
    data: { email: `foreign-style-${randomUUID()}@test.invalid` },
  });
  const foreignProject = await prisma.project.create({
    data: { userId: stranger.id, title: "私有项目", style: "watercolor" },
  });
  // 模拟历史脏关联；正常 createAsset 已拒绝跨用户 projectId。
  await prisma.libraryAsset.update({
    where: { id: f.asset.id },
    data: { projectId: foreignProject.id },
  });
  const lookup = vi.spyOn(prisma.project, "findFirst");
  try {
    const plan = await f.makePlan();
    expect(lookup).toHaveBeenCalledWith({
      where: { id: foreignProject.id, userId: f.user.id },
      select: { style: true },
    });
    const stored = await readAssetPlan(f.user.id, plan.id);
    expect(stored.request.prompt).not.toContain("沿用以下项目风格：");
    expect(stored.request.prompt).not.toContain(getStylePrefix("watercolor"));
  } finally {
    lookup.mockRestore();
  }
});
