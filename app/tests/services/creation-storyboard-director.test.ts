import { beforeEach, expect, it, vi } from "vitest";
import type { CreationRun } from "@/lib/creation-agent";
import {
  emptyTimedDocument,
  validateStoryboardDocument,
} from "@/lib/timed-storyboard";
import { directScreenplayEpisode } from "@/services/creation-storyboard-director";
import { TruncatedOutputError } from "@/services/ai/errors";
import { chatCompletion } from "@/services/ai";

const llmConfig = { configId: "local", model: "gpt-test", protocol: "openai" };
// 按内置技能运行，无管理员覆盖。单测不依赖数据库中已安装的技能。
vi.mock("@/lib/prisma", () => ({
  prisma: { systemConfig: { findMany: async () => [] } },
}));
vi.mock("@/lib/ai-config", () => ({
  getUserLLMConfig: async () => llmConfig,
}));
vi.mock("@/services/ai", () => ({
  chatCompletion: vi.fn(),
  LONG_FORM_LLM_TIMEOUT_MS: 300000,
}));

const chat = vi.mocked(chatCompletion);
const run: CreationRun = {
  id: "source",
  status: "ready",
  modelId: "test",
  configId: "local",
  error: null,
  brief: {
    title: "回信",
    requirements: "寻找失物",
    style: "都市",
    audience: "家庭",
    episodeCount: 1,
    seconds: 75,
    aspectRatio: "9:16",
  },
};
const progress = vi.fn(async (_text: string) => {});
const generate = (source: string) =>
  directScreenplayEpisode(
    "owner",
    run,
    { ...emptyTimedDocument, source },
    1,
    [],
    {
      message: "帮开篇排镜头",
      progress,
    }
  );

const short = "第1集 回信\n1-1 站台\n△她转身。\n小周（电话）：找到了吗？";
type Scene = { id: string; units: { id: string }[] };
const shot = (id: string) => ({
  units: [id],
  visual: "小林低下头看信封",
  shotSize: "近景",
  camera: "固定",
  lighting: "日光",
  sound: "车声",
  continuity: "手持信封",
  direction: {
    intent: "发现线索",
    focus: "信封",
    framingReason: "关注反应",
    cameraPosition: "左侧",
    axisSide: "A",
    performance: "抬头",
    cut: "回头时",
    role: "reaction",
    characters: [{ name: "小林", framing: "左" }],
    props: [],
    performanceMs: 1500,
    pauseMs: 100,
    speechRate: 4,
  },
});
function draft(scene: Scene) {
  return {
    id: scene.id,
    anchor: "站牌在右侧",
    axis: "沿站台",
    shots: scene.units.map((u) => shot(u.id)),
  };
}
function answer(content: string) {
  const input = JSON.parse(content);
  return JSON.stringify({ scenes: input.scenes.map(draft) });
}
beforeEach(() => {
  vi.clearAllMocks();
  chat.mockImplementation(async (messages) => answer(messages[1].content));
});

it("分场分段设计，连续承接前镜，逐项覆盖三场 59 个动作和对白，进度可回读", async () => {
  const source = [
    "第1集 回信",
    ...[14, 19, 26].flatMap((count, i) => [
      `1-${i + 1} 站台`,
      ...Array.from({ length: count }, (_, j) =>
        j % 2 ? `小林：第${j}封呢？` : "△她把信翻过来。"
      ),
    ]),
  ].join("\n");
  const board = await generate(source);
  const inputs = chat.mock.calls.map(([messages]) =>
    JSON.parse(messages[1].content)
  );
  expect(inputs.length).toBeGreaterThan(3);
  expect(
    inputs.every(
      (input) => input.scenes.length === 1 && input.scenes[0].units.length <= 16
    )
  ).toBe(true);
  expect(inputs[1].previousShot.visual).toBe("小林低下头看信封");
  expect(inputs.at(-1).continuity).toMatchObject({
    anchor: "站牌在右侧",
    axis: "沿站台",
  });
  const shots = board.scenes.flatMap((s) => s.segments.flatMap((g) => g.shots));
  expect(shots).toHaveLength(59);
  expect(shots.filter((s) => s.dialogue)).toHaveLength(29);
  expect(board.warnings[0]).toContain("超出目标上限");
  expect(board.scenes.map((s) => s.id)).toEqual(["1-1", "1-2", "1-3"]);
  validateStoryboardDocument({
    ...emptyTimedDocument,
    source,
    boards: [board],
  });
  const messages = progress.mock.calls.map(([text]) => text);
  expect(messages[0]).toContain("第 1/3 场");
  expect(messages.at(-1)).toContain("59 镜");
});

