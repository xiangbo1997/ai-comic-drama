import { expect, it, vi } from "vitest";
import type { CreationRun } from "@/lib/creation-agent";
import {
  assertBoardTiming,
  emptyTimedDocument,
  timedSpeechDelivery,
  validateStoryboardDocument,
} from "@/lib/timed-storyboard";
import {
  directScreenplayEpisode,
  type StoryboardPart,
} from "@/services/creation-storyboard-director";
import {
  applyStoryboardDirection,
  storyboardDirectorInput,
} from "@/services/timed-storyboard-director";
import { directorV2Fixture } from "../fixtures/timed-director-v2";
import { chatCompletion } from "@/services/ai";

// 按内置技能运行，无管理员覆盖。单测不依赖数据库中已安装的技能。
vi.mock("@/lib/prisma", () => ({
  prisma: { systemConfig: { findMany: async () => [] } },
}));
vi.mock("@/lib/ai-config", () => ({
  getUserLLMConfig: async () => ({
    model: "gpt-test",
    configId: "test",
    protocol: "openai",
  }),
}));
vi.mock("@/services/ai", () => ({
  chatCompletion: vi.fn(),
  LONG_FORM_LLM_TIMEOUT_MS: 300000,
}));

const actor = { id: "actor1", name: "孙丽", aliases: ["嫂子"] };
const place = { kind: "location", id: "place1", name: "病房" };
const paper = { kind: "prop", id: "prop1", name: "缴费单" };
const assets = [
  { kind: "character", id: actor.id, name: actor.name },
  place,
  paper,
];
const run: CreationRun = {
  id: "run",
  status: "ready",
  modelId: "test",
  configId: "test",
  error: null,
  brief: {
    title: "病房",
    requirements: "就医",
    style: "真人",
    audience: "家庭",
    episodeCount: 1,
    seconds: 75,
    aspectRatio: "9:16",
  },
};
const doc = {
  ...emptyTimedDocument,
  source: "第1集\n1-1 内 日 病房\n嫂子：你先垫。",
};
const direction = {
  intent: "催促",
  focus: "孙丽",
  framingReason: "看清眼神",
  cameraPosition: "床侧",
  axisSide: "A",
  performance: "孙丽抬头说话",
  cut: "说完切",
  role: "speaker",
  characters: [{ name: "孙丽", framing: "画右" }],
  props: ["缴费单"],
  performanceMs: 1500,
  pauseMs: 100,
};
const shot = {
  units: ["1-1/S1"],
  visual: "孙丽面对病床说话",
  shotSize: "近景",
  camera: "固定",
  lighting: "日光",
  sound: "底声",
  continuity: "持单",
  direction,
};
const scene = { id: "1-1", anchor: "床头", axis: "床侧", shots: [shot] };
const state = {
  characters: [
    {
      name: "嫂子",
      characterId: "forged",
      position: "病床右侧",
      facing: "左",
      gaze: "病床",
      pose: "站立",
      anchorId: "床头",
      screenSide: "right",
    },
  ],
  props: [
    {
      name: "缴费单",
      holder: "嫂子",
      hand: "right",
      position: "胸前",
      state: "平展",
    },
  ],
  locationId: "wrong",
  light: "日光",
  background: "病房",
};
const chat = vi.mocked(chatCompletion);

it("旧版核对回执可回放，不重发付费调用", async () => {
  const response = JSON.stringify({ scenes: [scene] });
  // 取自 P0 之前使用同一输入的本地回执，防止更改模型结构导致旧任务被重复计费。
  const binding =
    "ec1a08073114f653fce76ba5acb9f1e38cb71f99e1b3269a25ca5fe4161ccd7f";
  chat.mockClear();
  const board = await directScreenplayEpisode("owner", run, doc, 1, assets, {
    message: "分镜",
    resumeParts: [{ response, binding }],
  });
  expect(board.scenes[0].segments[0].shots[0].speaker).toBe("嫂子");
  expect(chat).not.toHaveBeenCalled();
});

