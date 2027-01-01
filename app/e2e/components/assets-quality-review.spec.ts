import { expect, test } from "@playwright/test";

const createdAt = "2026-12-04T00:00:00Z";
function revision(n: number) {
  const media = {
    id: `media-${n}`,
    variantId: `variant-${n}`,
    contentHash: String(n).repeat(64),
    width: 512,
    height: 512,
    byteSize: 100,
    mimeType: "image/png",
    technicalStatus: "valid",
    source: "upload",
    contentUrl: `/test-${n}.png`,
    createdAt,
    reviews: [
      {
        id: `review-${n}`,
        mediaId: `media-${n}`,
        contentHash: String(n).repeat(64),
        scope: { purpose: "主参考" },
        status: "approved",
        aiStatus: "unknown",
        note: "仅测试限定用途",
        revokedAt: null,
        createdAt,
      },
    ],
  };
  return {
    id: `revision-${n}`,
    number: n,
    definition: { description: `第${n}版蓝色箱体`, style: "写实" },
    source: {},
    contentHash: "a".repeat(64),
    createdAt,
    variants: [
      {
        id: `variant-${n}`,
        revisionId: `revision-${n}`,
        name: "主参考",
        axes: {},
        parentMediaIds: [],
        selectedMediaId: media.id,
        selectionVersion: 1,
        media: [media],
      },
    ],
  };
}
function fixture() {
  const state = {
    id: "state-1",
    instanceId: "instance-1",
    scriptRevisionId: "source-live",
    occurrenceId: "scene-1",
    storyBranchId: "main",
    storyTime: "第1集",
    data: { condition: "完好" },
    contentHash: "d".repeat(64),
    parentStateId: null,
  };
  const instance = {
    id: "instance-1",
    assetId: "asset-1",
    projectId: "project-1",
    revisionId: "revision-2",
    name: "林秀兰的行李箱",
    version: 2,
    states: [state],
  };
  const current = revision(2),
    old = revision(1);
  const asset = {
    id: "asset-1",
    kind: "prop",
    name: "蓝色行李箱",
    version: 2,
    currentRevisionId: current.id,
    createdAt,
    updatedAt: createdAt,
    revision: current,
    revisions: [current, old],
    instances: [instance],
    plans: [],
  };
  const item = {
    instanceId: instance.id,
    revisionId: old.id,
    variantId: "variant-1",
    mediaId: "media-1",
    contentHash: "1".repeat(64),
    startStateRevisionId: state.id,
    endStateRevisionId: state.id,
    required: true,
    scope: { purpose: "主参考" },
  };
  const binding = {
    id: "binding-1",
    sceneId: "scene-1",
    projectId: "project-1",
    version: 1,
    scriptRevisionId: "source-live",
    occurrenceId: "scene-1",
    storyBranchId: "main",
    storyTime: "第1集",
    items: [item],
    contentHash: "e".repeat(64),
    createdAt,
  };
  return { asset, instance, binding };
}
test("独立复核：采用新版后旧绑定仍可显示原参考版本", async ({ page }) => {
  const data = fixture();
  await page.route("**/api/**", (route) => {
    const p = new URL(route.request().url()).pathname;
    if (p.endsWith("asset-bindings"))
      return route.fulfill({
        json: {
          data: {
            version: 1,
            epoch: 1,
            currentBindingId: data.binding.id,
            binding: data.binding,
            history: [data.binding],
          },
        },
      });
    if (p.endsWith("asset-context"))
      return route.fulfill({
        json: {
          data: {
            sourceRevisionId: "source-live",
            instances: [data.instance],
            assets: [data.asset],
          },
        },
      });
    if (p === "/api/ai-models/configs")
      return route.fulfill({ json: { configs: [] } });
    return route.fulfill({ status: 500, json: { error: "未预期接口" } });
  });
  await page.goto("/assets.html?mode=scene");
  await page.getByRole("button", { name: "展开素材绑定" }).click();
  await expect(page.getByLabel("绑定视觉版本")).toHaveValue("variant-1");
  await expect(page.getByLabel("绑定已审参考")).toHaveValue("media-1");
  await expect(page.getByAltText("林秀兰的行李箱绑定参考")).toBeVisible();
});
test("独立复核：未保存变体草稿切页签后仍保留", async ({ page }) => {
  const data = fixture();
  await page.route("**/api/**", (route) => {
    const p = new URL(route.request().url()).pathname;
    if (p === "/api/assets/asset-1")
      return route.fulfill({ json: { data: data.asset } });
    if (p === "/api/projects") return route.fulfill({ json: { items: [] } });
    if (p === "/api/ai-models/configs")
      return route.fulfill({ json: { configs: [] } });
    return route.fulfill({ status: 500, json: { error: "未预期接口" } });
  });
  await page.goto("/assets.html?assetId=asset-1");
  await page.getByRole("button", { name: "变体", exact: true }).click();
  await page.getByLabel("变体名称").fill("待保存的雨淋状态");
  await page.getByRole("button", { name: "视觉候选", exact: true }).click();
  await page.getByRole("button", { name: "变体", exact: true }).click();
  await expect(page.getByLabel("变体名称")).toHaveValue("待保存的雨淋状态");
});