it("按对白与出镜角色确定画外声和镜内时间窗，忽略模型猜测的声源和时码", async () => {
  chat.mockImplementationOnce(async (messages) => {
    const result = JSON.parse(answer(messages[1].content));
    result.scenes[0].shots[1].direction.audio = {
      delivery: "onscreen",
      ambient: "环境",
      sfx: "无",
      music: "无",
      speechEndMs: 1,
    };
    return JSON.stringify(result);
  });
  const board = await generate(short);
  const shots = board.scenes[0].segments[0].shots;
  expect(shots[0].direction?.audio?.delivery).toBe("silent");
  expect(shots[1].direction?.audio).toMatchObject({
    delivery: "offscreen",
    speechStartMs: 0,
  });
  expect(shots[1].direction?.audio?.speechEndMs).toBeGreaterThan(1);
  expect(chat).toHaveBeenCalledTimes(1);
});

it("仅对漏项的当前场补正一次，不重跑通过的场次，允许动作与对白同镜", async () => {
  chat
    .mockImplementationOnce(async (messages) => answer(messages[1].content))
    .mockImplementationOnce(async (messages) => {
      const data = JSON.parse(answer(messages[1].content));
      data.scenes[0].shots.pop();
      return JSON.stringify(data);
    })
    .mockImplementationOnce(async (messages) => {
      const data = JSON.parse(answer(messages[1].content));
      const shots = data.scenes[0].shots;
      shots[0].units.push(...shots.pop().units);
      return JSON.stringify(data);
    });
  const board = await generate(
    short + "\n1-2 候车室\n△她接过信。\n小林：是它。"
  );
  expect(
    chat.mock.calls.map(
      ([messages]) => JSON.parse(messages[1].content).scenes[0].id
    )
  ).toEqual(["1-1", "1-2", "1-2"]);
  expect(
    progress.mock.calls.some(([message]) => message.includes("重新设计"))
  ).toBe(true);
  expect(board.scenes[1].segments[0].shots[0]).toMatchObject({
    dialogue: "是它。",
    action: "她接过信。",
  });
});

it.each([
  ["返回格式", () => "private text {"],
  [
    "场号",
    () =>
      JSON.stringify({
        scenes: [draft({ id: "wrong", units: [{ id: "other" }] })],
      }),
  ],
  [
    "原文顺序",
    () =>
      JSON.stringify({
        scenes: [draft({ id: "1-1", units: [{ id: "other" }] })],
      }),
  ],
  [
    "镜长",
    (s: ReturnType<typeof draft>) => {
      s.shots[0].direction.performanceMs = 16000;
      return JSON.stringify({ scenes: [s] });
    },
  ],
  [
    "对白",
    (s: ReturnType<typeof draft>) => {
      s.shots[1].units.push(...s.shots.pop()!.units);
      return JSON.stringify({ scenes: [s] });
    },
  ],
] as const)(
  "持续出现%s错误时指出位置、保留原文并停止",
  async (reason, invalid) => {
    chat.mockImplementation(async (messages) =>
      invalid(draft(JSON.parse(messages[1].content).scenes[0]))
    );
    const failed = generate(short + "\n小林：没有。");
    await expect(failed).rejects.toThrow(
      new RegExp(`第 1 集.*第 1/1 场.*${reason}.*未保存.*编辑并重试`)
    );
    await expect(failed).rejects.not.toThrow("private text");
    expect(chat).toHaveBeenCalledTimes(2);
  }
);

