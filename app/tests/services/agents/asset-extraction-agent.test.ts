import { beforeEach, describe, expect, it, vi } from "vitest";
import { buildAssetDecisions } from "@/lib/assets/asset-extraction-decisions";

import type { CreationRun } from "@/lib/creation-agent";
import { planCreationAssets } from "@/services/agents/asset-extraction-agent";

const db = vi.hoisted(() => ({
  timedStoryboardRevision: { findFirst: vi.fn() },
  scene: { findMany: vi.fn() },
  projectCharacter: { findMany: vi.fn() },
  libraryAsset: { findMany: vi.fn() },
}));
vi.mock("@/lib/prisma", () => ({ prisma: db }));

const run = {
  id: "run",
  result: {
    storyboardId: "board",
    episodes: [{ projectId: "original" }],
    assetIds: ["a", "b", "c", "d"],
  },
} as CreationRun;

describe("资产提取 Agent", () => {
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
  beforeEach(() => {
    vi.resetAllMocks();
    db.libraryAsset.findMany.mockResolvedValue([
      { id: "a", kind: "prop", name: "木盒" },
      { id: "b", kind: "prop", name: "皮箱" },
      { id: "c", kind: "prop", name: "台灯" },
      { id: "d", kind: "character", name: "林秀兰" },
    ]);
  });

  it("识别导演对象和旧版角色名，同号镜头按集区分，不把整场清单和对白记为逐镜出现", async () => {
    db.timedStoryboardRevision.findFirst.mockResolvedValue({
      document: {
        boards: ["1", "2"].map((episodeId) => ({
          episodeId,
          scenes: [
            {
              id: "A",
              characters: ["林秀兰", "路人", "爷爷"],
              props: ["木盒", "皮箱", "台灯", "闹钟"],
              location: "调解室",
              segments: [
                {
                  shots: [
                    {
                      id: "S1",
                      shotSize: "特写",
                      visual:
                        episodeId === "1" ? "林秀兰放下皮箱。" : "林秀兰转身。",
                      speaker: "爷爷（画外音）",
                      dialogue: "台灯、闹钟呢？",
                      direction: {
                        focus: episodeId === "1" ? "木盒" : "她的眼睛",
                        characters:
                          episodeId === "1"
                            ? [
                                { name: "林秀兰", framing: "左侧" },
                                { name: "吴敏", framing: "右侧" },
                              ]
                            : ["林秀兰", "小张"],
                        props:
                          episodeId === "1" ? ["木盒", "皮箱", "封条"] : [],
                      },
                      stateBefore: {
                        props: [
                          { name: "封条", state: "未拆" },
                          { name: "台灯", state: "亮" },
                        ],
                      },
                      stateAfter: {
                        props: [
                          { name: "封条", state: "已拆" },
                          { name: "台灯", state: "灭" },
                        ],
                      },
                      evidenceLayers:
                        episodeId === "1"
                          ? [{ prop: "手机", text: "准予通过" }]
                          : [],
                    },
                  ],
                },
              ],
            },
          ],
        })),
      },
    });
    const plan = await planCreationAssets("owner", run);
    expect(db.scene.findMany).not.toHaveBeenCalled();
    expect(plan.selectedAssetIds.sort()).toEqual(["a", "d"]);
    const byName = (name: string) =>
      plan.decisions.find((item) => item.name === name);
    expect(byName("林秀兰")).toMatchObject({
      shots: ["1/A/S1", "2/A/S1"],
      selected: true,
    });
    for (const name of ["调解室", "木盒", "吴敏", "小张", "封条", "手机"])
      expect(byName(name)).toMatchObject({ selected: true });
    for (const name of ["闹钟", "爷爷", "路人"])
      expect(byName(name)).toBeUndefined();
    expect(byName("台灯")).toMatchObject({ occurrences: 0, selected: false });
    expect(byName("皮箱")).toMatchObject({ occurrences: 1, selected: false });
  });

  it("只读取指定制作副本的实际镜头，识别焦点和叠字图层，同镜续拍只计一次", async () => {
    const description =
      "林秀兰把皮箱放下，木盒在桌上。\n机位 平视。焦点 木盒。\n手机的文字区域保持正视、清晰、无遮挡、无反光，保留无字底板供后期叠加。";
    const scene = {
      projectId: "copy",
      order: 1,
      id: "shot",
      description,
      shotType: "大特写",
      locationKey: "大厅",
      selectedCharacterIds: ["c1"],
      sceneCharacters: [],
    };
    db.scene.findMany.mockResolvedValue([
      scene,
      {
        ...scene,
        order: 2,
        id: "shot-continued",
        description: "【同镜续拍】" + description,
      },
    ]);
    db.projectCharacter.findMany.mockResolvedValue([
      { projectId: "copy", characterId: "c1", character: { name: "林秀兰" } },
    ]);
    const plan = await planCreationAssets("owner", run, ["copy"]);
    expect(db.timedStoryboardRevision.findFirst).not.toHaveBeenCalled();
    expect(db.scene.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { projectId: { in: ["copy"] }, project: { userId: "owner" } },
      })
    );
    expect(db.projectCharacter.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          projectId: { in: ["copy"] },
          project: { userId: "owner" },
          character: { userId: "owner" },
          characterId: { in: ["c1"] },
        }),
      })
    );
    expect(plan.selectedAssetIds.sort()).toEqual(["a", "d"]);
    expect(plan.decisions.find(({ name }) => name === "皮箱")).toMatchObject({
      selected: false,
      occurrences: 1,
    });
    expect(plan.decisions.find(({ name }) => name === "手机")).toMatchObject({
      selected: true,
      shots: ["1/1/shot"],
    });
  });

  it("制作副本的短道具名不能借用同镜长名的特写", async () => {
    db.libraryAsset.findMany.mockResolvedValue([
      { id: "a", name: "钥匙", kind: "prop" },
      { id: "b", name: "车钥匙", kind: "prop" },
    ]);
    db.scene.findMany.mockResolvedValue([
      {
        id: "shot",
        order: 1,
        projectId: "copy",
        description: "车钥匙特写，另一串钥匙落地。",
        selectedCharacterIds: [],
        sceneCharacters: [],
      },
    ]);
    const plan = await planCreationAssets("owner", run, ["copy"]);
    expect(plan.selectedAssetIds).toEqual(["b"]);
    expect(plan.decisions.find(({ name }) => name === "钥匙")).toMatchObject({
      selected: false,
      occurrences: 1,
    });
  });

  it("显式空制作清单不回退原稿", async () => {
    const plan = await planCreationAssets("owner", run, []);
    expect(db.timedStoryboardRevision.findFirst).not.toHaveBeenCalled();
    expect(db.scene.findMany).not.toHaveBeenCalled();
    expect(plan.selectedAssetIds).toEqual([]);
  });
});
