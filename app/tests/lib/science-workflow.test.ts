import { describe, expect, it } from "vitest";
import { AutomationConfigZ } from "@/lib/short-video/automation";
import {
  scienceWorkflowDirection,
  hasRequestedPlatformSource,
} from "@/lib/short-video/science-workflow";
import { automationConfig } from "../fixtures/short-video-automation";
const config = {
  ...automationConfig,
  contentType: "LIFE_PHYSICS",
  videosPerDay: 3,
  sourcePlatforms: ["XIAOHONGSHU"],
  targetPlatform: "XIAOHONGSHU",
  scienceCategory: "SOUND",
};
describe("生活物理定时配置与研究边界", () => {
  it("旧任务仍为抽象打包，不恢复旧AUTO发布意图", () => {
    expect(
      AutomationConfigZ.parse({ ...automationConfig, publishMode: "AUTO" })
    ).toMatchObject({
      contentType: "ABSTRACT",
      deliveryMode: "PACKAGE",
      sourcePlatforms: ["DOUYIN"],
    });
  });
  it("科普无需图片/视频/语音模型或剧情模板，固定三题质量合同", () => {
    expect(
      AutomationConfigZ.parse({
        ...config,
        imageConfigId: "",
        templateId: "",
        renderMode: "video",
        ttsEnabled: true,
      })
    ).toMatchObject({ contentType: "LIFE_PHYSICS" });
    expect(
      AutomationConfigZ.safeParse({ ...config, videosPerDay: 1 }).success
    ).toBe(false);
  });
  it("拒绝空或重复平台、未知场景以及无账号发布", () => {
    for (const patch of [
      { sourcePlatforms: [] },
      { sourcePlatforms: ["XIAOHONGSHU", "XIAOHONGSHU"] },
      { scienceCategory: "MEDICAL" },
      { deliveryMode: "AUTO", accountId: null },
    ]) {
      expect(AutomationConfigZ.safeParse({ ...config, ...patch }).success).toBe(
        false
      );
    }
  });
  it("场景、窗口、排除词、选定Skill正文进入研究约束，同时保留能力与事实门禁", () => {
    const direction = scienceWorkflowDirection(
      AutomationConfigZ.parse({ ...config, excludeKeywords: ["助眠疗效"] }),
      [
        {
          id: "skill",
          name: "波形对照",
          version: 2,
          instructions: "保持同一时间轴对照声波",
        },
      ]
    );
    for (const value of [
      "声音与耳机",
      "小红书",
      "助眠疗效",
      "保持同一时间轴",
      "不能由搜索排名",
      "科学结论另",
      "不增加renderer能力",
      "视频未观看",
    ])
      expect(direction).toContain(value);
  });
  it("必须有实际选定平台引用，拒绝伪域名和其他平台替代", () => {
    for (const url of [
      "https://xiaohongshu.com.evil.test/explore/1",
      "https://example.com/?site=xiaohongshu.com",
      "https://www.douyin.com/video/1",
      "garbage",
      "https://www.xiaohongshu.com/",
      "https://www.xiaohongshu.com/search_result?keyword=物理",
    ])
      expect(hasRequestedPlatformSource(["XIAOHONGSHU"], [{ url }])).toBe(
        false
      );
    expect(
      hasRequestedPlatformSource(
        ["XIAOHONGSHU"],
        [{ url: "https://www.xiaohongshu.com/explore/1" }]
      )
    ).toBe(true);
  });
});
