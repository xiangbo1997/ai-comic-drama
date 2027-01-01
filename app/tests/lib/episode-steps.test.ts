import { expect, it } from "vitest";
import {
  oneSideMessage,
  readStep,
  stepMessage,
  wantsEveryEpisode,
} from "@/lib/episode-steps";
import { listSummary, sideConflicts } from "@/lib/assets/list-summary";
import { repeatedStops } from "@/lib/screenplay/stop-reason";
import type { EpisodeItem } from "@/lib/assets/episode-list";

it("按钮原话只在完全一致时识别", () => {
  for (const step of [
    "storyboard",
    "images",
    "film",
    "tighten",
    "keep_length",
  ] as const)
    expect(readStep(stepMessage(step, 12))).toEqual({ step, episode: 12 });
  expect(readStep(oneSideMessage(1, "医院腕带", "左手腕"))).toEqual({
    step: "one_side",
    episode: 1,
  });
  expect(readStep("准备第 1 集的参考图，先报价，别的先不做")).toBeUndefined();
  expect(readStep("做到成片")).toBeUndefined();
});

it.each([
  ["一路做到分镜", false],
  ["把第 3 集拍出来", false],
  ["全部集都做到分镜", true],
  ["每集都拆分镜", true],
  ["第1集到第5集都拍出来", true],
  ["第 1 到 5 集", true],
])("%s 是否连着做：%s", (text, every) => {
  expect(wantsEveryEpisode(text)).toBe(every);
});

const item = (value: Partial<EpisodeItem>) =>
  ({ kind: "prop", appearances: [], ...value }) as EpisodeItem;
it("资产清单分三组，不带编号、check 和引文", () => {
  const text = listSummary([
    item({
      name: "C02 母亲",
      kind: "character",
      method: "image",
      reason: "C02 全集出镜，需要固定长相（见 1-1）。「她低头」",
    }),
    item({
      name: "红袋",
      method: "track",
      reason: "标记check，在谁手里要接上",
    }),
    item({ name: "米", method: "describe", reason: "背景" }),
  ]).join("\n");
  expect(text).toContain("- 母亲，全集出镜，需要固定长相");
  expect(text).toContain("照镜头描述就够（1 项）");
  expect(text).not.toMatch(/C02|check|「/u);
});

it("同一条腕带写成左右不同的手腕时单独列出", () => {
  const shots = [
    { label: "1-1 镜 2", visible: "母亲左手腕戴着医院腕带，右手提着米袋" },
    { label: "1-3 镜 1", visible: "医院腕带露在右腕，她把手缩回去" },
    { label: "1-4 镜 1", visible: "儿子的左手腕戴着表" },
  ];
  expect(sideConflicts([{ name: "医院腕带", kind: "prop" }], shots)).toEqual([
    {
      name: "医院腕带",
      sides: [
        { side: "左手腕", shots: ["1-1 镜 2"] },
        { side: "右手腕", shots: ["1-3 镜 1"] },
      ],
    },
  ]);
  expect(
    sideConflicts([{ name: "医院腕带", kind: "prop" }], shots.slice(1))
  ).toEqual([]);
});

it("同一步同一原因连停才算，中间的修订和作者暂停不打断", () => {
  const job = (code?: string, unitKey = "e1") => ({
    artifactKind: "script",
    unitKey,
    ...(code && { stop: { code, stage: "script", at: "" } }),
  });
  const count = (...jobs: ReturnType<typeof job>[]) =>
    repeatedStops({ jobs } as never);
  expect(
    count(
      job("issues_left"),
      job(),
      job("author_paused"),
      job("issues_left"),
      job("issues_left")
    )
  ).toBe(3);
  expect(
    count(job("issues_left"), job(undefined, "e2"), job("issues_left"))
  ).toBe(1);
  expect(count(job("outcome_unknown"))).toBe(0);
});
