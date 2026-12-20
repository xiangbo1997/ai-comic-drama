import { expect, test } from "@playwright/test";
import type { AssetSet } from "../../src/lib/assets/sets";
import type {
  AssetMediaSnapshot,
  AssetPlanSnapshot,
  AssetSnapshot,
} from "../../src/lib/assets/types";
import {
  emptyTimedDocument,
  type TimedDocument,
} from "../../src/lib/timed-storyboard";

const date = "2026-12-05T00:00:00Z";
const image: AssetMediaSnapshot = {
  id: "media-1",
  variantId: "base-1",
  contentHash: "a".repeat(64),
  width: 64,
  height: 64,
  byteSize: 24,
  mimeType: "image/png",
  technicalStatus: "valid",
  source: "generated",
  createdAt: date,
  contentUrl:
    "data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7",
  reviews: [],
};
const plan = {
  id: "plan-1",
  assetId: "prop-1",
  variantId: "base-1",
  status: "QUEUED",
  request: { target: "asset" },
  jobs: [],
  error: null,
} as unknown as AssetPlanSnapshot;
const definition = { description: "带缺口的铜钥匙" };
const script =
  "第一集\n1-1 内 夜 店里\n人物：林秀兰\n△林秀兰取出铜钥匙。\n林秀兰：我回来了。";
const set: AssetSet = {
  id: "set-1",
  name: "老字号第一季",
  projectId: "play-1",
  projectTitle: "老字号",
  members: [
    {
      assetId: "prop-1",
      revisionId: "rev-1",
      kind: "prop",
      name: "铜钥匙",
      definition,
      images: [
        {
          variantId: "base-1",
          variantName: "主参考",
          mediaId: "media-1",
          contentHash: image.contentHash,
        },
      ],
    },
  ],
};

for (const [kind, name, label, width] of [
  ["prop", "铜钥匙", "生成道具主图", 375],
  ["location", "店里", "生成主空景", 1366],
] as const) {
  test(`${width}px ${name}从卡片提交，刷新继续等待并支持重试和整套入库`, async ({
    page,
  }) => {
    await page.setViewportSize({ width, height: 900 });
    let current: AssetPlanSnapshot | undefined;
    let calls = 0;
    let saved = false;
    const revision = {
      id: "rev-1",
      number: 1,
      definition,
      source: {},
      contentHash: "revision-hash",
      createdAt: date,
      variants: [
        {
          id: "base-1",
          revisionId: "rev-1",
          name: "主参考",
          role: "base" as const,
          axes: {},
          parentMediaIds: [],
          selectionVersion: 0,
          selectedMediaId: null,
          media: [] as AssetMediaSnapshot[],
        },
      ],
    };
    await page.route("**/api/**", async (route) => {
      const url = new URL(route.request().url());
      if (url.pathname === "/api/projects")
        return route.fulfill({
          json: { items: [{ id: "play-1", title: "老字号" }] },
        });
      if (
        url.pathname === "/api/assets" &&
        route.request().method() === "GET"
      ) {
        expect(url.searchParams.get("scope")).toBe("project");
        expect(url.searchParams.get("projectId")).toBe("play-1");
        const asset: AssetSnapshot = {
          id: "prop-1",
          kind,
          name,
          version: 1,
          currentRevisionId: "rev-1",
          createdAt: date,
          updatedAt: date,
          revision,
          revisions: [revision],
          instances: [],
          plans: current ? [current] : [],
        };
        return route.fulfill({
          json: { data: { items: [asset], total: 1, page: 1, pageSize: 18 } },
        });
      }
      if (url.pathname === "/api/assets/prop-1/generate-main") {
        calls++;
        expect(route.request().postDataJSON()).toEqual({
          expectedVersion: 1,
          operationId: expect.any(String),
        });
        if (calls === 1)
          return route.fulfill({
            status: 400,
            json: { error: "请先在设置中启用图像模型，再重试生成。" },
          });
        current = { ...plan, id: `plan-${calls}` };
        return route.fulfill({ json: { data: current } });
      }
      if (url.pathname === "/api/projects/play-1/asset-sets") {
        expect(route.request().postDataJSON().name).toBe(set.name);
        if (!saved) {
          saved = true;
          return route.fulfill({
            status: 409,
            json: { error: "保存未完成，请重试。" },
          });
        }
        return route.fulfill({ json: { data: set } });
      }
      return route.fulfill({ status: 404 });
    });
    await page.goto(`/project-assets.html?kind=${kind}`);
    await page.getByRole("button", { name: label, exact: true }).click();
    await expect(page.getByRole("alert")).toContainText("启用图像模型");
    await page.getByRole("button", { name: label, exact: true }).click();
    await expect(
      page.getByRole("button", { name: `正在${label}…` })
    ).toBeDisabled();
    await page.reload();
    await expect(
      page.getByRole("button", { name: `正在${label}…` })
    ).toBeDisabled();
    current = {
      ...plan,
      id: "plan-2",
      status: "NEEDS_REVIEW",
      error: "调用失败，可重试。",
    };
    await page.getByRole("button", { name: "刷新状态" }).click();
    await expect(page.getByRole("alert")).toContainText("调用失败");
    await page.getByRole("button", { name: `重试${label}` }).click();
    await expect(
      page.getByRole("button", { name: `正在${label}…` })
    ).toBeDisabled();
    await expect.poll(() => calls).toBe(3);
    current = { ...plan, id: "plan-3", status: "COMPLETED" };
    revision.variants[0].media = [image];
    await page.getByRole("button", { name: "刷新状态" }).click();
    await expect(
      page.getByRole("img", { name: `${name}主图候选` })
    ).toBeVisible();
    await expect(
      page.getByRole("heading", { name: "老字号 · 剧内资产" })
    ).toBeVisible();
    await page.getByRole("button", { name: "整套入库" }).click();
    const dialog = page.getByRole("dialog");
    await dialog.getByLabel("套装名称").fill(set.name);
    await dialog.getByRole("button", { name: "保存资产套装" }).click();
    await expect(dialog.getByRole("alert")).toContainText("请重试");
    await expect(dialog.getByLabel("套装名称")).toHaveValue(set.name);
    await dialog.getByRole("button", { name: "保存资产套装" }).click();
    await expect(
      page.getByText(`「${set.name}」已保存到总资产库，共 1 项。`)
    ).toBeVisible();
    await expect(
      page.getByRole("link", { name: "带此套装去视频创作" })
    ).toHaveAttribute("href", "/editor/play-1?assetSet=set-1");
    expect(
      await page
        .locator("body")
        .evaluate((body) => body.scrollWidth <= window.innerWidth)
    ).toBe(true);
  });
}

