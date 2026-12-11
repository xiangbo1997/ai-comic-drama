import { describe, expect, it } from "vitest";
import {
  assertAssetDependencyDAG,
  assertReferenceCoverage,
  assetApprovedForScope,
  CreateAssetZ,
  shotInputsReady,
} from "@/lib/assets/contracts";
import type { AssetCapability, AssetReferenceEntry } from "@/lib/assets/types";
const cap: AssetCapability = {
  maxReferences: 1,
  supportsReference: true,
  model: "test",
  provider: "local",
  version: "1",
};
const ref: AssetReferenceEntry = {
  assetId: "a",
  revisionId: "r",
  variantId: "v",
  mediaId: "m",
  contentHash: "f".repeat(64),
  role: "prop",
  purpose: "reference",
  required: true,
  order: 0,
};
describe("资产冻结合同", () => {
  it("不接受客户端伪造批准或空名称", () => {
    expect(
      CreateAssetZ.safeParse({
        kind: "prop",
        name: " ",
        definition: {},
        operationId: "x",
      }).success
    ).toBe(false);
    expect(
      CreateAssetZ.safeParse({
        kind: "prop",
        name: "箱",
        definition: {},
        operationId: "x",
        approved: true,
      }).success
    ).toBe(false);
  });
  it("三种资产均合法，名字不充当身份", () => {
    for (const kind of ["character", "location", "prop"])
      expect(
        CreateAssetZ.parse({
          kind,
          name: "同名",
          definition: {},
          operationId: kind,
        }).kind
      ).toBe(kind);
  });
  it("主图选定不算用途批准，AI未知允许真实人审", () => {
    const media = {
      contentHash: ref.contentHash,
      technicalStatus: "valid",
      reviews: [] as {
        contentHash: string;
        status: string;
        scope: { purpose: string; view: string };
        revokedAt?: Date;
      }[],
    };
    expect(
      assetApprovedForScope(media, { purpose: "reference", view: "back" })
    ).toBe(false);
    media.reviews.push({
      contentHash: ref.contentHash,
      status: "approved",
      scope: { purpose: "reference", view: "back" },
    });
    expect(
      assetApprovedForScope(media, { purpose: "reference", view: "back" })
    ).toBe(true);
    expect(
      assetApprovedForScope(media, { purpose: "reference", view: "front" })
    ).toBe(false);
    media.technicalStatus = "missing";
    expect(
      assetApprovedForScope(media, { purpose: "reference", view: "back" })
    ).toBe(false);
  });
  it("批准撤销与媒体hash变化均阻断", () => {
    const media = {
      contentHash: ref.contentHash,
      technicalStatus: "valid",
      reviews: [
        {
          contentHash: "a".repeat(64),
          status: "approved",
          scope: { purpose: "reference" },
        },
      ],
    };
    expect(assetApprovedForScope(media, { purpose: "reference" })).toBe(false);
    media.reviews[0].contentHash = ref.contentHash;
    Object.assign(media.reviews[0], { revokedAt: new Date() });
    expect(assetApprovedForScope(media, { purpose: "reference" })).toBe(false);
  });
  it("必需参考不能被slice，参考顺序和能力必须一致", () => {
    expect(() => assertReferenceCoverage([ref], [], cap)).toThrow(/必需/);
    expect(() =>
      assertReferenceCoverage([ref], [ref], { ...cap, maxReferences: 0 })
    ).toThrow(/能力/);
    expect(() =>
      assertReferenceCoverage([ref], [{ ...ref, order: 1 }], {
        ...cap,
        maxReferences: 2,
      })
    ).toThrow();
    expect(() => assertReferenceCoverage([ref], [ref], cap)).not.toThrow();
  });
  it("生成依赖拒循环，语义关系不偷偷进入生成图", () => {
    expect(() =>
      assertAssetDependencyDAG([
        { from: "anchor", to: "look" },
        { from: "look", to: "anchor" },
      ])
    ).toThrow(/循环/);
    expect(() =>
      assertAssetDependencyDAG([
        { from: "anchor", to: "look" },
        { from: "prop", to: "look" },
      ])
    ).not.toThrow();
  });
  it("分镜ready不把错实例参考算成参与", () => {
    const binding = {
      instanceId: "i",
      revisionId: "r",
      variantId: "v",
      mediaId: "m",
      contentHash: ref.contentHash,
      startStateRevisionId: "s1",
      endStateRevisionId: "s2",
      required: true,
      scope: { purpose: "reference" },
    };
    expect(shotInputsReady([binding], [ref], cap)).toBe(false);
    expect(shotInputsReady([binding], [{ ...ref, instanceId: "i" }], cap)).toBe(
      true
    );
  });
});

it("独立角色视图的审核scope携带视角，不能借用同名另一视图的批准", async () => {
  const { assetQuickVariant, assetVariantScope } =
    await import("@/lib/assets/authoring");
  expect(assetQuickVariant("character-view")).toMatchObject({
    kind: "character",
    axis: "视角",
    fields: [["view", "视角或取景"]],
  });
  const scope = assetVariantScope({
    name: "角色视图",
    axes: { intent: "character-view", axis: "视角", view: "背面全身" },
  });
  expect(scope).toEqual({ purpose: "角色视图", view: "背面全身" });
  const media = {
    contentHash: "h",
    technicalStatus: "valid",
    reviews: [{ contentHash: "h", status: "approved", scope }],
  };
  expect(assetApprovedForScope(media, scope)).toBe(true);
  expect(assetApprovedForScope(media, { ...scope, view: "正面全身" })).toBe(
    false
  );
});