it("旧回执的分镜内容、绑定摘要或输入变更均拒绝，且不重发", async () => {
  const response = JSON.stringify({ scenes: [scene] });
  const binding =
    "ec1a08073114f653fce76ba5acb9f1e38cb71f99e1b3269a25ca5fe4161ccd7f";
  chat.mockClear();
  for (const [message, part] of [
    ["分镜", { response: response.replace("近景", "全景"), binding }],
    ["分镜", { response, binding: "0".repeat(64) }],
    ["重新分镜", { response, binding }],
  ] as const) {
    await expect(
      directScreenplayEpisode("owner", run, doc, 1, assets, {
        message,
        resumeParts: [part],
      })
    ).rejects.toThrow(/未发起新调用/);
  }
  expect(chat).not.toHaveBeenCalled();
});
it("74724e5 的 v2 回执保留原绑定，拒绝对内容或版本的篡改", async () => {
  // 历史 JSON 在签发时已按当版结构排序，摘要也覆盖原字符串顺序。
  const boundary = {
    locationId: "wrong",
    characters: [
      {
        characterId: "forged",
        anchorId: "床头",
        screenSide: "right",
        name: "嫂子",
        position: "病床右侧",
        facing: "左",
        gaze: "病床",
        pose: "站立",
      },
    ],
    props: [
      {
        name: "缴费单",
        holder: "嫂子",
        position: "胸前",
        state: "平展",
        hand: "right",
      },
    ],
    light: "日光",
    background: "病房",
  };
  const response = JSON.stringify({
    scenes: [
      {
        ...scene,
        shots: [{ ...shot, stateBefore: boundary, stateAfter: boundary }],
      },
    ],
  });
  const part: StoryboardPart = {
    version: 2,
    binding: "8e29d21c8e0dd72e785ab62ef28c4d7f22ccbbc614fe69c1bb3bf7f7cde99b52",
    response,
  };
  const replay = (saved: StoryboardPart) =>
    directScreenplayEpisode(
      "owner",
      run,
      doc,
      1,
      assets,
      { message: "分镜", resumeParts: [saved] },
      new Map([["嫂子", "孙丽"]])
    );
  chat.mockClear();
  const board = await replay(part);
  const first = board.scenes[0].segments[0].shots[0];
  expect(first.stateBefore?.locationId).toBe(place.id);
  expect(first.stateAfter?.continuityVersion).toBeUndefined();
  await expect(
    replay({ ...part, response: response.replace("胸前", "桌上") })
  ).rejects.toThrow(/未发起新调用/);
  await expect(replay({ ...part, version: undefined })).rejects.toThrow(
    /未发起新调用/
  );
  expect(chat).not.toHaveBeenCalled();
});

it("角色称谓只按唯一档案识别，歧义、重名、重复 ID 不猜测", async () => {
  const { resolveIdentity } = await import("@/lib/episode-identity");
  expect(resolveIdentity(" 嫂子（停顿） ", [actor])).toEqual(actor);
  expect(resolveIdentity("孙丽", [actor])).toEqual(actor);
  expect(
    resolveIdentity("嫂子", [
      actor,
      { id: "actor2", name: "陈梅", aliases: ["嫂子"] },
    ])
  ).toBeUndefined();
  expect(
    resolveIdentity("孙丽", [actor, { ...actor, id: "actor2" }])
  ).toBeUndefined();
  expect(
    resolveIdentity("孙丽", [
      actor,
      { id: actor.id, name: "阿梅", aliases: [] },
    ])
  ).toBeUndefined();
  expect(resolveIdentity("孙", [actor])).toBeUndefined();
});

it("区分画外、旁白、无对白和在场别名", () => {
  expect(timedSpeechDelivery("嫂子", "先垫。", ["孙丽"], [actor])).toBe(
    "onscreen"
  );
  expect(timedSpeechDelivery("孙丽", "先垫。", ["嫂子"], [actor])).toBe(
    "onscreen"
  );
  expect(timedSpeechDelivery("嫂子（电话）", "先垫。", ["孙丽"], [actor])).toBe(
    "offscreen"
  );
  expect(timedSpeechDelivery("嫂子", "先垫。", ["王秀兰"], [actor])).toBe(
    "offscreen"
  );
  expect(timedSpeechDelivery("旁白", "她拒绝了。", ["孙丽"], [actor])).toBe(
    "narration"
  );
  expect(timedSpeechDelivery(undefined, undefined, [], [actor])).toBe("silent");
});

