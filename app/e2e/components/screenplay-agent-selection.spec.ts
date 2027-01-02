import { expect, test } from "@playwright/test";
import {
  mockStoryCard,
  openMore,
  startFromStory,
  storyCard,
} from "./screenplay-new";
import { WRITING_AGENT_PROFILES } from "../../src/lib/screenplay/writing-agents";
import type { WritingSettings } from "../../src/lib/screenplay/types";

const profile = WRITING_AGENT_PROFILES[0];

// 每个编剧方向都选得到、存得下，手机和电脑都走到。
for (const [width, profile] of [
  [375, WRITING_AGENT_PROFILES[1]],
  [1280, WRITING_AGENT_PROFILES[0]],
  [1280, WRITING_AGENT_PROFILES[1]],
  [375, WRITING_AGENT_PROFILES[2]],
  [1280, WRITING_AGENT_PROFILES[3]],
  [375, WRITING_AGENT_PROFILES[4]],
] as const) {
  test(`短剧编剧 Agent 可选“${profile.name}”，切换体裁保留创作文本（${width}px）`, async ({
    page,
  }) => {
    await page.setViewportSize({ width, height: 900 });
    let submitted: WritingSettings | undefined;
    await page.route("**/api/**", async (route) => {
      const request = route.request();
      const path = new URL(request.url()).pathname;
      if (path === "/api/screenplays" && request.method() === "POST") {
        submitted = request.postDataJSON().settings as WritingSettings;
        return route.fulfill({ json: { id: "writing-1" } });
      }
      return route.fulfill({
        json: path.endsWith("/configs") ? { configs: [] } : [],
      });
    });

    const { asked } = await mockStoryCard(page);
    await page.goto("/screenplay.html?mode=new");
    await openMore(page, "作品类型和字数", "编剧方向", "题材标签和限制");
    const brief = page.getByLabel("你的故事");
    const synopsis = "桂芳拒绝卖房，和周岚一起追查婚房尾款的去向。";
    await brief.fill(synopsis);
    const agent = page.getByLabel("编剧 Agent", { exact: true });
    await expect(agent).toHaveValue("");
    await agent.selectOption(profile.id);
    await expect(agent).toHaveAccessibleDescription(profile.description);
    await expect(brief).toHaveValue(synopsis);

    await page.getByRole("button", { name: "电影", exact: true }).click();
    await expect(agent).toHaveCount(0);
    await page.getByRole("button", { name: "短剧", exact: true }).click();
    await expect(agent).toHaveValue("");
    await expect(brief).toHaveValue(synopsis);
    await agent.selectOption(profile.id);

    await page.getByLabel("有什么一定要或不要的？").fill("桂芳保住老房。");
    await page.locator("summary", { hasText: "创作约束" }).click();
    // 两个入口写的是同一条要求。
    await expect(page.getByLabel("必须遵守", { exact: true })).toHaveValue(
      "桂芳保住老房。"
    );
    await startFromStory(page);
    await expect
      .poll(() => submitted)
      .toMatchObject({
        requirements: synopsis,
        writingAgentId: profile.id,
        storyBrief: { protagonistGoal: storyCard.goal },
        mustKeep: "桂芳保住老房。",
      });
    // 故事卡也按选中的编剧写。
    expect(asked[0]).toMatchObject({ writingAgentId: profile.id });
  });
}

test("选题搜索 Agent 用公开关键词独立检索，并保留手动平台选择", async ({
  page,
}) => {
  let submitted: Record<string, unknown> | undefined;
  await page.route("**/api/**", async (route) => {
    const request = route.request();
    const path = new URL(request.url()).pathname;
    if (path === "/api/screenplays/research") {
      if (request.method() === "POST") submitted = request.postDataJSON();
      return route.fulfill({ json: { status: "processing" } });
    }
    return route.fulfill({
      json: path.endsWith("/configs") ? { configs: [] } : [],
    });
  });

  await page.goto("/screenplay.html?mode=new");
  await openMore(page, "编剧方向");
  await page.getByRole("button", { name: "帮我找选题" }).click();
  const agent = page.getByLabel("编剧 Agent", { exact: true });
  const research = page.getByRole("region", { name: "找选题" });
  const wechat = research.getByRole("checkbox", { name: "微信视频号" });
  const douyin = research.getByRole("checkbox", { name: "抖音" });
  await agent.selectOption(profile.id);
  await expect(wechat).toBeChecked();
  await expect(douyin).not.toBeChecked();
  await douyin.check();
  await agent.selectOption("");
  await agent.selectOption(profile.id);
  await expect(douyin).toBeChecked();
  await expect(
    research.getByRole("checkbox", { name: "快手" })
  ).not.toBeChecked();

  const search = research.getByRole("button", { name: "搜索平台并推荐选题" });
  await expect(search).toBeDisabled();
  await research.getByLabel("关键词").fill("家庭伦理 养老");
  await expect(page.getByLabel("你的故事")).toHaveValue("");
  await search.click();
  await expect
    .poll(() => submitted)
    .toMatchObject({
      keywords: "家庭伦理 养老",
      requirements: "",
      platforms: ["wechat_channels", "douyin"],
      context: {
        writingAgentId: profile.id,
        specification: { medium: "short_drama", episodeCount: 1 },
      },
    });
});
