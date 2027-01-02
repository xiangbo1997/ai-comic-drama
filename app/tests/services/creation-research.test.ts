import { expect, it, vi } from "vitest";
import {
  buildTopicScope,
  topicInput,
  topicBrief,
  directionHistory,
} from "@/services/creation-research";
import { creationWritingSettings } from "@/services/creation-agent-artifacts";
import { parseDirectorDecision } from "@/services/creation-director-decision";

const original =
  "我想做一个微信视频号的短剧 大概3分钟左右吧，针对的是中老年人群，下沉剧，女频的家庭伦理的，开头要有吸引力，还有要剧情，还要完播率。女主林兰 13812345678";
const direction = {
  title: "轮班",
  premise: "母亲住院后谁该轮班",
  opening: "儿媳拿出陪护证",
  progression: "女儿赶来换班",
  rationale: "兑现承诺",
  sourceIds: [],
};
it("跨回合继承要求，公开查询只取通用词，正式建稿沿用时长和编剧", () => {
  const scope = buildTopicScope([original, "你可以先搜一下再说"], {
    seconds: 180,
  });
  const input = topicInput(scope);
  expect(input.platforms).toEqual(["wechat_channels"]);
  expect(input.keywords).toMatch(/中老年.*家庭伦理/);
  expect(input.keywords).not.toMatch(/林兰|138|你可以/);
  expect(input.requirements).toContain("完播率");
  expect(input.context?.writingAgentId).toBe("wechat-older-women-family");
  const settings = creationWritingSettings(topicBrief(scope, direction));
  expect(settings.writingAgentId).toBe("wechat-older-women-family");
  expect(settings.specification).toMatchObject({
    episodeCount: 1,
    targetEpisodeSeconds: 180,
  });
  expect(settings.requirements).toContain("儿媳拿出陪护证");
});
it("临时换检索范围不改发行平台，不保留被排除的平台", () => {
  const scope = buildTopicScope([original, "只看快手，别查视频号"], undefined, [
    "kuaishou",
  ]);
  expect(topicInput(scope).platforms).toEqual(["kuaishou"]);
  expect(topicBrief(scope, direction).audience).toContain("视频号");
});
it("新研究动作不授权生产，低置信度需澄清", () => {
  expect(
    parseDirectorDecision(
      '{"intent":"discussion","search":"screenplay","confidence":0.96}',
      "先去查查"
    )
  ).toMatchObject({ intent: "discussion", search: "screenplay" });
  expect(
    parseDirectorDecision(
      '{"intent":"discussion","search":"screenplay","confidence":0.4}',
      "嗯"
    )
  ).toMatchObject({ intent: "clarify" });
});
it("模型回复不可用时，明确的联网选题请求仍进入搜索入口", () => {
  expect(
    parseDirectorDecision(
      "gateway unavailable",
      "请联网搜索选题，查公开网页上的行业报道、榜单和同类短剧"
    )
  ).toMatchObject({
    intent: "discussion",
    search: "screenplay",
    confidence: 0.82,
  });
  expect(
    parseDirectorDecision(
      '{"intent":"discussion","confidence":0.4}',
      "帮我搜一下视频号和中老年女频家庭伦理短剧的公开来源"
    )
  ).toMatchObject({ intent: "discussion", search: "screenplay" });
  expect(
    parseDirectorDecision("not JSON", "先不要联网，讨论一下人物关系")
  ).toMatchObject({ intent: "unavailable", reason: "invalid_json" });
});

vi.mock("@/lib/prisma", () => ({ prisma: {} }));

import {
  reusableAudienceResearch,
  audienceSearchQuery,
} from "@/services/creation-audience";
it("采用后的对话记录标明已选方向", () => {
  const report = {
    keywords: "短剧",
    platforms: [],
    directions: [direction, { ...direction, title: "看病" }],
  };
  expect(directionHistory(report, 1)).toContain("已采用的选题 2《看病》");
  expect(directionHistory(report, 1)).toContain("未确认的选题 1《轮班》");
});
it("受众证据只用于近期同口径的规划，换条件、过期、拒绝或要求重查均不沿用", () => {
  const now = Date.now();
  const research = {
    answer: "已核实",
    sources: [{ title: "调研", url: "https://example.org/report" }],
    retrievedAt: new Date(now).toISOString(),
  };
  const saved = { query: audienceSearchQuery(original), research };
  expect(reusableAudienceResearch(saved, original, "完善全剧", now)).toEqual(
    research
  );
  expect(
    reusableAudienceResearch(saved, original + " 养老", "开始写", now)
  ).toBeUndefined();
  expect(
    reusableAudienceResearch(saved, original, "开始写", now + 7 * 3600000)
  ).toBeUndefined();
  for (const request of ["先不要联网", "请重新搜索"])
    expect(
      reusableAudienceResearch(saved, original, request, now)
    ).toBeUndefined();
});
it("同时要求选题和采用时先澄清，不进行两项操作", () => {
  expect(
    parseDirectorDecision(
      '{"intent":"discussion","directionIndex":1,"search":"screenplay","confidence":0.96}',
      "采用第一个再查"
    )
  ).toMatchObject({ intent: "clarify" });
});

it("各类短剧的题材词能进公开搜索", async () => {
  const { publicTopicTerms } = await import("@/services/creation-research");
  expect(publicTopicTerms("写个规则怪谈短剧，男主叫林昭")).toEqual([
    "规则怪谈",
    "短剧",
  ]);
  expect(audienceSearchQuery("抖音萌宝短剧")).toContain("抖音 萌宝");
});
