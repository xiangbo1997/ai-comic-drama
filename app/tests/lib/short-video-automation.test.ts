import { describe, expect, it } from "vitest";
import {
  AutomationConfigZ,
  dailyTime,
  localDay,
  nextDailyTime,
} from "@/lib/short-video/automation";
import {
  operationId,
  eligibleIdeas,
  automationChoices,
} from "@/services/short-video/automation-helpers";
import { automationConfig } from "../fixtures/short-video-automation";
import type { HotReport } from "@/lib/short-video/hot-discovery";

describe("每日任务配置", () => {
  it("拒绝无效时区、时刻、数量、预算和缺失视频/配音模型", () => {
    for (const patch of [
      { timeZone: "bad/zone" },
      { runAt: "25:00" },
      { videosPerDay: 0 },
      { dailyMaxCredits: -1 },
      { renderMode: "video" },
      { ttsEnabled: true },
    ])
      expect(
        AutomationConfigZ.safeParse({ ...automationConfig, ...patch }).success
      ).toBe(false);
    expect(AutomationConfigZ.parse(automationConfig)).toMatchObject({
      renderMode: "motion",
    });
  });
  it("无需账号或发布时间即可自动生成包，旧自动发布配置仅兼容为打包", () => {
    const {
      accountId: _account,
      publishAt: _time,
      ...config
    } = automationConfig;
    void _account;
    void _time;
    expect(
      AutomationConfigZ.parse({ ...config, publishMode: "PACKAGE" })
    ).toMatchObject({ accountId: null, publishMode: "PACKAGE" });
    expect(
      AutomationConfigZ.parse({ ...automationConfig, publishMode: "AUTO" })
    ).toMatchObject({ publishMode: "PACKAGE" });
  });
  it("拒绝绕过字段和空搜索方向", () => {
    expect(
      AutomationConfigZ.safeParse({ ...automationConfig, query: " " }).success
    ).toBe(false);
    expect(
      AutomationConfigZ.safeParse({ ...automationConfig, userId: "other" })
        .success
    ).toBe(false);
  });
});
describe("每日任务调度", () => {
  it("已联网研究时优先AI单一推荐，不被泛化规则草案抢先", () => {
    const report = {
      ideas: [{ id: "rule", topicId: "t", title: "食物打工", outline: "打工" }],
      topics: [
        {
          id: "t",
          title: "来一份DJ炒饭",
          platform: "DOUYIN",
          url: "https://example.com/topic",
        },
      ],
      ai: {
        answer: "首推来一份DJ炒饭",
        sources: [{ url: "https://example.com/article" }],
      },
    } as HotReport;
    expect(automationChoices(report, [], [], 1)[0].ideaId).toBe(
      "ai-recommendation"
    );
    expect(automationChoices(report, ["DJ炒饭"], [], 1)).toEqual([]);
    report.memeEvidence = {
      topicTitle: "来一份DJ炒饭",
      mechanismStatus: "TITLE_ONLY",
      mechanism: null,
      evidence: [],
      recognitionAnchors: [],
      adaptationBoundary: "原创",
    };
    const key = automationChoices(report, [], [], 1)[0].topicKey;
    report.ai!.answer = "同一话题换措辞：DJ炒饭";
    expect(automationChoices(report, [], [], 1)[0].topicKey).toBe(key);
    expect(automationChoices(report, [], [key], 1)).toEqual([]);
  });
  it("按北京时间跨UTC日期调度，错过的天数不补跑", () => {
    const now = new Date("2026-11-24T01:01:00Z");
    expect(localDay(now, "Asia/Shanghai")).toBe("2026-11-24");
    expect(nextDailyTime(now, "09:00", "Asia/Shanghai").toISOString()).toBe(
      "2026-11-25T01:00:00.000Z"
    );
    expect(
      dailyTime("2026-11-24", "20:00", "Asia/Shanghai")?.toISOString()
    ).toBe("2026-11-24T12:00:00.000Z");
  });
  it("夏令时跳过不存在时刻，重复时刻选择第一次", () => {
    expect(dailyTime("2026-03-08", "02:30", "America/New_York")).toBeNull();
    expect(
      nextDailyTime(
        new Date("2026-03-08T06:00:00Z"),
        "02:30",
        "America/New_York"
      ).toISOString()
    ).toBe("2026-03-09T06:30:00.000Z");
    expect(
      dailyTime("2026-11-01", "01:30", "America/New_York")?.toISOString()
    ).toBe("2026-11-01T05:30:00.000Z");
  });
  it("每一步生成稳定且不同的UUID，便于崩溃后读取原收据", () => {
    expect(operationId("day", "script")).toMatch(
      /^[0-9a-f]{8}-[0-9a-f]{4}-5[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/
    );
    expect(operationId("day", "script")).toBe(operationId("day", "script"));
    expect(operationId("day", "script")).not.toBe(operationId("day", "render"));
  });
  it("排除已用话题、重复来源与禁用关键词；来源缺失不能生成", () => {
    const report = {
      ideas: [
        { id: "a", topicId: "t1", title: "猫咪打工", outline: "会议" },
        { id: "b", topicId: "t2", title: "猫咪打工", outline: "会议" },
        { id: "c", topicId: "t3", title: "火锅", outline: "辣" },
        { id: "d", topicId: "missing", title: "无来源", outline: "" },
      ],
      topics: [
        {
          id: "t1",
          title: "猫咪打工",
          url: "https://example.com/1",
          platform: "DOUYIN",
        },
        {
          id: "t2",
          title: "猫咪打工",
          url: "https://example.com/1",
          platform: "DOUYIN",
        },
        {
          id: "t3",
          title: "火锅",
          url: "https://example.com/3",
          platform: "DOUYIN",
        },
      ],
    };
    const all = eligibleIdeas(report, [], []);
    expect(all).toHaveLength(2);
    expect(eligibleIdeas(report, ["辣"], [all[0].topicKey])).toHaveLength(0);
  });
});
