import { expect, it, vi } from "vitest";
import { defaultWritingSettings } from "@/lib/screenplay/contracts";
import type {
  WritingArtifactSnapshot,
  WritingSnapshot,
} from "@/lib/screenplay/types";
import { computeWritingDependencies } from "@/services/screenplay/store";

vi.mock("@/lib/prisma", () => ({ prisma: {} }));

it("关闭默认骨架审稿 Skill 只更新骨架依赖", () => {
  const original = input();
  const changed = structuredClone(original);
  changed.settings.skeletonSettings = { storyDoctorEnabled: false };
  expect(computeWritingDependencies(changed, "skeleton", "global")).not.toBe(
    computeWritingDependencies(original, "skeleton", "global")
  );
  expect(computeWritingDependencies(changed, "plan", "global")).toBe(
    computeWritingDependencies(original, "plan", "global")
  );
});

const artifact = (
  kind: WritingArtifactSnapshot["kind"],
  unitKey = "global"
): WritingArtifactSnapshot => ({
  id: `${kind}:${unitKey}`,
  revisionId: `${kind}:${unitKey}:revision`,
  kind,
  unitKey,
  version: 1,
  text: `${kind}正文`,
  content: {},
  contentHash: `${kind}:${unitKey}:hash`,
  dependenciesHash: "previous-inputs",
  locked: false,
  stale: false,
  confirmed: false,
  projectionStatus: "current",
  review: null,
});

function input(): Pick<
  WritingSnapshot,
  "settings" | "artifacts" | "references"
> {
  return {
    settings: { ...defaultWritingSettings(), referenceIds: ["ref-a", "ref-b"] },
    references: ["ref-a", "ref-b"].map((id) => ({
      id,
      title: id,
      hash: `${id}-hash`,
      length: 10,
      blocks: 1,
      createdAt: "now",
    })),
    artifacts: [
      artifact("skeleton"),
      artifact("plan"),
      artifact("outline", "e4"),
      artifact("beats", "e4"),
      artifact("script", "e1"),
      artifact("script", "e2"),
      artifact("script", "e3"),
    ],
  };
}

it("同一依赖集合不受数据库返回artifact和reference顺序影响", () => {
  const original = input();
  const reordered = structuredClone(original);
  reordered.artifacts.reverse();
  reordered.references.reverse();
  expect(computeWritingDependencies(original, "script", "e4")).toBe(
    computeWritingDependencies(reordered, "script", "e4")
  );
});

it("前情只选最近两集且选择顺序不依赖数据库原始行序", () => {
  const original = input();
  const reordered = structuredClone(original);
  reordered.artifacts.reverse();
  reordered.artifacts.find(
    (a) => a.kind === "script" && a.unitKey === "e1"
  )!.contentHash = "远期修改";
  expect(computeWritingDependencies(original, "outline", "e4")).toBe(
    computeWritingDependencies(reordered, "outline", "e4")
  );
  reordered.artifacts.find(
    (a) => a.kind === "script" && a.unitKey === "e3"
  )!.contentHash = "近期修改";
  expect(computeWritingDependencies(original, "outline", "e4")).not.toBe(
    computeWritingDependencies(reordered, "outline", "e4")
  );
});

it("确实改变上游版本或所选资料内容时依赖hash必须变化", () => {
  const original = input();
  const changedSource = structuredClone(original);
  changedSource.artifacts.find((a) => a.kind === "plan")!.revisionId =
    "new-plan-revision";
  expect(computeWritingDependencies(original, "script", "e4")).not.toBe(
    computeWritingDependencies(changedSource, "script", "e4")
  );
  const changedReference = structuredClone(original);
  changedReference.references[0].hash = "changed-source-text";
  expect(computeWritingDependencies(original, "script", "e4")).not.toBe(
    computeWritingDependencies(changedReference, "script", "e4")
  );
});
