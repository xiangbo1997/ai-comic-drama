import { beforeEach, expect, it, vi } from "vitest";
import {
  buildAssetVisualPrompt,
  createAssetGenerationPlan,
} from "@/services/assets/generation";
import { prisma } from "@/lib/prisma";
import { getUserImageConfig } from "@/lib/ai-config";
import {
  createAssetPlan,
  readAsset,
  requireAssetMedia,
} from "@/services/assets/store";
import { readPrivateAssetImage } from "@/services/assets/private-media";
vi.mock("@/lib/prisma", () => ({
  prisma: { userAIConfig: { findFirst: vi.fn() } },
}));
vi.mock("@/lib/ai-config", () => ({ getUserImageConfig: vi.fn() }));
vi.mock("@/lib/system-config", () => ({
  getSystemConfigs: vi.fn(async () => ({
    COST_IMAGE_NORMAL: 1,
    COST_IMAGE_WITH_REF: 3,
  })),
}));
vi.mock("@/services/assets/store", () => ({
  AssetStoreError: class extends Error {},
  readAsset: vi.fn(),
  requireAssetMedia: vi.fn(),
  createAssetPlan: vi.fn(),
}));
vi.mock("@/services/assets/private-media", () => ({
  readPrivateAssetImage: vi.fn(),
}));
const source = {
  id: "a",
  kind: "prop",
  name: "箱子",
  version: 1,
  currentRevisionId: "r",
  revision: {
    id: "r",
    definition: { description: "红色旧箱" },
    variants: [
      { id: "v", name: "主参考", role: "base", axes: {}, parentMediaIds: [] },
    ],
  },
};
const input = {
  variantId: "v",
  expectedVersion: 1,
  configId: "cfg",
  modelId: "gpt-image-1",
  count: 2,
  aspectRatio: "1:1" as const,
};
it("四栏视频角色图沿用定妆、锁定横图并为四格分配景别", async () => {
  const variant = {
    id: "sheet",
    name: "四栏视频角色参考图",
    role: "derived",
    axes: { intent: "character-sheet", axis: "视频角色参考" },
    parentMediaIds: ["anchor"],
  };
  vi.mocked(readAsset).mockResolvedValue({
    ...source,
    kind: "character",
    revision: {
      ...source.revision,
      variants: [variant],
      definition: { description: "青色开衫，低马尾" },
    },
  } as never);
  vi.mocked(requireAssetMedia).mockResolvedValue({
    id: "anchor",
    variantId: "base",
    contentHash: "anchor-hash",
    objectKey: "anchor.png",
    variant: {
      name: "基础定妆",
      role: "base",
      assetId: "a",
      revisionId: "r",
      selectedMediaId: "anchor",
      selectionVersion: 1,
      revision: { asset: { kind: "character" } },
    },
  } as never);
  await expect(
    createAssetGenerationPlan("u", "a", { ...input, variantId: "sheet" })
  ).rejects.toThrow("须使用横向画幅");
  await createAssetGenerationPlan("u", "a", {
    ...input,
    variantId: "sheet",
    aspectRatio: "3:2",
  });
  const { request } = vi.mocked(createAssetPlan).mock.calls[0][2];
  expect(request.prompt).toContain(
    "正面头肩特写、正面全身、人物自身左侧严格90度全身、严格背面全身"
  );
  expect(request.prompt).toContain("青色开衫，低马尾");
  expect(request.prompt).not.toContain("不额外拼接");
  expect(request.compiled).toMatchObject([{ mediaId: "anchor" }]);
});
beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(prisma.userAIConfig.findFirst).mockResolvedValue({
    id: "cfg",
  } as never);
  vi.mocked(getUserImageConfig).mockResolvedValue({
    apiKey: "private",
    baseUrl: "https://image.test/v1",
    protocol: "openai",
    model: "gpt-image-1",
  });
  vi.mocked(readAsset).mockResolvedValue(source as never);
  vi.mocked(createAssetPlan).mockResolvedValue({ id: "plan" } as never);
});
it("道具主图计划真实类型提示、次数预算、cap与有序manifest来自服务端", async () => {
  await createAssetGenerationPlan("u", "a", input);
  expect(createAssetPlan).toHaveBeenCalledOnce();
  const arg = vi.mocked(createAssetPlan).mock.calls[0][2];
  expect(arg.request.prompt).toContain("单物件");
  expect(arg.request.prompt).not.toContain("private");
  expect(arg.request.count).toBe(2);
  expect(arg.request.planned).toEqual([]);
  expect(arg.request.estimatedCredits).toBe(2);
});
it("显式config不属于用户或模型已变化，不fallback到默认", async () => {
  vi.mocked(prisma.userAIConfig.findFirst).mockResolvedValue(null);
  await expect(createAssetGenerationPlan("u", "a", input)).rejects.toThrow(
    "配置"
  );
  expect(getUserImageConfig).not.toHaveBeenCalled();
  expect(createAssetPlan).not.toHaveBeenCalled();
});
it("派生不允许无主锚偷偷纯文生图", async () => {
  vi.mocked(readAsset).mockResolvedValue({
    ...source,
    revision: {
      ...source.revision,
      variants: [
        {
          ...source.revision.variants[0],
          role: "derived",
          axes: { condition: "破损" },
        },
      ],
    },
  } as never);
  await expect(createAssetGenerationPlan("u", "a", input)).rejects.toThrow(
    "主锚"
  );
  expect(createAssetPlan).not.toHaveBeenCalled();
});
it("带父图必须是已选且主锚用途已审、读文件hash后进入manifest", async () => {
  vi.mocked(readAsset).mockResolvedValue({
    ...source,
    revision: {
      ...source.revision,
      variants: [
        {
          ...source.revision.variants[0],
          role: "derived",
          axes: { condition: "破损" },
          parentMediaIds: ["m"],
        },
      ],
    },
  } as never);
  vi.mocked(requireAssetMedia).mockResolvedValue({
    id: "m",
    contentHash: "h",
    objectKey: "key",
    variantId: "parent",
    variant: {
      assetId: "a",
      role: "base",
      revisionId: "r",
      name: "主参考",
      selectedMediaId: "m",
      revision: { asset: { kind: "prop" } },
    },
  } as never);
  vi.mocked(readPrivateAssetImage).mockResolvedValue(Buffer.from("x"));
  await createAssetGenerationPlan("u", "a", input);
  expect(requireAssetMedia).toHaveBeenLastCalledWith("u", "m", {
    purpose: "主参考",
  });
  const request = vi.mocked(createAssetPlan).mock.calls[0][2].request;
  expect(request.planned[0]).toMatchObject({
    mediaId: "m",
    role: "prop",
    required: true,
  });
  expect(request.estimatedCredits).toBe(6);
});