test("项目时间分镜先关联整套资产，保存后恢复套装和分场引用", async ({
  page,
}) => {
  let document: TimedDocument = { ...emptyTimedDocument, source: script };
  let version = 0;
  await page.route("**/api/**", async (route) => {
    const url = new URL(route.request().url());
    if (url.pathname === "/api/projects/play-1")
      return route.fulfill({
        json: {
          id: "play-1",
          title: "老字号",
          style: "anime",
          aspectRatio: "9:16",
          scenes: [],
          characters: [],
        },
      });
    if (url.pathname === "/api/projects/play-1/drama-script")
      return route.fulfill({ json: { scripts: [] } });
    if (url.pathname === "/api/assets/sets")
      return route.fulfill({
        json: { data: url.searchParams.has("id") ? set : [set] },
      });
    if (url.pathname === "/api/timed-storyboard") {
      if (route.request().method() === "POST") {
        document = route.request().postDataJSON().document;
        expect(document.assetSet?.id).toBe(set.id);
        expect(document.boards[0].scenes[0].assetIds).toEqual(["prop-1"]);
        expect(document.boards[0].assetSet?.id).toBe(set.id);
        return route.fulfill({ json: { version: ++version } });
      }
      return route.fulfill({
        json: { title: "老字号", source: script, version, document },
      });
    }
    return route.fulfill({ json: [] });
  });
  await page.goto("/project-assets.html?mode=storyboard");
  const generate = page.getByRole("button", { name: "全部生成分镜" });
  await expect(generate).toBeDisabled();
  await page.getByLabel("关联资产套装").selectOption(set.id);
  await expect(
    page.getByText(`已关联「${set.name}」 · 1 项资产`)
  ).toBeVisible();
  await generate.click();
  await expect(page.getByText(/已生成 1 集时序草稿/)).toBeVisible();
  await page.getByRole("button", { name: "保存版本", exact: true }).click();
  await expect(page.getByText("已保存版本 1")).toBeVisible();
  await page.reload();
  await expect(page.getByLabel("关联资产套装")).toHaveValue(set.id);
  await expect(
    page.getByText(`已关联「${set.name}」 · 1 项资产`)
  ).toBeVisible();
});

