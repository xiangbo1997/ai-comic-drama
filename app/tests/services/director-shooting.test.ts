import { it, expect, vi, beforeEach } from "vitest";
import sharp from "sharp";
import { selectSample } from "@/lib/director-sample";
import { calibrationSummary } from "@/services/director/reviewers/calibration";
import { checkSpeakers } from "@/services/director/reviewers/mouth";
import { museCapabilities } from "@/services/director/tools/shooting";
import {
  cardIntent,
  readShotIntents,
} from "@/services/director/tools/shot-intent";
import { readSceneIntents } from "@/services/director/plan";
import { stableHash } from "@/lib/stable-hash";
import { emptyTimedDocument, type TimedDocument } from "@/lib/timed-storyboard";
import { pilot } from "../fixtures/muse-performance";

vi.mock("@/services/director/plan", () => ({ readSceneIntents: vi.fn() }));
beforeEach(() => vi.clearAllMocks());

it("相同配置连续 60 个独立通过才标为可申请，19 个样片或一次否决仍需作者确认", () => {
  const samples = Array.from({ length: 60 }, () => ({ approved: true }));
  expect(calibrationSummary(samples.slice(0, 19)).ready).toBe(false);
  expect(calibrationSummary(samples.slice(0, 20)).upper95).toBeCloseTo(
    0.139,
    2
  );
  expect(calibrationSummary(samples)).toMatchObject({
    ready: true,
    accepted: 60,
  });
  expect(calibrationSummary(samples).upper95).toBeLessThan(0.05);
  samples[20].approved = false;
  expect(calibrationSummary(samples)).toMatchObject({
    ready: false,
    accepted: 20,
  });
});

it("只报告已配置的网关、平台附件上限和原单能力，不默认宣称续接实测成功", () => {
  expect(
    museCapabilities({ protocol: "muse2api", model: "muse-video" }, 4)
  ).toMatchObject({
    supported: true,
    requestedModel: "muse-video",
    referenceLimit: 10,
    lookupById: true,
    previousVideo: false,
    listRecent: false,
    completed: 4,
  });
  expect(
    museCapabilities({ protocol: "muse2api", model: "other" }, 0)?.supported
  ).toBe(false);
  expect(
    museCapabilities({ protocol: "openai", model: "other" }, 0)
  ).toBeNull();
});

it("选择最高风险的可独立拍摄场次，不能将一场的报价扩大到其它镜头", () => {
  const { cards } = pilot();
  const [one, two] = cards;
  one.id = "one";
  two.id = "two";
  one.shotSources![0].sceneId = "1-1";
  two.shotSources![0].sceneId = "1-2";
  one.direction = undefined;
  two.direction!.shots[0].continuityPlan!.action = "把账本递给她";
  expect(selectSample([one, two])?.scene).toBe("1-2");
  two.predecessorCardId = one.id;
  expect(selectSample([one, two])?.scene).toBe("1-1");
  two.shotSources!.push(one.shotSources![0]);
  expect(selectSample([one, two])).toBeUndefined();
});

it("逐镜只带本镜意图，重写意图后旧分镜阻止核价，跨场误合并阻止提交", async () => {
  const intent = {
    scene: "1",
    purpose: "铺垫",
    visible: ["信封", "手"],
    test: "看清信封",
    question: "谁寄的",
    emotion: "期待",
    continuity: "留在桌面",
  };
  vi.mocked(readSceneIntents).mockResolvedValue([intent]);
  const [card] = pilot().cards;
  const { shotId, episodeId, sceneId } = card.shotSources![0];
  const doc = {
    ...emptyTimedDocument,
    screenplay: { revisionId: "revision" },
    boards: [
      {
        episodeId,
        scenes: [
          {
            id: sceneId,
            intentCoverage: {
              intentHash: stableHash(intent),
              shots: [{ id: shotId, visible: [1] }],
            },
            segments: [{ shots: [{ id: shotId }] }],
          },
        ],
      },
    ],
  } as unknown as TimedDocument;
  const map = await readShotIntents("u", doc);
  expect(cardIntent(card, map)).toMatchObject({
    test: intent.test,
    visible: ["信封"],
  });
  expect(cardIntent(card, map)).not.toHaveProperty("purpose");
  card.shotSources!.push({ ...card.shotSources![0], sceneId: "other" });
  expect(() => cardIntent(card, map)).toThrow("跨越");
  vi.mocked(readSceneIntents).mockResolvedValue([
    { ...intent, visible: ["雨伞"] },
  ]);
  await expect(readShotIntents("u", doc)).rejects.toThrow("已变更");
});

it("测量嘴部邻帧相对周边活动，认错说话人、有遮挡和全画面运动均不能通过", async () => {
  const boxes = [
    { atMs: 1200, name: "甲", x: 250, y: 500, w: 125, h: 62 },
    { atMs: 1200, name: "乙", x: 625, y: 500, w: 125, h: 62 },
  ];
  const visible = ["甲", "乙"];
  const window = { atMs: 1200, offset: 120, expected: "甲", visible };
  const image = async (bg: number, active = false) => {
    const bytes = Buffer.alloc(256 * 256, bg);
    if (active)
      for (let row = 128; row < 144; row++)
        bytes.fill(210, 256 * row + 64, 256 * row + 96);
    return sharp(bytes, { raw: { width: 256, height: 256, channels: 1 } })
      .png()
      .toBuffer();
  };
  const still = await image(40),
    speaking = await image(40, true),
    moving = await image(200);
  const evaluate = async (expected: string, frame: Buffer, mouths = boxes) =>
    (
      await checkSpeakers(
        JSON.stringify({ mouths }),
        [{ ...window, expected }],
        async (at) => (at === 1200 ? frame : still)
      )
    )[0];
  expect((await evaluate("甲", speaking)).status).toBe("matched");
  expect((await evaluate("乙", speaking)).status).toBe("mismatch");
  expect((await evaluate("甲", moving)).status).toBe("uncertain");
  expect((await evaluate("甲", speaking, boxes.slice(1))).status).toBe(
    "uncertain"
  );
  expect((await evaluate("甲", still)).status).toBe("uncertain");
});
