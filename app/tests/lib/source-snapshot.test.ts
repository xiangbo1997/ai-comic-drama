import { describe, expect, it } from "vitest";
import {
  sourceSnapshotFromAssetRevision,
  sourceSnapshotFromComposition,
  sourceSnapshotFromWritingRevision,
} from "@/lib/source-snapshot";

describe("来源快照适配", () => {
  it("把写作 revision 的 hash 和输入清单映射为统一快照", () => {
    expect(
      sourceSnapshotFromWritingRevision({
        id: "revision-1",
        contentHash: "content-1",
        dependenciesHash: "deps-1",
        inputManifest: { source: "requirements-1" },
      })
    ).toEqual({
      sourceRevisionId: "revision-1",
      sourceHash: "content-1",
      dependenciesHash: "deps-1",
      schemaVersion: 1,
      inputManifest: { source: "requirements-1" },
    });
  });

  it("把资产 revision 的内容哈希映射为依赖快照", () => {
    expect(
      sourceSnapshotFromAssetRevision({
        id: "asset-revision-1",
        contentHash: "asset-content-1",
      })
    ).toEqual({
      sourceRevisionId: "asset-revision-1",
      sourceHash: "asset-content-1",
      dependenciesHash: "asset-content-1",
      schemaVersion: 1,
      inputManifest: {},
    });
  });

  it("保留视频合成输入的显式版本和输入哈希", () => {
    expect(
      sourceSnapshotFromComposition({
        revisionId: "composition-1",
        inputHash: "input-1",
        manifest: { timelineRevision: 3 },
      })
    ).toEqual({
      sourceRevisionId: "composition-1",
      sourceHash: "input-1",
      dependenciesHash: "input-1",
      schemaVersion: 1,
      inputManifest: { timelineRevision: 3 },
    });
  });
});
