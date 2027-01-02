import { beforeEach, expect, it, vi } from "vitest";
import type { CreationRun } from "@/lib/creation-agent";
import {
  clipLimitChoices,
  clipLimitHelp,
  clipWithin,
  videoLimitOf,
} from "@/lib/segment-planning";
import {
  buildTimedEpisode,
  directorSettingsText,
  emptyTimedDocument,
  storyboardSource,
  timedDefaults,
  type TimedOptions,
} from "@/lib/timed-storyboard";
import { resegmentBoard } from "@/lib/timed-storyboard-editing";
import { directScreenplayEpisode } from "@/services/creation-storyboard-director";
import { chatCompletion } from "@/services/ai";
import { getVideoModelCapability } from "@/services/ai/video-capabilities";

vi.mock("@/lib/prisma", () => ({
  prisma: { systemConfig: { findMany: async () => [] } },
}));
vi.mock("@/lib/ai-config", () => ({
  getUserLLMConfig: async () => ({
    configId: "local",
    model: "gpt-test",
    protocol: "openai",
  }),
}));
vi.mock("@/services/ai", () => ({
  chatCompletion: vi.fn(),
  LONG_FORM_LLM_TIMEOUT_MS: 300000,
}));
const chat = vi.mocked(chatCompletion);
const run = {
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
} as CreationRun;
const source =
  "第1集 回信\n1-1 站台\n△她转身。\n小周（电话）：找到了吗？\n△她捡起信封。";
const direct = (options: Partial<TimedOptions> = {}) =>
  directScreenplayEpisode(
    "owner",
    run,
    {
      ...emptyTimedDocument,
      source,
      options: { ...timedDefaults, ...options },
    },
    1,
    [],
    { message: "" }
  );
const sentWith = async (options?: Partial<TimedOptions>) => {
  chat.mockClear();
  const board = await direct(options);
  return { board, system: String(chat.mock.calls[0][0][0].content) };
};

beforeEach(() => {
  chat.mockReset();
  chat.mockImplementation(async (messages) => {
    const input = JSON.parse(String(messages[1].content));
    return JSON.stringify({
      scenes: input.scenes.map(
        (scene: { id: string; units: { id: string }[] }) => ({
          id: scene.id,
          anchor: "信箱在右侧",
          axis: "信箱与人物的连线",
          purpose: {
            understand: "信封找到了",
            visibleAction: "捡起信封",
            change: "从急到松",
          },
          shots: scene.units.map(({ id }) => ({
            units: [id],
            visual: "小林低下头看信封",
            shotSize: "近景",
            camera: "缓推",
            lighting: "侧逆光",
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
          })),
        })
      ),
    });
  });
});

const changes: [string, Partial<TimedOptions>, string][] = [
  ["画幅", { aspect: "16:9" }, "横屏，看得清人物之间的位置"],
  ["方形画幅", { aspect: "1:1" }, "方形画面，人物居中"],
  ["每段视频最长几秒", { clipSec: 10 }, "每段视频最长 10 秒"],
  ["节奏紧凑", { rhythm: "quick" }, "每分钟约 22–32 镜"],
  ["节奏留白", { rhythm: "hold" }, "每分钟约 8–14 镜"],
  ["家庭经营", { route: "family_business" }, "权责道具要看清"],
  ["电影叙事", { route: "cinematic" }, "多用环境、反应和停顿说事"],
  ["加强动作", { dynamic: true }, "动作写出起势、接触和结果"],
  ["关闭运镜", { camera: false }, "仅固定机位"],
  ["关闭灯光", { lighting: false }, "使用场景基础光，不变光"],
  ["对白与声音", { additional: ["sound"] }, "明确同期声、画外声"],
  ["商品演示复核", { additional: ["commerce"] }, "商品演示复核："],
];
it.each(changes)(
  "创作 Agent 拆分镜时，%s 会改变发给模型的要求",
  async (_, options, text) => {
    const before = await sentWith();
    const after = await sentWith(options);
    expect(before.system).not.toContain(text);
    expect(after.system).toContain(text);
    // 分镜页和创作 Agent 共用这一段。
    expect(after.system).toContain(
      directorSettingsText({ ...timedDefaults, ...options })
    );
  }
);

it("空间与连戏默认打开，去掉后不再要求", async () => {
  expect((await sentWith()).system).toContain("空间与连戏：");
  expect((await sentWith({ additional: [] })).system).not.toContain(
    "空间与连戏："
  );
});

it("作者写的导演说明随设置一起发出", async () => {
  await direct({ custom: "多拍手部", extra: "少用特写" });
  const sent = JSON.parse(String(chat.mock.calls[0][0][1].content));
  expect(sent.settings).toMatchObject({
    custom: "多拍手部",
    extra: "少用特写",
  });
});

it("关掉运镜和灯光后，模型照写也会被统一", async () => {
  const shots = (board: Awaited<ReturnType<typeof direct>>) =>
    board.scenes.flatMap((s) => s.segments.flatMap((g) => g.shots));
  expect(shots((await sentWith()).board)[0]).toMatchObject({
    camera: "缓推",
    lighting: "侧逆光",
  });
  const off = await sentWith({ camera: false, lighting: false });
  for (const shot of shots(off.board))
    expect(shot).toMatchObject({
      camera: "static",
      lighting: "沿用场景基础光",
    });
});

it("推荐 15 秒，拍不到 15 秒的模型用它的上限，选过的不超过上限", () => {
  const limit = (protocol: string, model: string) =>
    videoLimitOf(
      model,
      getVideoModelCapability(protocol, model).nativeClipSeconds
    );
  const muse = limit("muse2api", "muse"),
    runway = limit("runway", "gen3a_turbo");
  expect(clipWithin(muse)).toBe(15);
  expect(clipWithin(muse, 25)).toBe(25);
  expect(clipWithin(runway)).toBe(10);
  expect(clipWithin(runway, 15)).toBe(10);
  expect(clipWithin()).toBe(15);
  expect(clipLimitChoices(15, runway).at(-1)?.text).toBe("15 秒（模型拍不到）");
  expect(clipLimitHelp(15, runway)).toContain("会按 10 秒分段");
  expect(clipLimitHelp(25, muse)).toContain("超过 20 秒画质可能下降");
});

it("换模型后重新分段只改分段，不动镜头，放不下的镜头点名", () => {
  const text =
    "第1集 回信\n1-1 站台\n" +
    Array.from({ length: 6 }, (_, i) => `△她第${i + 1}次转身看向站台。`).join(
      "\n"
    );
  const board = buildTimedEpisode(
    storyboardSource({ ...emptyTimedDocument, source: text }).episodes[0],
    timedDefaults
  );
  const shots = (b: typeof board) =>
    b.scenes.flatMap((s) => s.segments.flatMap((g) => g.shots));
  const next = resegmentBoard(board, 10);
  expect(shots(next)).toEqual(shots(board));
  expect(next.options.clipSec).toBe(10);
  const segments = next.scenes.flatMap((s) => s.segments);
  expect(segments.length).toBeGreaterThan(1);
  expect(segments.every((s) => s.endMs - s.startMs <= 10000)).toBe(true);
  const long = structuredClone(board);
  for (const shot of shots(long).slice(-1)) shot.endMs += 9000;
  expect(() => resegmentBoard(long, 10)).toThrow("请先把这一镜改短或拆开");
});
