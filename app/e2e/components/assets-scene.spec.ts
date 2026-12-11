import { expect, test, type Page } from "@playwright/test";
import type {
  AssetBindingSnapshot,
  AssetInstanceSnapshot,
  AssetSnapshot,
} from "../../src/lib/assets/types";

function context() {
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
  const instance: AssetInstanceSnapshot = {
    id: "instance-1",
    assetId: "asset-1",
    projectId: "project-1",
    revisionId: "revision-1",
    name: "林秀兰的行李箱",
    version: 1,
    states: [state],
  };
  const scope = { purpose: "主参考" };
  const revision = {
    id: "revision-1",
    number: 1,
    definition: { description: "蓝色行李箱" },
    source: {},
    contentHash: "a".repeat(64),
    createdAt: "2026-12-04T00:00:00Z",
    variants: [
      {
        id: "variant-1",
        revisionId: "revision-1",
        name: "主参考",
        axes: {},
        parentMediaIds: [],
        selectedMediaId: "media-1",
        selectionVersion: 1,
        media: [
          {
            id: "media-1",
            variantId: "variant-1",
            contentHash: "b".repeat(64),
            width: 1024,
            height: 1024,
            byteSize: 1000,
            mimeType: "image/png",
            technicalStatus: "valid",
            source: "upload",
            contentUrl: "/test.png",
            createdAt: "2026-12-04T00:00:00Z",
            reviews: [
              {
                id: "review-1",
                mediaId: "media-1",
                contentHash: "b".repeat(64),
                scope,
                status: "approved",
                aiStatus: "unknown",
                note: "已看原图，蓝色箱体比例正确",
                revokedAt: null,
                createdAt: "2026-12-04T00:00:00Z",
              },
            ],
          },
        ],
      },
    ],
  };
  const asset: AssetSnapshot = {
    id: "asset-1",
    kind: "prop",
    name: "蓝色行李箱",
    version: 1,
    currentRevisionId: revision.id,
    createdAt: revision.createdAt,
    updatedAt: revision.createdAt,
    revision,
    revisions: [revision],
    instances: [instance],
    plans: [],
  };
  return {
    sourceRevisionId: "source-live",
    instances: [instance],
    assets: [asset],
  };
}
const config = {
  id: "image-1",
  selectedModel: "image-model",
  isDefault: true,
  isEnabled: true,
  testStatus: "SUCCESS",
  provider: {
    id: "provider-1",
    name: "测试",
    slug: "openai-compatible",
    category: "IMAGE",
    models: [{ id: "image-model", name: "测试图片模型" }],
  },
};
async function setup(
  page: Page,
  data: ReturnType<typeof context>,
  requests: {
    binding?: Record<string, unknown>;
    state?: Record<string, unknown>;
    plan?: Record<string, unknown>;
    confirms: number;
  },
  existing?: AssetBindingSnapshot
) {
  let binding = existing ?? null;
  await page.route("**/api/**", async (route) => {
    const request = route.request(),
      path = new URL(request.url()).pathname;
    const body = request.method() === "GET" ? null : request.postDataJSON();
    if (path === "/api/ai-models/configs")
      return route.fulfill({ json: { configs: [config] } });
    if (path === "/api/projects/project-1/asset-context")
      return route.fulfill({ json: { data } });
    if (path === "/api/scenes/scene-1/asset-bindings") {
      if (body) {
        requests.binding = body;
        binding = {
          ...body,
          id: "binding-1",
          version: 1,
          projectId: "project-1",
          sceneId: "scene-1",
          contentHash: "e".repeat(64),
          createdAt: "2026-12-04T00:00:00Z",
        };
      }
      return route.fulfill({
        json: {
          data: body
            ? binding
            : {
                version: binding?.version ?? 0,
                epoch: 0,
                currentBindingId: binding?.id ?? null,
                binding,
                history: binding ? [binding] : [],
              },
        },
      });
    }
    if (path === "/api/asset-instances/instance-1/states") {
      requests.state = body;
      const next = {
        ...data.instances[0].states[0],
        ...body,
        id: "state-flashback",
      };
      data.instances[0].states.push(next);
      return route.fulfill({ json: { data: next } });
    }
    if (path === "/api/scenes/scene-1/asset-generation-plans") {
      requests.plan = body;
      return route.fulfill({
        json: {
          data: {
            id: "plan-scene",
            assetId: "asset-1",
            variantId: "variant-1",
            version: 1,
            status: "draft",
            planHash: "f".repeat(64),
            maxCalls: 1,
            usedCalls: 0,
            runEpoch: 0,
            error: null,
            jobs: [],
            createdAt: "2026-12-04T00:00:00Z",
            updatedAt: "2026-12-04T00:00:00Z",
            request: {
              configId: "image-1",
              modelId: "image-model",
              count: 1,
              targetSceneId: "scene-1",
              aspectRatio: "9:16",
              prompt: "使用同一个箱子",
              planned: [],
              compiled: [],
              estimatedCredits: 3,
            },
          },
        },
      });
    }
    if (path.endsWith("/confirm")) {
      requests.confirms++;
      return route.fulfill({
        json: { data: { id: "plan-scene", status: "queued" } },
      });
    }
    return route.fulfill({
      status: 500,
      json: { error: `Unexpected ${path}` },
    });
  });
}