it("模型超时不会重复请求，失去任务归属不再处理下一场", async () => {
  chat.mockRejectedValueOnce(
    new Error("LLM chatCompletion timeout (600000ms)")
  );
  await expect(generate(short)).rejects.toThrow(/第 1 集.*超时.*未保存/);
  expect(chat).toHaveBeenCalledTimes(1);
  progress
    .mockResolvedValueOnce(undefined)
    .mockRejectedValueOnce(new Error("任务状态已变化"));
  await expect(generate(short + "\n1-2 候车室\n△她坐下。")).rejects.toThrow(
    "任务状态已变化"
  );
  expect(chat).toHaveBeenCalledTimes(2);
});

it("截断和格式补正共用一次重试，超长或空稿不会造成重复提交", async () => {
  const truncated = new TruncatedOutputError({
    finishReason: "length",
    partialContent: "不可用半稿",
  });
  // 只剩一处原文时不能再切小，和格式补正共用一次重试。
  const single = "第1集 回信\n1-1 站台\n△她转身。";
  chat.mockRejectedValueOnce(truncated).mockResolvedValueOnce('{"scenes":[]}');
  await expect(generate(single)).rejects.toThrow("返回格式");
  expect(chat).toHaveBeenCalledTimes(2);
  chat.mockResolvedValueOnce('{"scenes":[]}').mockRejectedValueOnce(truncated);
  await expect(generate(single)).rejects.toThrow("未保存");
  expect(chat).toHaveBeenCalledTimes(4);
  await expect(generate("第1集 回信")).rejects.toThrow("没有可用的场次");
  await expect(generate("第2集 回信")).rejects.toThrow("集号不一致");
  expect(chat).toHaveBeenCalledTimes(4);
});
it("同场后段核对失败保留镜号，模型没有返回必填画面时指出具体位置", async () => {
  chat
    .mockImplementationOnce(async (messages) => answer(messages[1].content))
    .mockImplementation(async (messages) => {
      const result = JSON.parse(answer(messages[1].content));
      const shots = result.scenes[0].shots;
      delete shots[shots.length === 1 ? 0 : 1].visual;
      return JSON.stringify(result);
    });
  await expect(generate(short + "\n△她举起信。".repeat(16))).rejects.toThrow(
    /第 2\/2 段.*第 11 镜.*visual/
  );
  expect(chat).toHaveBeenCalledTimes(3);
});

it("真人创作需求覆盖旧工作区的动漫默认值，拒绝导演给下一场改画风", async () => {
  chat.mockImplementationOnce(async (messages) => {
    const response = JSON.parse(answer(messages[1].content));
    response.scenes[0].anchor = "站牌在右侧。日系动画风格，保持构图。";
    return JSON.stringify(response);
  });
  const doc = {
    ...emptyTimedDocument,
    source: short,
    screenplay: { style: "anime" } as NonNullable<
      typeof emptyTimedDocument.screenplay
    >,
  };
  const style = "国产都市写实风格";
  const board = await directScreenplayEpisode(
    "owner",
    { ...run, brief: { ...run.brief, style } },
    doc,
    1,
    []
  );
  expect(JSON.parse(chat.mock.calls[0][0][1].content).style).toBe(style);
  expect(board.scenes[0].anchor).not.toContain("动画风格");
  expect(chat).toHaveBeenCalledTimes(2);
});

