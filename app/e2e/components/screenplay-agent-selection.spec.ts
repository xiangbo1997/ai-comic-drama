import { expect, test } from "@playwright/test";
import { WRITING_AGENT_PROFILES } from "../../src/lib/screenplay/writing-agents";
import type { WritingSettings } from "../../src/lib/screenplay/types";

const profile = WRITING_AGENT_PROFILES[0];

for (const width of [375, 1280]) {
  test(`短剧编剧 Agent 可选，切换体裁保留创作文本（${width}px）`, async ({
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

    await page.goto("/screenplay.html?mode=new");
    const brief = page.getByLabel("故事需求", { exact: true });
    const synopsis = "桂芳拒绝卖房，和周岚一起追查婚房尾款的去向。";
    await brief.fill(synopsis);
    const agent = page.getByLabel("编剧 Agent", { exact: true });
    await expect(agent).toHaveValue("");
    await agent.selectOption(profile.id);
    await expect(agent).toHaveAccessibleDescription(profile.description);
    await expect(brief).toHaveValue(synopsis);

    await page.getByRole("link", { name: "01 项目规格" }).click();
    await page.getByRole("button", { name: "电影", exact: true }).click();
    await expect(agent).toHaveCount(0);
    await page.getByRole("button", { name: "短剧", exact: true }).click();
    await expect(agent).toHaveValue("");
    await expect(brief).toHaveValue(synopsis);
    await agent.selectOption(profile.id);

    const audience = page.getByLabel("核心受众", { exact: true });
    await expect(audience).toBeHidden();
    await page.getByText("细化故事创意", { exact: true }).click();
    await audience.fill("45–65 岁女性");
    await page.getByRole("link", { name: "03 创作要求" }).click();
    const mustKeep = page.getByLabel("必须遵守", { exact: true });
    await expect(mustKeep).toBeHidden();
    await page.getByText("创作约束", { exact: true }).click();
    await mustKeep.fill("桂芳保住老房。");
    await page.getByRole("button", { name: "创建写作草稿" }).click();
    await expect
      .poll(() => submitted)
      .toMatchObject({
        requirements: synopsis,
        writingAgentId: profile.id,
        storyBrief: { audience: "45–65 岁女性" },
        mustKeep: "桂芳保住老房。",
      });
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
  const agent = page.getByLabel("编剧 Agent", { exact: true });
  const research = page.getByRole("region", { name: "选题搜索 Agent" });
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
  await research.getByLabel("公开搜索关键词").fill("家庭伦理 养老");
  await expect(page.getByLabel("故事需求", { exact: true })).toHaveValue("");
  await search.click();
  await expect
    .poll(() => submitted)
    .toMatchObject({
      keywords: "家庭伦理 养老",
      requirements: "",
      platforms: ["wechat_channels", "douyin"],
      context: {
        writingAgentId: profile.id,
        specification: { medium: "short_drama", episodeCount: 12 },
      },
    });
});
