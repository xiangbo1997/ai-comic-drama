import { expect, test, type Page } from "@playwright/test";
import type {
  AssetSnapshot,
  AssetPlanSnapshot,
} from "../../src/lib/assets/types";

function character(approved = true): AssetSnapshot {
  const createdAt = "2026-12-10T08:00:00Z";
  const contentHash = "a".repeat(64);
  const base = {
    id: "base",
    revisionId: "rev-1",
    name: "基础定妆",
    role: "base" as const,
    axes: {},
    parentMediaIds: [],
    selectedMediaId: "identity",
    selectionVersion: 1,
    media: [
      {
        id: "identity",
        variantId: "base",
        contentHash,
        width: 1024,
        height: 1536,
        byteSize: 1,
        mimeType: "image/png",
        technicalStatus: "valid" as const,
        source: "upload" as const,
        contentUrl: "/identity.png",
        createdAt,
        reviews: approved
          ? [
              {
                id: "review",
                mediaId: "identity",
                contentHash,
                scope: { purpose: "基础定妆" },
                status: "approved" as const,
                aiStatus: "unknown" as const,
                note: "核对身份与服装",
                revokedAt: null,
                createdAt,
              },
            ]
          : [],
      },
    ],
  };
  const revision = {
    id: "rev-1",
    number: 1,
    definition: { description: "林秀兰，短发，深蓝外套" },
    source: { kind: "manual" },
    contentHash,
    createdAt,
    variants: [base],
  };
  return {
    id: "character-1",
    kind: "character",
    name: "林秀兰",
    version: 1,
    currentRevisionId: revision.id,
    createdAt,
    updatedAt: createdAt,
    revision,
    revisions: [revision],
    instances: [],
    plans: [],
  };
}

const config = {
  id: "image-1",
  selectedModel: "image-model",
  isDefault: true,
  isEnabled: true,
  testStatus: "SUCCESS",
  provider: {
    id: "provider",
    name: "图片通道",
    slug: "openai-compatible",
    category: "IMAGE",
    models: [{ id: "image-model", name: "图片模型" }],
  },
};

async function mock(
  page: Page,
  state: { value: AssetSnapshot },
  handle?: (path: string, body: Record<string, unknown>) => Promise<unknown>
) {
  await page.route("**/api/**", async (route) => {
    const path = new URL(route.request().url()).pathname;
    if (route.request().method() !== "GET" && handle) {
      const result = await handle(path, route.request().postDataJSON());
      if (result) return route.fulfill({ json: { data: result } });
    }
    if (path === "/api/ai-models/configs")
      return route.fulfill({ json: { configs: [config] } });
    if (path === "/api/assets/image-options")
      return route.fulfill({
        json: {
          data: {
            options: [{ value: "2:3", label: "2:3 竖图", size: "1024x1536" }],
            maxReferences: 2,
          },
        },
      });
    if (path === "/api/projects") return route.fulfill({ json: { items: [] } });
    if (path === "/api/assets")
      return route.fulfill({
        json: {
          data: {
            items: [state.value],
            total: 1,
            page: 1,
            pageSize: 20,
          },
        },
      });
    if (path === "/api/assets/character-1")
      return route.fulfill({ json: { data: state.value } });
    if (path === "/api/assets/character-1/usage")
      return route.fulfill({
        json: {
          data: { instances: [], bindings: [], renders: [] },
        },
      });
    return route.fulfill({ json: { data: [] } });
  });
}