it("第二场第五镜用途缺失、别名或自定义标签，按分镜和声源核对，不重发整场", async () => {
  const source =
    short +
    "\n1-2 大厅\n△她点头。\n小林：好。\n小周（电话）：好。\n△信封落地。\n△她抬起头。\n△她捡起信封。";
  chat.mockImplementation(async (messages) => {
    const data = JSON.parse(answer(messages[1].content));
    const scene = data.scenes[0];
    if (scene.id === "1-2") {
      const shots = scene.shots;
      shots[0].direction.role = "POV";
      delete shots[1].direction.role;
      shots[2].direction.role = "聆听的镜头";
      shots[3].direction.role = "insert";
      shots[4].direction.role = "过渡镜头";
      shots[5].direction.role = null;
      shots[5].direction.beat = "prop";
      shots[5].direction.props = ["信封"];
    }
    return JSON.stringify(data);
  });
  const board = await generate(source);
  const shots = board.scenes[1].segments.flatMap((s) => s.shots);
  expect(shots.map((s) => s.direction?.role)).toEqual([
    "pov",
    "speaker",
    "reaction",
    "detail",
    "action",
    "detail",
  ]);
  expect(shots[2].direction?.audio?.delivery).toBe("offscreen");
  expect(shots[4]).toMatchObject({
    id: "1-2/S5",
    action: "她抬起头。",
    visual: "小林低下头看信封",
  });
  expect(chat.mock.calls[0][0][0].content).toContain("direction.role");
  expect(chat).toHaveBeenCalledTimes(2);
  validateStoryboardDocument({
    ...emptyTimedDocument,
    source,
    boards: [board],
  });
});

it("用途补全不能跳过缺失画面和非法结构，补正给出第几镜及约束", async () => {
  chat.mockImplementation(async (messages) => {
    const data = JSON.parse(answer(messages[1].content));
    const shot = data.scenes[0].shots[0];
    shot.direction.role = { text: "不可回显" };
    return JSON.stringify(data);
  });
  await expect(generate(short)).rejects.toThrow(/第 1 镜.*镜头用途/);
  expect(chat).toHaveBeenCalledTimes(2);
  const fix = JSON.parse(chat.mock.calls[1][0][1].content).repair;
  expect(fix).toContain("speaker");
  expect(fix).not.toContain("不可回显");
});

it("格式中断只保留核对通过的分段，恢复复验原文和上限，不重发第一场", async () => {
  const source = short + "\n1-2 候车室\n△她接过信。\n小林：是它。";
  const doc = { ...emptyTimedDocument, source };
  type Part = import("@/services/creation-storyboard-director").StoryboardPart;
  let saved: Part[] = [];
  const attempt = (id: string, parts: Part[]) =>
    directScreenplayEpisode("owner", { ...run, id }, doc, 1, [], {
      message: "保留门口逆光",
      progress,
      resumeParts: parts,
      onInterrupted: (value) => {
        saved = value;
      },
    });
  chat
    .mockImplementationOnce(async (messages) => answer(messages[1].content))
    .mockResolvedValueOnce("未通过的镜头")
    .mockResolvedValueOnce("{}");
  await expect(attempt(run.id, [])).rejects.toThrow("第 2/2 场");
  expect(saved).toHaveLength(1);
  expect(JSON.stringify(saved)).not.toContain("未通过的镜头");
  expect(chat).toHaveBeenCalledTimes(3);
  await expect(attempt("other", saved)).rejects.toThrow("已变化");
  llmConfig.configId = "another-provider";
  try {
    await expect(attempt(run.id, saved)).rejects.toThrow("已变化");
  } finally {
    llmConfig.configId = "local";
  }
  await expect(
    attempt(run.id, [{ ...saved[0], response: "{}" }])
  ).rejects.toThrow("核对");
  expect(chat).toHaveBeenCalledTimes(3);
  const result = await attempt(run.id, saved);
  expect(chat).toHaveBeenCalledTimes(4);
  expect(JSON.parse(chat.mock.calls.at(-1)![0][1].content)).toMatchObject({
    part: "第 1 集第 2/2 场",
    previousShot: { visual: "小林低下头看信封" },
  });
  validateStoryboardDocument({ ...doc, boards: [result] });
});

