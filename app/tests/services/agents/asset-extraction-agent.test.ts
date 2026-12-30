import { describe, expect, it, vi } from "vitest";
import { buildAssetDecisions } from "@/lib/assets/asset-extraction-decisions";

import type { CreationRun } from "@/lib/creation-agent";
import { planCreationAssets } from "@/services/agents/asset-extraction-agent";

const plan = vi.hoisted(() => vi.fn());
vi.mock("@/services/assets/episode-plan", () => ({
  episodePlan: plan,
  pendingPlan: { ready: false, selectedAssetIds: [], decisions: [] },
}));
const run = {
  id: "run",
  result: {
    storyboardId: "board",
    episodes: [{ projectId: "original" }],
    assetIds: ["a", "b", "c", "d"],
  },
} as CreationRun;

describe("资产提取 Agent", () => {
  it.each([undefined, ["copy"]])(
    "仅采用当前清单，含制作副本 %j",
    async (projects) => {
      const list = {
        ready: true,
        decisions: [{ name: "手机", method: "track" }],
        selectedAssetIds: [],
      };
      plan.mockResolvedValueOnce(list);
      const result = await planCreationAssets("owner", run, projects);
      expect(plan).toHaveBeenCalledWith("owner", run, undefined, projects);
      expect(result).toEqual(list);
    }
  );
  it("读取失败或空副本清单不能使用关键词或原稿替代", async () => {
    plan.mockRejectedValueOnce(Error("conflict"));
    expect((await planCreationAssets("owner", run, ["copy"])).ready).toBe(
      false
    );
    expect((await planCreationAssets("owner", run, [])).ready).toBe(false);
  });
  it("保留主角、反复空间和有特写的关键道具，略过一次性普通物件", () => {
    const decisions = buildAssetDecisions(
      [
        { kind: "character", name: "林秀兰" },
        { kind: "location", name: "调解室" },
        { kind: "prop", name: "房产证" },
        { kind: "prop", name: "纸杯" },
      ],
      [
        {
          id: "1/1-1/S1",
          text: "林秀兰在调解室亮出房产证，镜头特写证件编号。",
          characters: ["林秀兰"],
          props: ["房产证", "纸杯"],
          location: "调解室",
          speaker: "林秀兰",
        },
        {
          id: "1/1-1/S2",
          text: "林秀兰在调解室继续追问。",
          characters: ["林秀兰"],
          location: "调解室",
          speaker: "林秀兰",
        },
      ]
    );
    expect(decisions.find(({ name }) => name === "林秀兰")).toMatchObject({
      selected: true,
    });
    expect(decisions.find(({ name }) => name === "调解室")).toMatchObject({
      selected: true,
      occurrences: 2,
    });
    expect(decisions.find(({ name }) => name === "房产证")).toMatchObject({
      selected: true,
    });
    expect(decisions.find(({ name }) => name === "纸杯")).toMatchObject({
      selected: false,
      reason: expect.stringContaining("一次"),
    });
  });

  it("决策结果带稳定 ID 和镜头来源，输入重复候选只显示一次", () => {
    const decisions = buildAssetDecisions(
      [
        { id: "asset-1", kind: "prop", name: "钥匙" },
        { id: "asset-2", kind: "prop", name: "钥匙" },
      ],
      [{ id: "shot-1", text: "特写钥匙的齿纹", props: ["钥匙"] }]
    );
    expect(decisions).toHaveLength(1);
    expect(decisions[0]).toMatchObject({
      assetId: "asset-1",
      selected: true,
      shots: ["shot-1"],
    });
    expect(decisions[0].id).toMatch(/^[a-f0-9]{64}$/);
  });
});
