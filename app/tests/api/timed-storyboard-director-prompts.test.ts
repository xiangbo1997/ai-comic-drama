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
vi.mock("@/services/ai", async (original) => ({
  ...(await original<typeof import("@/services/ai")>()),
  chatCompletion: stub.complete,
}));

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
const request = (camera = true, lighting = true) =>
  POST(
    new NextRequest("http://localhost/api/timed-storyboard?board=director", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        action: "direct",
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
    expect(system).toContain("使用场景基础光，不变光，画面描述也不补充变光");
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