it("完整字符串中的中文引号、网址和标点原样保留，尾逗号与可选节拍本地修复", async () => {
  const visual = "她念出“找到，归还”并看向 https://example.test/a,]。";
  chat.mockImplementationOnce(async (messages) => {
    const data = JSON.parse(answer(messages[1].content));
    const shots = data.scenes[0].shots;
    shots[0].visual = visual;
    shots[0].direction.beat = "铺垫";
    shots[1].direction.beat = "emotional";
    shots[1].direction.motion = null;
    shots[1].direction.acting = null;
    shots[1].pace = "慢镜";
    return JSON.stringify(data).slice(0, -1) + ",}";
  });
  const result = await generate(short);
  const shots = result.scenes[0].segments.flatMap((s) => s.shots);
  expect(chat).toHaveBeenCalledTimes(1);
  expect(shots[0].visual).toBe(visual);
  expect(shots[0].direction?.beat).toBe("setup");
  expect(shots[1].direction?.beat).toBe("reaction");
  expect(chat.mock.calls[0][1]).toMatchObject({
    disableRetries: true,
    jsonResponse: { schema: { type: "object", additionalProperties: false } },
  });
});

it("单镜字段损坏只请求该镜，周围镜头与原稿保持不变", async () => {
  chat.mockImplementationOnce(async (messages) => {
    const data = JSON.parse(answer(messages[1].content));
    const shots = data.scenes[0].shots;
    shots[0].visual = "保留第一镜的构图";
    shots[1].camera = "";
    shots[2].visual = "保留第三镜的构图";
    return JSON.stringify(data);
  });
  const board = await generate(short + "\n△她点头。");
  const patch = JSON.parse(chat.mock.calls[1][0][1].content);
  expect(patch.scenes[0].units).toHaveLength(1);
  expect(patch.repair).toContain("camera");
  expect(patch.correction.shot.units).toEqual([patch.scenes[0].units[0].id]);
  expect(patch.correction.next.visual).toBe("保留第三镜的构图");
  expect(
    board.scenes[0].segments.flatMap((s) => s.shots).map((s) => s.visual)
  ).toEqual(["保留第一镜的构图", "小林低下头看信封", "保留第三镜的构图"]);
  expect(progress.mock.calls.some(([s]) => s.includes("补正第 2 镜"))).toBe(
    true
  );
});

it("密集段按原文切分，逐段持久化，复验后从精确的剩余单元继续", async () => {
  const doc = {
    ...emptyTimedDocument,
    source:
      "第1集 回信\n1-1 站台" +
      "\n△她把信翻转，再抬起头看向候车室门外的方向。".repeat(16),
  };
  const saved: import("@/services/creation-storyboard-director").StoryboardPart[][] =
    [];
  const checkpoint = vi.fn(async (parts: (typeof saved)[number]) => {
    saved.push([...parts]);
  });
  const runOnce = (resumeParts: (typeof saved)[number]) =>
    directScreenplayEpisode("owner", run, doc, 1, [], {
      message: "按原文",
      progress,
      checkpoint,
      resumeParts,
    });
  const first = await runOnce([]);
  expect(chat).toHaveBeenCalledTimes(2);
  expect(saved.map((v) => v.length)).toEqual([1, 2]);
  const expected = JSON.parse(chat.mock.calls[1][0][1].content);
  expect(expected.scenes[0].units.length).toBeLessThan(16);
  const resumed = await runOnce(saved[0]);
  expect(resumed).toEqual(first);
  expect(chat).toHaveBeenCalledTimes(3);
  expect(JSON.parse(chat.mock.calls[2][0][1].content).scenes).toEqual(
    expected.scenes
  );
});

