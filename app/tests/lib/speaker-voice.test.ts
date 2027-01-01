import { expect, it } from "vitest";
import { pilot } from "../fixtures/muse-performance";
import { voiceDescription } from "@/lib/voice-casting";
import { museTaskCards } from "@/lib/muse-task-planner";
import { compileVideoBoardCardPrompt } from "@/lib/video-board-shot-mentions";
import { withCharacterVoices } from "@/services/episode-cast";
import { planJimengClip } from "@/lib/jimeng-canvas-plan";
import { prepareDirectorCard } from "@/lib/director-preparation";

it.each([
  ["王秀兰", { description: "68岁，女，农村老太太，儿子35岁" }, "老年女声"],
  ["王建国", { description: "四十多岁，男，王秀兰的儿子" }, "中年男声"],
  ["小满", { description: "8岁，女孩，扎两条辫子" }, "儿童女声"],
  ["林晚", { description: "26岁。母亲是老太太", gender: "女" }, "青年女声"],
  ["奶奶", {}, "老年女声"],
  ["周岩", { description: "60岁，退休工人" }, "老年的声音"],
  ["周岩", { description: "退休工人，话不多" }, undefined],
])("%s 的声音要求来自本人资料", (name, profile, expected) => {
  expect(voiceDescription(name, profile)).toBe(expected);
});

it("导入时只给本镜说话的人写声音要求，并带进各模型的提示词", async () => {
  const source = prepareDirectorCard(pilot().cards[0]).card;
  source.references.forEach((r, n) => (r.alias = "@参考-" + n));
  const speaker =
    source.direction!.shots[0].continuityPlan!.dialogueLines?.[0].speakerId ??
    source.direction!.shots[0].continuityPlan!.speakerId!;
  const db = {
    libraryAsset: {
      findMany: async () => [
        { id: speaker, name: "兰", currentRevisionId: "r1" },
        { id: "旁人", name: "旁人", currentRevisionId: "r2" },
      ],
    },
    libraryAssetRevision: {
      findMany: async () => [
        { id: "r1", definition: { description: "68岁，女，退休工人" } },
        { id: "r2", definition: { description: "8岁，男孩" } },
      ],
    },
  } as unknown as Parameters<typeof withCharacterVoices>[0];
  const [voiced] = await withCharacterVoices(db, "u", [source]);
  expect(voiced.direction!.shots[0].continuityPlan!.voices).toEqual([
    { characterId: speaker, text: "老年女声" },
  ]);
  const [before] = museTaskCards(source, false, true, true);
  const [card] = museTaskCards(voiced, false, true, true);
  const said = "用老年女声、普通话说：“";
  expect(before.prompt).toContain("用普通话说：“");
  expect(card.prompt).toContain(said);
  for (const protocol of ["muse2api", "jimeng-cli"])
    expect(
      compileVideoBoardCardPrompt(card, protocol).submissionPrompt
    ).toContain(said);
  expect(
    compileVideoBoardCardPrompt(
      { ...card, startImageReferenceId: card.references[0].id },
      "kling"
    ).submissionPrompt
  ).toContain(said);
  // 带了本人的声音样本时，只听样本，不再写年龄音色。别人的样本不影响他。
  const sampled = (role?: string) =>
    compileVideoBoardCardPrompt(
      {
        ...card,
        muse: {
          media: [
            {
              id: "11111111-1111-4111-8111-111111111111",
              kind: "audio",
              name: "样本.wav",
              contentHash: "a".repeat(64),
              role,
            },
          ],
        },
      },
      "muse2api"
    ).submissionPrompt;
  const who = card.direction!.shots[0].continuityPlan!.cast.find(
    (c) => c.id === speaker
  )!.name;
  for (const role of [who, undefined]) {
    expect(sampled(role)).not.toContain("老年女声");
    expect(sampled(role)).toContain(who + "用普通话说：“");
    expect(sampled(role)).toContain("@Audio1");
  }
  expect(sampled("旁人")).toContain(said);
  expect(planJimengClip(card, "E01/S01").prompt).toContain(
    "用老年女声、普通话说："
  );
});