it("创作分镜的真实资产、双端状态及署名随分片续做保存", async () => {
  const planned = {
    ...state,
    characters: [
      { ...state.characters[0], leftHand: [], rightHand: "握缴费单" },
    ],
  };
  const value = {
    ...scene,
    shots: [
      {
        ...shot,
        direction: {
          ...direction,
          audioMode: "native",
          lens: "50 mm",
          composition: "前景床尾，孙丽画右",
        },
        stateBefore: planned,
        stateAfter: planned,
      },
    ],
  };
  chat.mockClear().mockResolvedValueOnce(JSON.stringify({ scenes: [value] }));
  let parts: StoryboardPart[] = [];
  const generate = (resumeParts: StoryboardPart[]) =>
    directScreenplayEpisode(
      "owner",
      run,
      doc,
      1,
      assets,
      {
        message: "分镜",
        resumeParts,
        checkpoint: async (value) => {
          parts = value;
        },
      },
      new Map([["嫂子", "孙丽"]])
    );
  const board = await generate([]);
  const first = board.scenes[0].segments[0].shots[0];
  expect(first).toMatchObject({
    speaker: "嫂子",
    speakerId: actor.id,
    dialogue: "你先垫。",
    castIdentities: [actor],
    direction: {
      audio: { delivery: "onscreen" },
      audioMode: "native",
      lens: "50 mm",
      composition: "前景床尾，孙丽画右",
    },
    stateBefore: {
      continuityVersion: 2,
      locationId: place.id,
      characters: [
        {
          name: "孙丽",
          characterId: actor.id,
          leftHand: [],
          rightHand: "握缴费单",
          anchorId: "床头",
          screenSide: "right",
        },
      ],
      props: [{ instanceId: paper.id, holder: "孙丽" }],
    },
    stateAfter: {
      continuityVersion: 2,
      locationId: place.id,
      characters: [{ characterId: actor.id }],
    },
  });
  validateStoryboardDocument({ ...doc, boards: [board] });
  expect(parts[0].version).toBe(4);
  expect(await generate(parts)).toEqual(board);
  await expect(
    generate([
      { ...parts[0], response: parts[0].response.replace("50 mm", "85 mm") },
    ])
  ).rejects.toThrow(/未发起新调用/);
  expect(chat).toHaveBeenCalledTimes(1);
});

it("时间分镜重排用同一角色映射，保留原文署名和声音判断", () => {
  const { episode, board, candidate, options } = directorV2Fixture();
  const speech = episode.scenes[0].lines.find(
    (line) => line.kind === "speech"
  )!;
  speech.speaker = "店主";
  const target = candidate.scenes[0].segments[0].shots[1];
  target.direction.role = "speaker";
  target.direction.characters = [{ name: "林昭", framing: "画右" }];
  target.visual = "林昭面对桌面说话。";
  const result = applyStoryboardDirection(
    board,
    storyboardDirectorInput(board, episode, options),
    candidate,
    options,
    undefined,
    {
      assets: [{ kind: "character", name: "林昭", id: "owner1" }],
      cast: [{ name: "林昭", id: "owner1", aliases: ["店主"] }],
    }
  );
  expect(result.scenes[0].segments[0].shots[1]).toMatchObject({
    speaker: "店主",
    speakerId: "owner1",
    dialogue: "你签过字。",
    direction: { audio: { delivery: "onscreen" } },
  });
  assertBoardTiming(result);
});

it("未出镜的共持人也登记身份，静置时保留 holder:null 及其结构化约束", async () => {
  const son = { id: "actor2", name: "王建国", kind: "character" };
  const shared = {
    ...state,
    props: [
      {
        ...state.props[0],
        holder: null,
        hand: null,
        holders: [
          { name: "嫂子", hand: "left" },
          { name: "王建国", hand: "right" },
        ],
      },
    ],
  };
  const placed = {
    ...state,
    props: [{ ...state.props[0], holder: null, hand: "none", holders: null }],
  };
  const value = {
    ...scene,
    shots: [
      {
        ...shot,
        direction: {
          ...direction,
          lens: null,
          composition: null,
          audioMode: null,
        },
        stateBefore: shared,
        stateAfter: placed,
      },
    ],
  };
  chat.mockClear().mockResolvedValueOnce(JSON.stringify({ scenes: [value] }));
  const board = await directScreenplayEpisode(
    "owner",
    run,
    doc,
    1,
    [...assets, son],
    undefined,
    new Map([["嫂子", "孙丽"]])
  );
  const first = board.scenes[0].segments[0].shots[0];
  expect(first.castIdentities).toContainEqual({
    id: son.id,
    name: son.name,
    aliases: [],
  });
  expect(first.stateBefore?.props[0].holders).toEqual([
    { name: "孙丽", hand: "left" },
    { name: "王建国", hand: "right" },
  ]);
  expect(first.stateAfter?.props[0].holder).toBeNull();
  expect(first.direction?.lens).toBeUndefined();
  expect(first.direction?.composition).toBeUndefined();
  expect(first.direction?.audioMode).toBeUndefined();
  const schema = JSON.stringify(chat.mock.calls[0][1]?.jsonResponse);
  expect(schema).toContain(
    '"holder":{"anyOf":[{"type":"string"},{"type":"null"}]}'
  );
});