it("定妆造型保持人物身份，并按新服装与独立构图生成", () => {
  const prompt = buildAssetVisualPrompt(
    "character",
    "林岚",
    { outfit: "便装" },
    "赴宴装",
    {
      axis: "造型",
      description: "蓝色礼服和黑鞋",
    },
    true,
    "半身"
  );
  expect(prompt).toContain("固定脸型、五官、发型、年龄感、体型、辨识点和画风");
  expect(prompt).toContain("造型中的服装覆盖基础设定及参考图原服装");
  expect(prompt).toContain("主体构图：半身");
  expect(prompt).toContain("蓝色礼服和黑鞋");
});

function characterViewSource(view: string) {
  return {
    ...source,
    kind: "character",
    name: "林岚",
    revision: {
      ...source.revision,
      definition: { appearance: "短发，蓝色外套" },
      variants: [
        {
          ...source.revision.variants[0],
          name: "独立视图",
          role: "derived",
          axes: { intent: "character-view", axis: "视角", view },
          parentMediaIds: ["m"],
        },
      ],
    },
  };
}
function mockCharacterAnchor(overrides: Record<string, unknown> = {}) {
  vi.mocked(requireAssetMedia).mockResolvedValue({
    id: "m",
    contentHash: "h",
    objectKey: "key",
    variantId: "parent",
    variant: {
      assetId: "a",
      revisionId: "r",
      role: "base",
      name: "基础定妆",
      selectedMediaId: "m",
      selectionVersion: 1,
      revision: { asset: { kind: "character" } },
      ...overrides,
    },
  } as never);
  vi.mocked(readPrivateAssetImage).mockResolvedValue(Buffer.from("x"));
}
it.each([
  ["正脸", "头像"],
  ["侧面全身", "侧面全身"],
  ["背面全身", "背面全身"],
  ["正面全身", "正面全身"],
  ["背面半身", "半身"],
])("角色独立%s按视图构图并携带当前已审基础身份", async (view, framing) => {
  vi.mocked(readAsset).mockResolvedValue(characterViewSource(view) as never);
  mockCharacterAnchor();
  await createAssetGenerationPlan("u", "a", input);
  const request = vi.mocked(createAssetPlan).mock.calls[0][2].request;
  expect(request.framing).toBe(framing);
  expect(request.prompt).toContain(`主体构图：${framing}`);
  expect(request.prompt).toContain(`视角或取景：${view}`);
  expect(request.prompt).toContain("同一个人");
  expect(request.prompt).toContain("不更换服装");
  expect(request.prompt).toContain("不生成三视图拼图");
  expect(request.planned).toEqual([
    expect.objectContaining({
      assetId: "a",
      mediaId: "m",
      role: "character",
      required: true,
    }),
  ]);
  expect(requireAssetMedia).toHaveBeenLastCalledWith("u", "m", {
    purpose: "基础定妆",
  });
});
it("独立背面不能误用正面构图", async () => {
  vi.mocked(readAsset).mockResolvedValue(
    characterViewSource("背面全身") as never
  );
  mockCharacterAnchor();
  await expect(
    createAssetGenerationPlan("u", "a", { ...input, framing: "正面全身" })
  ).rejects.toThrow(/视图.*构图/);
  expect(createAssetPlan).not.toHaveBeenCalled();
});
it.each([
  { assetId: "other" },
  { revisionId: "old" },
  { selectedMediaId: "other" },
])("角色视图拒绝跨资产、旧设定或已更换的主锚 %j", async (override) => {
  vi.mocked(readAsset).mockResolvedValue(
    characterViewSource("侧面全身") as never
  );
  mockCharacterAnchor(override);
  await expect(createAssetGenerationPlan("u", "a", input)).rejects.toThrow(
    /主锚/
  );
  expect(createAssetPlan).not.toHaveBeenCalled();
});
it("角色视图的主锚未审核时不编译或提交生成计划", async () => {
  vi.mocked(readAsset).mockResolvedValue(
    characterViewSource("侧面全身") as never
  );
  mockCharacterAnchor();
  vi.mocked(requireAssetMedia).mockRejectedValueOnce(
    new Error("此用途尚未审核")
  );
  await expect(createAssetGenerationPlan("u", "a", input)).rejects.toThrow(
    /审核/
  );
  expect(createAssetPlan).not.toHaveBeenCalled();
});
