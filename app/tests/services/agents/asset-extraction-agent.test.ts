import { beforeEach, describe, expect, it, vi } from "vitest";
import { buildAssetDecisions } from "@/lib/assets/asset-extraction-decisions";

import type { CreationRun } from "@/lib/creation-agent";
import { planCreationAssets } from "@/services/agents/asset-extraction-agent";

const db = vi.hoisted(() => ({
  generationTask: { findFirst: vi.fn() },
  writingArtifact: { findMany: vi.fn() },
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
  it("未交接的连续剧按正文实际场次提取，排除仅在电话中出现的角色", async () => {
    db.timedStoryboardRevision.findFirst.mockResolvedValue(null);
    db.libraryAsset.findMany.mockResolvedValue([]);
    db.writingArtifact.findMany.mockResolvedValue([
      {
        unitKey: "episode-2",
        currentRevision: {
          text: "出场人物：阿青、小林\n主要道具：钥匙\n场2-1　日内·厨房\n阿青：开门。\n△阿青拿起钥匙。\n场2-2　夜内·厨房\n小林（电话）：好。\n△阿青收起钥匙。",
        },
      },
    ]);
    const serial = {
      ...run,
      workflow: "screenplay",
      writingWorkspaceId: "w",
      result: { screenplayId: "w", episodes: [], storyboardId: "screenplay:w" },
    } as CreationRun;
    const plan = await planCreationAssets("owner", serial);
    expect(db.writingArtifact.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          workspaceId: "w",
          kind: "script",
          workspace: expect.objectContaining({
            userId: "owner",
            deletedAt: null,
          }),
        }),
      })
    );
    expect(plan.decisions.filter((d) => d.selected).map((d) => d.name)).toEqual(
      expect.arrayContaining(["阿青", "厨房", "钥匙"])
    );
    expect(plan.decisions.some((d) => d.selected && d.name === "小林")).toBe(
      false
    );
    expect(plan.summary).toContain("正文");
    db.writingArtifact.findMany.mockClear();
    await planCreationAssets("owner", serial, []);
    expect(db.writingArtifact.findMany).not.toHaveBeenCalled();
  });

  it("对话剧本按场次和实际台词匹配档案，跳过说明、引文、画外音和日常道具", async () => {
    db.libraryAsset.findMany.mockResolvedValue([
      { kind: "character", name: "小北", id: "cast" },
      { kind: "character", name: "播音员", id: "voice" },
      { kind: "location", name: "城南车站大厅", id: "hall" },
      { kind: "location", name: "街角书店", id: "shop" },
      { kind: "prop", name: "车票", id: "ticket" },
      { kind: "prop", name: "纸杯", id: "cup" },
    ]);
    db.writingArtifact.findMany.mockResolvedValue([
      {
        unitKey: "episode-1",
        currentRevision: {
          text: [
            "## 第一场：错过",
            "**场景：城南车站·大厅·日·内**",
            "**人物：小北、播音员**",
            "**预计时长：30秒**",
            "桌角摆着纸杯。",
            "【车票特写】",
            "金额：**15 元**",
            "**小北（叹息）：**",
            "",
            "“来不及了。”",
            "> 旅客：请勿遗失车票。",
            "### 回忆一：街角书店·夜",
            "灯光亮起。",
            "远处有人看书。",
            "**播音员（画外音）：**",
            "“列车即将出发。”",
            "### 片尾字幕",
            "> 小张：明天见。",
          ].join("\n"),
        },
      },
    ]);
    const draft = {
      ...run,
      workflow: "screenplay",
      writingWorkspaceId: "w",
      result: { ...run.result!, screenplayId: "w", episodes: [] },
    } as CreationRun;
    const plan = await planCreationAssets("owner", draft);
    expect(plan.decisions.map((d) => d.name).sort()).toEqual(
      ["小北", "播音员", "城南车站大厅", "街角书店", "车票", "纸杯"].sort()
    );
    expect(plan.selectedAssetIds.sort()).toEqual([
      "cast",
      "hall",
      "shop",
      "ticket",
    ]);
  });

  it("单集标准格式的无台词演员和重复出现的场景按正文匹配，不把电话声算作出镜", async () => {
    db.libraryAsset.findMany.mockResolvedValue([
      { kind: "character", name: "小北", id: "cast" },
      { kind: "character", name: "小南", id: "voice" },
      { kind: "location", name: "车站大厅", id: "hall" },
    ]);
    db.writingArtifact.findMany.mockResolvedValue([
      {
        unitKey: "episode-1",
        currentRevision: {
          text: "场1-1 日内·车站大厅\n△小北把手机凑近耳边。\n小南（电话）：来吗？\n△小北点点头。",
        },
      },
    ]);
    const draft = {
      ...run,
      workflow: "screenplay",
      writingWorkspaceId: "w",
      result: { ...run.result!, screenplayId: "w", episodes: [] },
    } as CreationRun;
    const plan = await planCreationAssets("owner", draft);
    expect(plan.selectedAssetIds.sort()).toEqual(["cast", "hall"]);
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