it("手动分镜只从本账号、当前作品及有效人物版本取别名", async () => {
  const { workspaceDirectorContext } = await import("@/services/episode-cast");
  const db = {
    writingWorkspace: {
      findFirst: vi
        .fn()
        .mockResolvedValueOnce(null)
        .mockResolvedValue({ operationId: "creation:run" }),
    },
    generationTask: {
      findFirst: vi.fn().mockResolvedValue({
        id: "run",
        output: { result: { assetIds: [actor.id] } },
      }),
    },
    libraryAsset: {
      findMany: vi.fn().mockResolvedValue([
        {
          kind: "character",
          id: actor.id,
          name: actor.name,
          currentRevisionId: "r1",
        },
      ]),
    },
    libraryAssetRevision: {
      findMany: vi
        .fn()
        .mockResolvedValue([
          { asset: { name: actor.name }, definition: { description: "38岁" } },
        ]),
    },
    writingArtifact: {
      findFirst: vi.fn().mockResolvedValue({
        currentRevision: { content: { characters: [actor] } },
      }),
    },
  };
  const client = db as unknown as Parameters<
    typeof workspaceDirectorContext
  >[0];
  expect(
    await workspaceDirectorContext(client, "outsider", "w")
  ).toBeUndefined();
  expect(db.generationTask.findFirst).not.toHaveBeenCalled();
  expect((await workspaceDirectorContext(client, "u", "w"))?.cast).toEqual([
    actor,
  ]);
  expect(db.writingWorkspace.findFirst).toHaveBeenLastCalledWith(
    expect.objectContaining({
      where: { id: "w", userId: "u", deletedAt: null },
    })
  );
  expect(db.generationTask.findFirst.mock.calls[0][0].where.AND).toContainEqual(
    { input: { path: ["userId"], equals: "u" } }
  );
  expect(db.libraryAsset.findMany.mock.calls[0][0].where).toMatchObject({
    userId: "u",
    deletedAt: null,
  });
  expect(db.libraryAssetRevision.findMany.mock.calls[0][0].where).toMatchObject(
    { id: { in: ["r1"] }, asset: { userId: "u", deletedAt: null } }
  );
  expect(db.writingArtifact.findFirst.mock.calls[0][0].where).toMatchObject({
    workspaceId: "w",
    stale: false,
    workspace: { userId: "u", deletedAt: null },
  });
});

it("旧稿新交接时按本作品补身份，真实声源冲突留给导演，不修改来源", async () => {
  const { directorContext, bindMissingIdentities } =
    await import("@/services/episode-cast");
  const { buildTimedEpisode, parseTraditionalScript } =
    await import("@/lib/timed-storyboard");
  const { reviewTimedContinuity } =
    await import("@/lib/video-board-continuity");
  const episode = buildTimedEpisode(
    parseTraditionalScript(doc.source).episodes[0],
    doc.options
  );
  const shot = episode.scenes[0].segments[0].shots[0];
  shot.direction = {
    ...direction,
    role: "speaker",
    axisSide: "A",
    audio: { delivery: "offscreen", ambient: "无", music: "无", sfx: "无" },
  };
  const original = JSON.stringify(episode);
  const copy = bindMissingIdentities(
    episode,
    directorContext(assets, new Map([["嫂子", "孙丽"]]))
  );
  expect(copy.scenes[0].segments[0].shots[0]).toMatchObject({
    speaker: "嫂子",
    speakerId: actor.id,
  });
  expect(reviewTimedContinuity(copy)[0].status).toBe("FAIL");
  expect(JSON.stringify(episode)).toBe(original);
});