test("独立复核：远端更新不把旧变体草稿切换到新身份基准", async ({ page }) => {
  const data = fixture();
  const historical = data.asset.revisions[1];
  let current = {
    ...data.asset,
    version: 1,
    currentRevisionId: historical.id,
    revision: historical,
    revisions: [historical],
  };
  let submitted: Record<string, unknown> | undefined;
  await page.route("**/api/**", (route) => {
    const p = new URL(route.request().url()).pathname;
    if (p === "/api/assets/asset-1")
      return route.fulfill({ json: { data: current } });
    if (p === "/api/assets/asset-1/variants") {
      submitted = route.request().postDataJSON();
      return route.fulfill({
        status: 409,
        json: { error: "设定版本冲突，请先核对新基准" },
      });
    }
    if (p === "/api/projects") return route.fulfill({ json: { items: [] } });
    if (p === "/api/ai-models/configs")
      return route.fulfill({ json: { configs: [] } });
    return route.fulfill({ status: 500, json: { error: "未预期接口" } });
  });
  await page.goto("/assets.html?assetId=asset-1");
  await page.getByRole("button", { name: "变体", exact: true }).click();
  await page.getByLabel("变体名称").fill("基于旧版的雨淋状态");
  await page.getByLabel("变化说明").fill("只改变湿痕，保持原箱轮廓");
  current = data.asset;
  // 服务器先更新而页面尚未刷新，提交仍须绑定旧版，冲突后保留输入。
  const save = page.getByRole("button", { name: "保存变体设定", exact: true });
  await save.click();
  await expect.poll(() => submitted?.expectedVersion).toBe(1);
  expect(submitted?.revisionId).toBe("revision-1");
  expect(submitted?.parentMediaIds).toEqual(["media-1"]);
  await expect(page.getByLabel("变体名称")).toHaveValue("基于旧版的雨淋状态");
  await expect(page.getByText("设定版本冲突，请先核对新基准")).toBeVisible();
  submitted = undefined;
  await page.getByRole("button", { name: "刷新状态", exact: true }).click();
  await expect(
    page.getByText("别的地方刚改过这一样", { exact: false })
  ).toBeVisible();
  // 已看到远端更新后，只有显式核对并载入新版才可提交。
  await expect(save).toBeDisabled();
  expect(submitted).toBeUndefined();
  await page
    .getByRole("button", { name: "已核对，沿用输入并载入当前版本" })
    .click();
  await expect(page.getByLabel("变体名称")).toHaveValue("基于旧版的雨淋状态");
  await expect(page.getByLabel("变化说明")).toHaveValue(
    "只改变湿痕，保持原箱轮廓"
  );
  await save.click();
  await expect
    .poll(() => submitted)
    .toMatchObject({
      expectedVersion: 2,
      revisionId: "revision-2",
      parentMediaIds: ["media-2"],
    });
  await expect(page.getByText("设定版本冲突，请先核对新基准")).toBeVisible();
});
