import { directorV2Fixture } from "../fixtures/timed-director-v2";
import {
  applyStoryboardDirection,
  storyboardDirectorInput,
} from "@/services/timed-storyboard-director";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import { POST } from "@/app/api/timed-storyboard/route";
import {
  buildTimedEpisode,
  emptyTimedDocument,
  parseTraditionalScript,
} from "@/lib/timed-storyboard";

const stub = vi.hoisted(() => ({
  complete: vi.fn(),
  latest: vi.fn(),
  findTask: vi.fn(),
  createTask: vi.fn(),
  updateTask: vi.fn(),
  after: vi.fn<(run: () => Promise<void>) => void>(),
}));
vi.mock("next/server", async (importOriginal) => ({
  ...(await importOriginal<typeof import("next/server")>()),
  after: stub.after,
}));
vi.mock("@/lib/auth", () => ({
  auth: async () => ({ user: { id: "director-owner" } }),
}));
vi.mock("@/lib/prisma", () => {
  const db = {
    timedStoryboardRevision: { findFirst: stub.latest },
    generationTask: {
      findFirst: stub.findTask,
      create: stub.createTask,
      update: stub.updateTask,
    },
    $executeRaw: vi.fn(),
  };
  return {
    prisma: {
      ...db,
      $transaction: (run: (tx: typeof db) => unknown) => run(db),
    },
  };
});
vi.mock("@/lib/ai-config", () => ({
  getUserLLMConfig: async () => ({
    model: "director-test",
    protocol: "openai",
  }),
}));
vi.mock("@/lib/rate-limit", () => ({
  rateLimiters: {
    default: async () => ({ success: true }),
    strictPerUser: async () => ({ success: true }),
  },
  rateLimitHeaders: () => ({}),
}));
vi.mock("@/services/ai", () => ({ chatCompletion: stub.complete }));

const source = "第1集\n1-1 修理铺\n△林昭拿起裂开的木盒。\n林昭：别动它。";
const base = buildTimedEpisode(
  parseTraditionalScript(source).episodes[0],
  emptyTimedDocument.options
);
base.scenes[0].segments[0].shots[0].locked = true;
const document = { ...emptyTimedDocument, source, boards: [base] };
const candidate = () => ({
  scenes: base.scenes.map((scene) => ({
    id: scene.id,
    anchor: "修理台与入口的既有空间关系",
    opening: "沿用原稿初始站位",
    shots: scene.segments.flatMap(({ shots }) =>
      shots.map((shot) => ({
        id: shot.id,
        visual: "保持原稿人物持物状态",
        shotSize: "近景",
        camera: "小幅推近",
        lighting: "沿用基础光",
        sound: "原动作对应的木盒摩擦声",
        continuity: "木盒裂纹延续，不自动复原",
      }))
    ),
  })),
});
const request = (camera = true, lighting = true, background = false) =>
  POST(
    new NextRequest("http://localhost/api/timed-storyboard?board=director", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        action: "direct",
        ...(background && { background: true }),
        expectedVersion: 1,
        episodeId: base.episodeId,
        configId: "test-config",
        modelId: "",
        settings: { ...emptyTimedDocument.options, camera, lighting },
      }),
    })
  );

beforeEach(() => {
  vi.clearAllMocks();
  stub.latest.mockResolvedValue({ version: 1, document });
  stub.findTask.mockResolvedValue(null);
  stub.createTask.mockResolvedValue({ id: "director-task" });
  stub.updateTask.mockResolvedValue({});
  stub.complete.mockResolvedValue(JSON.stringify(candidate()));
});