it("明确拒绝结构化参数时仅回退一次，未知网络中断不重发", async () => {
  chat.mockRejectedValueOnce(
    new Error("LLM API error: 400 response_format json_schema is not supported")
  );
  await generate(short);
  expect(chat.mock.calls[1][1]?.jsonResponse?.schema).toBeUndefined();
  expect(chat).toHaveBeenCalledTimes(2);
  chat.mockRejectedValueOnce(new Error("socket reset private payload"));
  await expect(generate(short)).rejects.toThrow("待核对");
  expect(chat).toHaveBeenCalledTimes(3);
});

it("密集段用同一调用上限，失败与补正不会逐小段放大支出", async () => {
  const doc = {
    ...emptyTimedDocument,
    source: "第1集 回信\n1-1 站台" + "\n△她点头。".repeat(16),
  };
  const trace: import("@/services/creation-storyboard-director").StoryboardTrace =
    { calls: 0, limit: 0, events: [] };
  const checkpoint = vi.fn();
  chat.mockResolvedValueOnce('{"scenes": []}');
  await expect(
    directScreenplayEpisode("owner", run, doc, 1, [], {
      message: "设计",
      trace,
      checkpoint,
    })
  ).rejects.toThrow("已到本轮文字调用上限");
  expect(trace).toMatchObject({
    calls: 2,
    limit: 2,
    events: [{ outcome: "rejected" }, { outcome: "accepted" }],
  });
  expect(chat).toHaveBeenCalledTimes(2);
  expect(checkpoint).toHaveBeenCalledOnce();
});

it("第 6 场写不完时自动切小接着做，不丢前 5 场；中断后从第 6 场的剩余部分继续", async () => {
  const source = [
    "第1集 回信",
    ...Array.from({ length: 8 }, (_, i) => [
      `1-${i + 1} 站台`,
      ...Array.from({ length: 8 }, (_, j) =>
        j % 2 ? `小林：第${j}封呢？` : "△她把信翻过来。"
      ),
    ]).flat(),
  ].join("\n");
  type Part = import("@/services/creation-storyboard-director").StoryboardPart;
  let saved: Part[] = [];
  const history: Part[][] = [];
  const runOnce = (resumeParts?: Part[], message = "按原文") =>
    directScreenplayEpisode(
      "owner",
      run,
      { ...emptyTimedDocument, source },
      1,
      [],
      {
        message,
        resumeParts,
        resumeIfCurrent: true,
        checkpoint: async (parts) => {
          saved = [...parts];
          history.push(saved);
        },
      }
    );
  // 第 6 场超过 2 处原文就写不完。
  chat.mockImplementation(async (messages) => {
    const [scene] = JSON.parse(messages[1].content).scenes;
    if (scene.id === "1-6" && scene.units.length > 2)
      throw new TruncatedOutputError({
        finishReason: "length",
        partialContent: "半稿",
      });
    return answer(messages[1].content);
  });
  const board = await runOnce();
  const shots = board.scenes.flatMap((s) => s.segments.flatMap((g) => g.shots));
  expect(shots).toHaveLength(64);
  const sizes = chat.mock.calls
    .map(([m]) => JSON.parse(m[1].content).scenes[0])
    .filter((s) => s.id === "1-6")
    .map((s) => s.units.length);
  expect(sizes).toEqual([8, 4, 2, 2, 2, 2]);
  validateStoryboardDocument({
    ...emptyTimedDocument,
    source,
    boards: [board],
  });
  // 中断在第 6 场中间，接着做时前面的 7 段不再调用模型。
  const calls = chat.mock.calls.length;
  chat.mockClear();
  const again = await runOnce(history[6]);
  expect(again).toEqual(board);
  expect(chat.mock.calls.length).toBeLessThan(calls);
  const first = JSON.parse(chat.mock.calls[0][0][1].content).scenes[0];
  expect(first.id).toBe("1-6");
  expect(first.units[0].id).toMatch(/5$/);
  // 资料变化时自动从头设计，不让作者重新委托。
  chat.mockClear();
  await runOnce(history[6], "改成冷色调");
  expect(JSON.parse(chat.mock.calls[0][0][1].content).scenes[0].id).toBe("1-1");
});