test("上传剧本的候选保存到本剧，并能回到剧内列表", async ({ page }) => {
  const taskId = "asset-intake-" + "a".repeat(64);
  const tasks = {
    id: taskId,
    label: "老字号.txt",
    status: "COMPLETED",
    createdAt: date,
    workspaceProjectId: "play-1",
    saved: [],
    result: {
      warnings: [],
      decisions: [
        {
          kind: "prop",
          name: "铜钥匙",
          selected: true,
          reason: "贯穿开门动作并在两镜出现。",
          shots: ["第一集/1-1", "第一集/1-2"],
        },
        {
          kind: "location",
          name: "店里",
          selected: false,
          reason: "只作为一次性背景地点，未发现跨镜连续性。",
          shots: ["第一集/1-1"],
        },
      ],
      candidates: [
        {
          id: "candidate-1",
          kind: "prop",
          name: "铜钥匙",
          quote: "铜钥匙",
          evidence: [{ section: "第一集" }],
        },
        {
          id: "candidate-2",
          kind: "location",
          name: "店里",
          quote: "店里",
          evidence: [{ section: "第一集" }],
        },
      ],
    },
  };
  await page.route("**/api/**", async (route) => {
    const url = new URL(route.request().url());
    if (url.pathname === "/api/projects")
      return route.fulfill({
        json: { items: [{ id: "play-1", title: "老字号" }] },
      });
    if (url.pathname === "/api/ai-models/configs")
      return route.fulfill({
        json: {
          configs: [
            {
              id: "llm-1",
              selectedModel: "llm",
              isDefault: true,
              isEnabled: true,
              testStatus: "SUCCESS",
              provider: {
                id: "provider-1",
                name: "测试文字通道",
                category: "LLM",
                models: [{ id: "llm", name: "测试模型" }],
              },
            },
          ],
        },
      });
    if (url.pathname === "/api/assets/script-intake") {
      if (url.searchParams.get("action") === "save") {
        expect(route.request().postDataJSON()).toMatchObject({
          taskId,
          items: [
            { candidateId: "candidate-1", action: "create" },
            { candidateId: "candidate-2", action: "create" },
          ],
        });
        return route.fulfill({
          json: {
            data: [
              {
                id: "prop-1",
                candidateId: "candidate-1",
                kind: "prop",
                name: "铜钥匙",
                action: "create",
              },
              {
                id: "location-1",
                candidateId: "candidate-2",
                kind: "location",
                name: "店里",
                action: "create",
              },
            ],
          },
        });
      }
      if (route.request().method() === "POST") {
        expect(route.request().postDataJSON()).toMatchObject({
          workspaceProjectId: "play-1",
          source: { kind: "upload", filename: "老字号.txt", text: script },
        });
        return route.fulfill({ json: { data: tasks } });
      }
      return route.fulfill({
        json: { data: url.searchParams.get("view") === "task" ? tasks : [] },
      });
    }
    return route.fulfill({ status: 404 });
  });
  await page.goto("/project-assets.html?mode=intake");
  await page.getByLabel("上传剧本文件").setInputFiles({
    name: "老字号.txt",
    mimeType: "text/plain",
    buffer: Buffer.from(script),
  });
  await page.getByRole("button", { name: "分析剧本", exact: true }).click();
  await page.getByText("提取依据 · 保留 1 项 · 略过 1 项").click();
  await expect(page.getByText("贯穿开门动作并在两镜出现。")).toBeVisible();
  await expect(page.getByText("来源 · 第一集/1-1、第一集/1-2")).toBeVisible();
  await page.getByRole("button", { name: "勾选全部待保存候选" }).click();
  await page.getByRole("button", { name: "保存所选资产（2）" }).click();
  await expect(
    page.getByRole("link", { name: "回到剧内资产生成参考图" })
  ).toHaveAttribute("href", "/assets/project/play-1");
});

test("资产库可以按剧名查找套装、查看音色并下载", async ({ page }) => {
  test.setTimeout(75_000);
  const withVoice: AssetSet = {
    ...set,
    members: [
      ...set.members,
      {
        assetId: "actor-1",
        revisionId: "actor-rev-1",
        kind: "character",
        name: "林秀兰",
        definition: { voiceId: "speaker-a", voiceName: "沉稳女声" },
        images: [],
      },
    ],
  };
  await page.route("**/api/**", async (route) => {
    const url = new URL(route.request().url());
    if (url.pathname === "/api/projects")
      return route.fulfill({
        json: { items: [{ id: "play-2", title: "另一部剧" }] },
      });
    if (url.pathname === "/api/assets/sets")
      return route.fulfill({
        json: { data: url.searchParams.has("id") ? withVoice : [set] },
      });
    return route.fulfill({ status: 404 });
  });
  await page.goto("/project-assets.html?mode=sets");
  await page.getByRole("searchbox", { name: "搜索套装或剧名" }).fill("不存在");
  await expect(page.getByText("没有匹配的套装。")).toBeVisible();
  await page.getByRole("searchbox", { name: "搜索套装或剧名" }).fill("老字号");
  await page.getByRole("button", { name: "老字号第一季 老字号" }).click();
  await expect(page.getByText("道具 · 铜钥匙")).toBeVisible();
  await expect(page.getByText("音色 · 沉稳女声")).toBeVisible();
  await expect(
    page.getByRole("link", { name: "下载资产套装" })
  ).toHaveAttribute("href", "/api/assets/file?set=set-1");
});
