import { expect, it, vi } from "vitest";
import { directorLoop } from "@/services/director-loop";
const order = JSON.stringify({ tool: "read_orders", episode: 1 });
const done = JSON.stringify({ intent: "production_status", confidence: 1 });
it("同一轮读取订单和审核后再决定，保留实际回执", async () => {
  const observe = vi.fn(async () => ({ status: "UNKNOWN" })),
    checkpoint = vi.fn();
  const text = await directorLoop(
    async (history) => {
      if (!history.length) return order;
      expect(history[0].result).toEqual({ status: "UNKNOWN" });
      return history.length === 1
        ? JSON.stringify({ tool: "read_reviews", episode: 1 })
        : done;
    },
    observe,
    checkpoint
  );
  expect(text).toBe(done);
  expect(observe).toHaveBeenCalledTimes(2);
  expect(checkpoint).toHaveBeenCalledTimes(2);
});
it("无进展停止，不受理模型传入的账号、金额或执行工具", async () => {
  for (const tool of [
    order,
    '{"tool":"read_orders","episode":1,"userId":"other"}',
    '{"tool":"submit","episode":1,"budget":50}',
  ]) {
    const observe = vi.fn();
    const result = await directorLoop(async () => tool, observe, vi.fn());
    expect(JSON.parse(result).intent).toBe("clarify");
    expect(observe).toHaveBeenCalledTimes(tool === order ? 1 : 0);
  }
});
it("超时后不执行新工具", async () => {
  let now = 0;
  const observe = vi.fn();
  await directorLoop(
    async () => {
      now = 91000;
      return order;
    },
    observe,
    vi.fn(),
    () => now
  );
  expect(observe).not.toHaveBeenCalled();
});
it("写作动作把统一回执交回循环后再收尾", async () => {
  const act = vi.fn(async () => ({
      status: "queued",
      taskId: "writing-job-1",
      version: 8,
    })),
    checkpoint = vi.fn();
  const text = await directorLoop(
    async (history) => {
      if (!history.length) return JSON.stringify({ tool: "start_writing" });
      expect(history[0]).toEqual({
        tool: "start_writing",
        result: { status: "queued", taskId: "writing-job-1", version: 8 },
      });
      return done;
    },
    vi.fn(),
    checkpoint,
    Date.now,
    async () => "v8",
    act
  );
  expect(text).toBe(done);
  expect(act).toHaveBeenCalledWith("start_writing");
  expect(checkpoint).toHaveBeenCalledWith(
    "正在执行start_writing",
    "start_writing"
  );
});

it("新对话每轮只保留一个决定和模型给出的推荐，旧卡仍可按原问题校验", async () => {
  const { parseDirectorDecision } =
    await import("@/services/creation-director-decision");
  const { splitDiscussionChoices } =
    await import("@/services/creation-choices");
  const { formatChoiceReply } = await import("@/lib/creation-choices");
  const questions = [
    {
      question: "结尾落在哪个人物身上？",
      options: [
        { label: "母亲", recommended: true, description: "回应开场的承诺" },
        "女儿",
      ],
    },
    { question: "是否留白？", options: ["留白", "交代清楚"] },
  ];
  const raw = JSON.stringify(questions);
  expect(
    parseDirectorDecision(
      JSON.stringify({ intent: "clarify", confidence: 0.9, questions }),
      "继续设计结尾"
    )
  ).toMatchObject({ questions: [questions[0]] });
  expect(
    splitDiscussionChoices(
      "把决定留到最后一拍。\n<questions>" + raw + "</questions>",
      "single"
    ).questions
  ).toEqual([questions[0]]);
  expect(formatChoiceReply(questions, [0, 1])).toContain("是否留白？ 交代清楚");
});

it("90 秒分段保留已读资料，连续两段无进展时受阻", async () => {
  let now = 0;
  const decide = vi.fn(async () => order);
  const first = await directorLoop(
    decide,
    async () => {
      now = 90001;
      return "正文";
    },
    vi.fn(),
    () => now,
    undefined,
    undefined,
    { observations: [], stalled: 0 }
  ).catch((e) => e);
  expect(first.segment.observations[0].result).toBe("正文");
  const advance = async (segment: typeof first.segment) =>
    directorLoop(
      async (history) => {
        expect(history[0].result).toBe("正文");
        now += 91000;
        return done;
      },
      vi.fn(),
      vi.fn(),
      () => now,
      undefined,
      undefined,
      segment
    );
  const second = await advance(first.segment).catch((e) => e);
  expect(second.segment.stalled).toBe(1);
  await expect(advance(second.segment)).rejects.toThrow("连续两段");
});