it("严谨处理控制字符与容器边界，不能误合并数值、补写半句话或吞掉另一对象", async () => {
  const { readStoryboardJSON } =
    await import("@/services/creation-storyboard-response");
  expect(
    readStoryboardJSON('{"a":[{"b":"文字\n原句"}{"b":"原句二"}]}')
  ).toEqual({ a: [{ b: "文字\n原句" }, { b: "原句二" }] });
  expect(() => readStoryboardJSON('{"a":1 2}')).toThrow("格式");
  expect(() => readStoryboardJSON('{"a":"敏感半句')).toThrow("格式");
  expect(() => readStoryboardJSON('{"a":1}{"b":2}')).toThrow("格式");
});

it("先留动作再加对白和停顿，超时给出逐场建议，实测只替换本镜口播且保留锁定原句", async () => {
  const { beatSummary, timedSpeechBudgetMs } =
    await import("@/lib/timed-storyboard");
  const { applyShotEdits } = await import("@/lib/timed-storyboard-editing");
  const board = await generate(short);
  board.options.minSec = 1;
  board.options.maxSec = 2;
  const [a, b] = board.scenes[0].segments.flatMap((g) => g.shots);
  b.locked = true;
  // 模型给的语速偏快，按自然上限每秒 3.5 字留时间。
  expect(b.endMs - b.startMs).toBe(timedSpeechBudgetMs(b, 3.5) + 1600);
  expect(beatSummary(board).delta).toContain("超出目标");
  expect(beatSummary(board).solutions.join("")).toContain("找到了吗");
  const measured = applyShotEdits(
    board,
    { [b.id]: { measuredSpeechMs: 3000 } },
    false
  );
  const [x, y] = measured.scenes[0].segments.flatMap((g) => g.shots);
  expect(x).toEqual(a);
  expect(y.endMs - y.startMs).toBe(4600);
  expect(y.dialogue).toBe(b.dialogue);
  expect(y.locked).toBe(true);
  expect(beatSummary(measured).scenes[0].measured).toBe(1);
});

it("新增分镜要求从下段开始，重放按各段原快照校验，补正不多读或重复计费", async () => {
  type Part = import("@/services/creation-storyboard-director").StoryboardPart;
  const doc = {
    ...emptyTimedDocument,
    source: short + "\n1-2 候车室\n△她接过信。\n小林：是它。",
  };
  let saved: Part[] = [];
  const notes = [
    { id: "a", message: "只拍背影" },
    { id: "b", message: "还是露脸，手不要松开" },
  ];
  const snapshot = vi.fn(async () => (saved.length ? notes : []));
  const runOnce = () =>
    directScreenplayEpisode("owner", run, doc, 1, [], {
      message: "按原文",
      resumeParts: saved,
      inbox: { snapshot, verify: vi.fn() },
      checkpoint: async (parts) => {
        saved = parts;
      },
    });
  chat
    .mockImplementationOnce(async (messages) => answer(messages[1].content))
    .mockResolvedValueOnce("{}");
  await runOnce();
  expect(snapshot).toHaveBeenCalledTimes(2);
  expect(chat).toHaveBeenCalledTimes(3);
  const inputs = chat.mock.calls.map(([m]) => JSON.parse(m[1].content));
  expect(inputs[0]).not.toHaveProperty("authorNotes");
  expect(inputs[1].authorNotes).toEqual(notes.map((n) => n.message));
  expect(inputs[2].authorNotes).toEqual(inputs[1].authorNotes);
  expect(saved[1].notes).toEqual(notes);
  await runOnce();
  expect(snapshot).toHaveBeenCalledTimes(2);
  expect(chat).toHaveBeenCalledTimes(3);
  saved[1] = { ...saved[1], notes: [notes[1]] };
  await expect(runOnce()).rejects.toThrow(/已变化/);
  expect(chat).toHaveBeenCalledTimes(3);
});