test("分镜绑定固定实例、已审用途与起止状态，保存前不能生成", async ({
  page,
}) => {
  const data = context(),
    requests = { confirms: 0 };
  await setup(page, data, requests);
  await page.goto("/assets.html?mode=scene");
  await page.getByRole("button", { name: "展开资产绑定" }).click();
  await page.getByLabel("使用 林秀兰的行李箱").check();
  await expect(
    page.getByRole("button", { name: "查看资产分镜生成计划" })
  ).toBeDisabled();
  await page.getByRole("button", { name: "保存镜头资产绑定" }).click();
  await expect
    .poll(() => (requests as { binding?: unknown }).binding)
    .toMatchObject({
      expectedVersion: 0,
      scriptRevisionId: "source-live",
      items: [
        {
          instanceId: "instance-1",
          revisionId: "revision-1",
          mediaId: "media-1",
          startStateRevisionId: "state-1",
          endStateRevisionId: "state-1",
          scope: { purpose: "主参考" },
        },
      ],
    });
});

test("闪回状态按剧本版本与叙事分支创建，不改写原状态", async ({ page }) => {
  const data = context(),
    requests = { confirms: 0 };
  await setup(page, data, requests);
  await page.goto("/assets.html?mode=scene");
  await page.getByRole("button", { name: "展开资产绑定" }).click();
  await page.getByLabel("使用 林秀兰的行李箱").check();
  await page.getByLabel("叙事分支").fill("flashback");
  await page.getByLabel("叙事时间").fill("三年前");
  await page.getByText("新增此实例的剧情状态", { exact: true }).click();
  await page.getByLabel("物件状况").fill("未拆封完好");
  await page.getByRole("button", { name: "保存状态并用于起始" }).click();
  await expect
    .poll(() => (requests as { state?: unknown }).state)
    .toMatchObject({
      scriptRevisionId: "source-live",
      storyBranchId: "flashback",
      storyTime: "三年前",
      data: { condition: "未拆封完好" },
    });
  expect(data.instances[0].states[0].data.condition).toBe("完好");
  await expect(page.getByLabel("起始状态")).toHaveValue("state-flashback");
});

test("绑定生效后资产计划显式确认，模型与绑定版本进入请求", async ({ page }) => {
  const data = context(),
    requests = { confirms: 0 };
  const binding: AssetBindingSnapshot = {
    id: "binding-1",
    sceneId: "scene-1",
    projectId: "project-1",
    version: 2,
    scriptRevisionId: "source-live",
    occurrenceId: "scene-1",
    storyBranchId: "main",
    storyTime: "第1集",
    items: [
      {
        instanceId: "instance-1",
        revisionId: "revision-1",
        variantId: "variant-1",
        mediaId: "media-1",
        contentHash: "b".repeat(64),
        startStateRevisionId: "state-1",
        endStateRevisionId: "state-1",
        required: true,
        scope: { purpose: "主参考" },
      },
    ],
    contentHash: "e".repeat(64),
    createdAt: "2026-12-04T00:00:00Z",
  };
  await setup(page, data, requests, binding);
  await page.goto("/assets.html?mode=scene");
  await page.getByRole("button", { name: "展开资产绑定" }).click();
  await page.getByRole("button", { name: "查看资产分镜生成计划" }).click();
  await expect
    .poll(() => (requests as { plan?: unknown }).plan)
    .toMatchObject({
      configId: "image-1",
      modelId: "image-model",
      expectedBindingVersion: 2,
      aspectRatio: "9:16",
    });
  expect(requests.confirms).toBe(0);
  await page.getByRole("button", { name: "确认生成资产分镜图" }).click();
  await expect.poll(() => requests.confirms).toBe(1);
});

test("未启用资产库时准确提示，不能显示已准备或触发生成", async ({ page }) => {
  await page.route("**/api/**", (route) =>
    route.fulfill({ status: 503, json: { error: "资产库尚未启用" } })
  );
  await page.goto("/assets.html?mode=scene");
  await expect(page.getByText("资产库尚未启用", { exact: true })).toBeVisible();
  await expect(
    page.getByRole("button", { name: "查看资产分镜生成计划" })
  ).toHaveCount(0);
});
