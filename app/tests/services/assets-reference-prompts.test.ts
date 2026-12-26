import { beforeEach, expect, it, vi } from "vitest";
import { createHash } from "node:crypto";
import { buildAssetVisualPrompt } from "@/services/assets/generation";
import {
  compileAssetImageRequest,
  submitAssetImageRequest,
} from "@/services/assets/generation-provider";
import { safeFetch } from "@/lib/url-guard";
import { getStylePrefix } from "@/lib/prompts/image-prompt";
import type { AssetKind, AssetReferenceEntry } from "@/lib/assets/types";

vi.mock("@/lib/prisma", () => ({ prisma: {} }));
vi.mock("@/lib/ai-config", () => ({ getUserImageConfig: vi.fn() }));
vi.mock("@/lib/system-config", () => ({ getSystemConfigs: vi.fn() }));
vi.mock("@/lib/url-guard", () => ({ safeFetch: vi.fn() }));

const config = {
  apiKey: "test-private",
  baseUrl: "https://images.test/v1",
  model: "gpt-image-1",
  protocol: "openai" as const,
};
const bytes = Buffer.from("reference fixture");

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(safeFetch).mockImplementation(
    async () => new Response(JSON.stringify({ data: [{ b64_json: "eA==" }] }))
  );
});

async function sentPrompt(
  kind: AssetKind,
  axes: Record<string, string>,
  derived: boolean,
  framing: string,
  projectStyle?: string
) {
  const reference: AssetReferenceEntry = {
    assetId: "a",
    revisionId: "r",
    variantId: "v",
    mediaId: "m",
    contentHash: createHash("sha256").update(bytes).digest("hex"),
    role: kind,
    purpose: "主参考",
    required: true,
    order: 0,
  };
  const prompt = buildAssetVisualPrompt(
    kind,
    "已确认资产",
    { description: "蓝灰棉布，铜扣；门在左，桌在右" },
    "本次参考",
    axes,
    derived,
    framing,
    undefined,
    projectStyle
  );
  const compiled = compileAssetImageRequest({
    prompt,
    aspectRatio: "1:1",
    references: derived ? [reference] : [],
    config,
  });
  await submitAssetImageRequest(
    compiled,
    config,
    derived ? [{ entry: reference, bytes, mimeType: "image/png" }] : []
  );
  const body = vi.mocked(safeFetch).mock.calls[0][1]!.body;
  const sent =
    body instanceof FormData
      ? body.get("prompt")
      : JSON.parse(String(body)).prompt;
  expect(sent).toBe(compiled.prompt);
  return String(sent);
}

it.each([
  [false, {}, "头像"],
  [true, { axis: "造型", costume: "深绿雨衣" }, "半身"],
  [true, { intent: "character-view", view: "背面全身" }, "背面全身"],
] as const)(
  "角色出站参考保持单人单套，不把细节研究板混入指定构图 (%s, %j)",
  async (derived, axes, framing) => {
    const prompt = await sentPrompt("character", axes, derived, framing);
    expect(prompt).toContain("一个人物的一套造型");
    expect(prompt).toContain("服装配色、材质及标志性配饰");
    expect(prompt).toContain("不额外拼接");
    expect(prompt).toContain("本次造型覆盖规则");
    expect(prompt).toContain(`主体构图：${framing}`);
    expect(prompt).not.toContain("九头身");
    expect(prompt).not.toContain("着装清凉");
    expect(prompt).not.toContain("真人电影写实");
    if (framing.endsWith("全身")) {
      expect(prompt).toContain("从头顶到鞋底完整入画");
    } else {
      expect(prompt).not.toContain("从头顶到鞋底完整入画");
    }
    if ("costume" in axes) expect(prompt).toContain("深绿雨衣");
    if ("view" in axes) expect(prompt).toContain("背面视图不强行回头露脸");
  }
);

it("场景反打出站时保留空间锚点与通路，不自动拼研究板", async () => {
  const prompt = await sentPrompt(
    "location",
    { intent: "location-camera", camera: "由门口朝桌子方向" },
    true,
    "反打机位"
  );
  expect(prompt).toContain("前后左右关系与通路");
  expect(prompt).toContain("沿用空间尺度与陈设比例");
  expect(prompt).toContain("不自动拼接四视图");
  expect(prompt).toContain("禁止分屏、拼接反打");
  expect(prompt).toContain("不以镜像冒充不同机位");
  expect(prompt).toContain("由门口朝桌子方向");
  expect(prompt).toContain("不要人物、手或剧情动作");
});

it("道具局部出站只生成本次视图，不把不同状态拼为多件", async () => {
  const prompt = await sentPrompt(
    "prop",
    { intent: "prop-view", view: "铜扣局部" },
    true,
    "细节特写"
  );
  expect(prompt).toContain("不自动拼接三视图或不同状态");
  expect(prompt).toContain("铜扣局部");
  expect(prompt).toContain("主体构图：细节特写");
  expect(prompt).not.toContain("一个人物的一套造型");
  expect(prompt).not.toContain("人物必须全身");
});

it.each(["character", "location", "prop"] as const)(
  "%s 资产出站采用已保存项目的画风，未指定时保留无风格覆盖",
  async (kind) => {
    for (const style of ["anime", "3d", "realistic", "unknown-style"]) {
      vi.mocked(safeFetch).mockClear();
      const prompt = await sentPrompt(kind, {}, false, "本次构图", style);
      expect(prompt).toContain(`沿用以下项目风格：${getStylePrefix(style)}`);
      if (style === "realistic") {
        expect(prompt).toContain("项目制作风格为真人实拍");
      } else {
        expect(prompt).not.toContain("项目制作风格为真人实拍");
      }
    }
    vi.mocked(safeFetch).mockClear();
    const prompt = await sentPrompt(kind, {}, false, "本次构图");
    expect(prompt).not.toContain("沿用以下项目风格：");
    expect(prompt).not.toContain(getStylePrefix("anime"));
  }
);