describe("时间分镜导演实际请求", () => {
  it("后台生成先返回回执，模型完成后才写入候选", async () => {
    const response = await request(true, true, true);
    expect(response.status).toBe(202);
    expect(await response.json()).toEqual({ id: "director-task" });
    expect(stub.complete).not.toHaveBeenCalled();
    expect(stub.createTask).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          status: "PROCESSING",
          input: expect.objectContaining({ background: true }),
        }),
      })
    );
    await stub.after.mock.calls[0][0]();
    expect(stub.complete.mock.calls[0][1].timeoutMs).toBe(240_000);
    expect(stub.updateTask).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ status: "COMPLETED" }),
      })
    );
  });

  it("按原稿分别描述运镜、主体、画外人物、累积状态与声音", async () => {
    const response = await request();
    const result = await response.json();
    expect(response.status, JSON.stringify(result)).toBe(200);
    const messages = stub.complete.mock.calls[0][0];
    const system = messages[0].content;
    expect(system).toContain("镜头运动与主体动作分开描述");
    expect(system).toContain("画外人物仅沿用原稿已确认的存在");
    expect(system).toContain("道具持有、开合、损毁及场景破坏状态跨镜累积");
    expect(system).toContain("音效不新增剧情信息");
    expect(system).toContain("不机械填充动态元素或音效层数");
    const payload = JSON.parse(messages[1].content);
    expect(payload.storyboard).toEqual(base);
    const before = base.scenes[0].segments[0].shots;
    const after = result.board.scenes[0].segments[0].shots;
    expect(after[0]).toEqual(before[0]);
    for (const [index, shot] of before.entries()) {
      expect(after[index]).toMatchObject({
        id: shot.id,
        startMs: shot.startMs,
        endMs: shot.endMs,
        ...(shot.action ? { action: shot.action } : {}),
        ...(shot.dialogue
          ? { dialogue: shot.dialogue, speaker: shot.speaker }
          : {}),
      });
    }
  });

  it("关闭运镜和变光时将禁用约束送出并恢复固定机位", async () => {
    const response = await request(false, false);
    const result = await response.json();
    expect(response.status, JSON.stringify(result)).toBe(200);
    const system = stub.complete.mock.calls[0][0][0].content;
    expect(system).toContain("仅固定机位，画面描述也不得加运镜");
    expect(system).toContain("仅使用场景基础光，画面描述也不得补充变光");
    expect(result.board.scenes[0].segments[0].shots[1]).toMatchObject({
      camera: "static",
      lighting: "沿用场景基础光",
    });
  });

  it("版本已变化时拒绝提交，保留原稿且不调用模型", async () => {
    stub.latest.mockResolvedValue({ version: 2, document });
    expect((await request()).status).toBe(409);
    expect(stub.complete).not.toHaveBeenCalled();
    expect(stub.updateTask).not.toHaveBeenCalled();
  });

  it("模型漏镜时返回待核对并记录失败，不把候选当作可用分镜", async () => {
    stub.complete.mockResolvedValue(JSON.stringify({ scenes: [] }));
    const response = await request();
    const result = await response.json();
    expect(response.status).toBe(409);
    expect(result.error).toContain("当前原文和分镜已保留");
    expect(stub.updateTask).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          status: "FAILED",
          error: "结果待核对",
        }),
      })
    );
    expect(document.boards[0]).toEqual(base);
  });
});

describe("漫剧按已保存时序生成导演候选", () => {
  const source = `第1集\n1-1 修理铺\n人物：林昭\n道具：木盒\n△林昭打开木盒，盒面写着“别开。”。\n林昭：晚了。`;
  const options = {
    ...emptyTimedDocument.options,
    skill: "motion_comic" as const,
    minSec: 5,
    maxSec: 6,
  };
  const board = buildTimedEpisode(
    parseTraditionalScript(source).episodes[0],
    options
  );
  const scene = board.scenes[0];
  const shots = scene.segments.flatMap((segment) => segment.shots);
  shots[0].id = "renamed-shot";
  const makeCandidate = () => ({
    scenes: [
      {
        id: scene.id,
        anchor: "林昭在木桌一侧",
        opening: "木盒盖占画面下半部",
        axis: "沿桌边",
        initial: {
          characters: [
            {
              name: "林昭",
              position: "桌前",
              facing: "桌面",
              gaze: "盒盖",
              pose: "站立",
            },
          ],
          props: [
            { name: "木盒", holder: null, position: "桌面", state: "闭合" },
          ],
          light: "桌上侧光",
          background: "修理铺的桌边",
        },
        shots: shots.map(({ id, action }) => ({
          id,
          size: action ? "特写" : "中近景",
          visual: action
            ? "俯见盒盖干净的无字区域"
            : "林昭的下颌微抬，视线留在桌面",
          sound: action ? "铰链一响" : "原声",
          camera: "固定",
          direction: {
            intent: "发现开盒时机",
            focus: action ? "盒盖" : "林昭的视线",
            framingReason: "看清停顿的位置",
            cameraPosition: "桌边侧方",
            axisSide: "A",
            performance: action ? "指尖掀开盒盖" : "抬眼前先停一下",
            cut: action ? "盖子停住时切" : "视线落定时结束",
            role: action ? "detail" : "speaker",
            characters: action ? [] : [{ name: "林昭", framing: "画面中央" }],
            ...(action && { props: [{ name: "木盒" }] }),
          },
          ...(action && {
            lettering: [{ prop: "木盒", top: 0.5 }],
            changes: {
              props: [
                { name: "木盒", holder: null, position: "桌面", state: "打开" },
              ],
            },
          }),
          durationMs: 123,
          dialogue: "替换后的台词。",
        })),
      },
    ],
  });
  const submit = async (response: ReturnType<typeof makeCandidate>) => {
    stub.latest.mockResolvedValue({
      version: 1,
      document: { ...emptyTimedDocument, source, options, boards: [board] },
    });
    stub.complete.mockResolvedValue(JSON.stringify(response));
    const receipt = await POST(
      new NextRequest("http://localhost/api/timed-storyboard?board=director", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          action: "direct",
          background: true,
          expectedVersion: 1,
          episodeId: board.episodeId,
          configId: "test-config",
          modelId: "",
          settings: options,
        }),
      })
    );
    expect(receipt.status).toBe(202);
    await stub.after.mock.calls[0][0]();
    expect(stub.complete).toHaveBeenCalledOnce();
    return stub.updateTask.mock.calls[0][0].data;
  };

  it("保留原镜编号、时码、原文与动作，文字层绑定到可见道具", async () => {
    expect(shots).toHaveLength(2);
    const result = await submit(makeCandidate());
    expect(result.status, result.error).toBe("COMPLETED");
    const payload = JSON.parse(stub.complete.mock.calls[0][0][1].content);
    expect(payload.scenes[0].shots[0].lettering).toEqual(["别开。"]);
    const directed = result.output.scenes[0];
    const actual = directed.segments.flatMap(
      ({ shots }: (typeof scene.segments)[number]) => shots
    );
    const project = ({
      id,
      startMs,
      endMs,
      sourceLine,
      dialogue,
      action,
    }: (typeof shots)[number]) => ({
      id,
      startMs,
      endMs,
      sourceLine,
      dialogue,
      action,
    });
    expect(actual.map(project)).toEqual(shots.map(project));
    expect(actual[0].evidenceLayers?.[0]).toMatchObject({
      text: "别开。",
      prop: "木盒",
      assetId: directed.propAssets[0].assetId,
      sourceLine: shots[0].sourceLine,
      endMs: shots[0].endMs,
    });
    expect(actual[1].stateBefore?.props[0].state).toBe("打开");
  });

  it.each(["漏镜", "重复镜号", "错镜号", "漏文字载体"])(
    "%s 时记录可重试的校验失败",
    async (kind) => {
      const response = makeCandidate();
      const list = response.scenes[0].shots;
      if (kind === "漏镜") list.pop();
      if (kind === "重复镜号") list[1].id = list[0].id;
      if (kind === "错镜号") list[0].id = "different";
      if (kind === "漏文字载体") list[0].lettering = [];
      expect(await submit(response)).toMatchObject({
        status: "FAILED",
        error: expect.stringMatching(/^分镜校验：/),
      });
    }
  );
});