for (const width of [375, 1440]) {
  test(`${width}px 从角色卡补独立视角，保存等待、后台等待与刷新恢复`, async ({
    page,
  }) => {
    await page.setViewportSize({ width, height: 900 });
    const state = { value: character() };
    let releaseSave!: () => void;
    const saveGate = new Promise<void>((resolve) => {
      releaseSave = resolve;
    });
    let releaseConfirm!: () => void;
    const confirmGate = new Promise<void>((resolve) => {
      releaseConfirm = resolve;
    });
    let plan: AssetPlanSnapshot;
    await mock(page, state, async (path, body) => {
      if (path.endsWith("/variants")) {
        expect(body.axes).toEqual({
          axis: "视角",
          intent: "character-view",
          view: "背面全身",
          description: "",
        });
        expect(body.parentMediaIds).toEqual(["identity"]);
        expect(body.expectedVersion).toBe(1);
        await saveGate;
        state.value.revision.variants.push({
          id: "view-back",
          revisionId: "rev-1",
          name: "背面全身",
          role: "derived",
          axes: body.axes as Record<string, unknown>,
          parentMediaIds: ["identity"],
          selectedMediaId: null,
          selectionVersion: 0,
          media: [],
        });
        return { ...state.value, createdVariantId: "view-back" };
      }
      if (path.endsWith("/generation-plans")) {
        expect(body.variantId).toBe("view-back");
        expect(body.framing).toBe("背面全身");
        plan = {
          id: "view-plan",
          assetId: state.value.id,
          variantId: "view-back",
          version: 1,
          status: "DRAFT",
          planHash: "hash",
          maxCalls: 1,
          usedCalls: 0,
          request: {
            ...body,
            target: "asset",
            configId: "image-config",
            modelId: "image-model",
            count: 1,
            aspectRatio: "9:16",
            capability: {
              maxReferences: 1,
              supportsReference: true,
              model: "image-model",
              provider: "fixture",
              version: "1",
            },
            planned: [
              {
                mediaId: "identity",
                purpose: "identity",
                assetId: state.value.id,
                revisionId: "rev-1",
                variantId: "view-back",
                contentHash: "identity",
                role: "character",
                required: true,
                order: 0,
              },
            ],
            prompt: "沿用身份与服装，仅生成一张背面全身图",
            compiled: [],
            compilerVersion: "1",
          },
          jobs: [],
          runEpoch: 0,
          error: null,
          updatedAt: state.value.createdAt,
          createdAt: state.value.createdAt,
        };
        state.value.plans = [plan];
        return plan;
      }
      if (path.endsWith("/confirm")) {
        await confirmGate;
        plan.status = "RUNNING";
        return plan;
      }
    });
    await page.goto("/assets.html");
    await page.getByRole("button", { name: "补角色视角", exact: true }).click();
    await expect(
      page.getByRole("heading", { name: "补角色视角" })
    ).toBeVisible();
    await page.getByRole("button", { name: "背面全身", exact: true }).click();
    await expect(page.getByLabel("视角或取景")).toHaveValue("背面全身");
    await page.getByRole("button", { name: "保存角色视角并准备候选" }).click();
    await expect(
      page.getByRole("button", { name: "保存角色视角中…" })
    ).toBeDisabled();
    releaseSave();
    await expect(page.getByLabel("当前视觉版本")).toHaveValue("view-back");
    await expect(page.getByLabel("主体构图")).toHaveValue("背面全身");
    await page
      .getByRole("button", { name: "查看生成计划", exact: true })
      .click();
    await expect(page.getByLabel("生成计划详情")).toContainText("背面全身");
    await page.getByRole("button", { name: "确认生成 1 张" }).click();
    await expect(
      page.getByRole("button", { name: "提交生成中…" })
    ).toBeDisabled();
    releaseConfirm();
    await expect(
      page.getByRole("button", { name: "正在生成角色视角…" })
    ).toBeDisabled();
    // 组件夹具的卡片导航保存在内存；以详情 URL 模拟真实页面重新进入。
    await page.goto("/assets.html?assetId=character-1");
    await page.getByRole("button", { name: "视觉候选", exact: true }).click();
    await page.getByLabel("当前视觉版本").selectOption("view-back");
    await expect(
      page.getByRole("button", { name: "正在生成角色视角…" })
    ).toBeDisabled();
    await expect(
      page.getByRole("button", { name: "查看生成计划", exact: true })
    ).toBeDisabled();
    await expect(page.locator("body")).toHaveJSProperty(
      "scrollWidth",
      await page.locator("body").evaluate((el) => el.clientWidth)
    );
  });

  test(`${width}px 未审核基础图时在视角入口提供恢复，保留新增造型`, async ({
    page,
  }) => {
    await page.setViewportSize({ width, height: 900 });
    const state = { value: character(false) };
    await mock(page, state);
    await page.goto("/assets.html");
    await page.getByRole("button", { name: "补角色视角", exact: true }).click();
    await page.getByRole("button", { name: "侧面全身", exact: true }).click();
    await expect(
      page.getByText("先选定主参考并审核其主图用途，再准备这个版本。", {
        exact: true,
      })
    ).toBeVisible();
    await expect(
      page.getByRole("button", { name: "保存角色视角并准备候选" })
    ).toBeDisabled();
    await page
      .getByRole("button", { name: "去选图与审核", exact: true })
      .click();
    await expect(
      page.getByRole("button", { name: "审核此图", exact: true })
    ).toBeVisible();
    await page.getByRole("button", { name: "新增造型", exact: true }).click();
    await expect(
      page.getByRole("heading", { name: "新增定妆造型" })
    ).toBeVisible();
    await expect(page.getByLabel("变化维度")).toHaveValue("造型");
  });
}