describe("时间分镜导演 V2", () => {
  it("超时后重排而非压缩台词，生成完整的 15 秒导演候选", async () => {
    const { board, candidate, document, options } = directorV2Fixture();
    const over = structuredClone(candidate);
    over.scenes[0].segments[0].shots[3].durationMs = 3000;
    stub.latest.mockResolvedValue({
      version: 1,
      document: {
        ...document,
        boards: [
          {
            ...board,
            options: {
              ...board.options,
              skill: "standard",
              minSec: 60,
              maxSec: 80,
            },
          },
        ],
      },
    });
    stub.complete
      .mockResolvedValueOnce(JSON.stringify(over))
      .mockResolvedValueOnce(JSON.stringify(candidate));
    const response = await POST(
      new NextRequest("http://localhost/api/timed-storyboard?board=director", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          action: "direct",
          expectedVersion: 1,
          episodeId: board.episodeId,
          configId: "test-config",
          modelId: "",
          settings: options,
        }),
      })
    );
    const result = await response.json();
    expect(response.status, JSON.stringify(result)).toBe(200);
    expect(stub.complete).toHaveBeenCalledTimes(2);
    const second = JSON.parse(stub.complete.mock.calls[1][0][1].content);
    expect(second.budget.targetMs).toBe(15000);
    expect(second.replanFeedback).toContain("超出生成段预算");
    const shots = result.board.scenes[0].segments[0].shots;
    expect(shots).toHaveLength(4);
    expect(shots[1]).toMatchObject({
      dialogue: "你签过字。",
      speaker: "林昭",
      direction: { role: "reaction" },
      stateBefore: { props: [{ name: "协议", state: "已摊开" }] },
    });
    expect(shots[0].evidenceLayers[0]).toMatchObject({
      text: "余款三万",
      sourceLine: 4,
      assetId: expect.stringMatching(/^prop-/),
    });
    expect(shots[3].generation.requestSeconds).toBe(3);
  });

  it("验证关联、文字来源和道具状态的回归", () => {
    const { board, episode, candidate, options } = directorV2Fixture();
    const input = storyboardDirectorInput(board, episode, options);
    const check = (value: typeof candidate) =>
      applyStoryboardDirection(board, input, value, options);
    const draft = () => structuredClone(candidate);
    const shots = (value: typeof candidate) =>
      value.scenes[0].segments[0].shots;

    expect(check(candidate).durationMs).toBe(15000);
    const noCast = draft();
    shots(noCast)[1].direction.characters = [];
    expect(() => check(noCast)).toThrow("出镜清单未登记");
    const noProp = draft();
    shots(noProp)[0].direction.props = [];
    expect(() => check(noProp)).toThrow("出镜清单未登记");
    const noEvidence = draft();
    shots(noEvidence)[0].layers = [];
    expect(() => check(noEvidence)).toThrow("缺少可读的证据文字图层");
    const wrongText = draft();
    shots(wrongText)[0].layers[0].text = "余款八万";
    expect(() => check(wrongText)).toThrow("证据文字必须来自");
    const reset = draft();
    shots(reset)[1].changes = { props: reset.scenes[0].initial.props };
    expect(() => check(reset)).toThrow("必须继承上镜");
    const crossing = draft();
    shots(crossing)[1].direction.axisSide = "B";
    expect(() => check(crossing)).toThrow("跨轴");
    const lostLine = draft();
    shots(lostLine)[1].units = [];
    expect(() => check(lostLine)).toThrow("原文单位漏项");
  });
});
