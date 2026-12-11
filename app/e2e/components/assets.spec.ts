import { expect, test, type Page } from "@playwright/test";
import type {
  AssetKind,
  AssetSnapshot,
  AssetPlanSnapshot,
} from "../../src/lib/assets/types";

function asset(kind: AssetKind = "character"): AssetSnapshot {
  const revision = {
    id: "rev-1",
    number: 1,
    definition: {
      description: "林秀兰，52岁，短发，深蓝外套。",
      style: "写实短剧",
      invariants: "发型与体型固定",
    },
    source: { kind: "manual", quote: "52岁的林秀兰" },
    contentHash: "a".repeat(64),
    createdAt: "2026-12-04T08:00:00Z",
    variants: [
      {
        id: "variant-1",
        revisionId: "rev-1",
        name: "主参考",
        role: "base" as "base" | "derived",
        axes: {},
        parentMediaIds: [],
        selectedMediaId: null,
        selectionVersion: 0,
        media: [],
      },
    ],
  };
  return {
    id: "asset-1",
    kind,
    name: "林秀兰",
    version: 1,
    currentRevisionId: revision.id,
    createdAt: revision.createdAt,
    updatedAt: revision.createdAt,
    revision,
    revisions: [revision],
    instances: [],
    plans: [],
  };
}
const imageConfig = {
  id: "image-1",
  selectedModel: "image-model",
  isDefault: true,
  isEnabled: true,
  testStatus: "SUCCESS",
  provider: {
    id: "provider-1",
    name: "测试图片通道",
    slug: "openai-compatible",
    category: "IMAGE",
    models: [{ id: "image-model", name: "测试图片模型" }],
  },
};
async function mocks(
  page: Page,
  state: { value: AssetSnapshot },
  onRequest?: (path: string, body: Record<string, unknown>) => unknown
) {
  await page.route("**/api/**", async (route) => {
    const path = new URL(route.request().url()).pathname;
    const method = route.request().method();
    if (path === "/api/ai-models/configs")
      return route.fulfill({ json: { configs: [imageConfig] } });
    if (path === "/api/assets/image-options")
      return route.fulfill({
        json: {
          data: {
            options: [
              { value: "1:1", label: "1:1 方图", size: "1024x1024" },
              { value: "2:3", label: "2:3 竖图", size: "1024x1536" },
            ],
            maxReferences: 2,
          },
        },
      });
    if (path === "/api/tags") return route.fulfill({ json: [] });
    if (path === "/api/projects")
      return route.fulfill({
        json: {
          items: [{ id: "project-1", title: "老字号" }],
          nextCursor: null,
        },
      });
    if (method !== "GET") {
      const body = route.request().postDataJSON() as Record<string, unknown>;
      const result = onRequest?.(path, body);
      if (result) return route.fulfill({ json: { data: result } });
    }
    if (path === "/api/assets")
      return route.fulfill({
        json: {
          data: { items: [state.value], total: 1, page: 1, pageSize: 20 },
        },
      });
    if (path === "/api/assets/asset-1")
      return route.fulfill({ json: { data: state.value } });
    if (path === "/api/assets/asset-1/usage")
      return route.fulfill({
        json: { data: { instances: [], bindings: [], renders: [] } },
      });
    return route.fulfill({
      status: 500,
      json: { error: `Unexpected ${method} ${path}` },
    });
  });
}

test("三类均能文字建档，不能把文字卡当成已生图", async ({ page }) => {
  const state = { value: asset() };
  const created: Record<string, unknown>[] = [];
  await mocks(page, state, (path, body) => {
    if (path === "/api/characters") {
      created.push({
        ...body,
        kind: "character",
        operationId: body.libraryOperationId,
      });
      state.value = { ...asset(), name: body.name as string };
      return { assetId: state.value.id };
    }
    if (path === "/api/assets") {
      created.push(body);
      state.value = {
        ...asset(body.kind as AssetKind),
        name: body.name as string,
      };
      return state.value;
    }
  });
  await page.goto("/assets.html");
  for (const [kind, label, library] of [
    ["character", "角色", "角色库"],
    ["location", "场景", "场景库"],
    ["prop", "道具", "道具库"],
  ] as const) {
    await page.getByRole("link", { name: library, exact: true }).click();
    await page
      .getByRole("button", { name: `新建${label}`, exact: true })
      .click();
    await page
      .getByLabel(kind === "character" ? "角色名称" : "资产名称")
      .fill(`${label}一号`);
    await page
      .getByLabel(kind === "character" ? "外貌描述" : "视觉设定")
      .fill(`${label}的清晰外观设定`);
    await page
      .getByRole("button", { name: `创建${label}`, exact: true })
      .click();
    await expect.poll(() => created.some((c) => c.kind === kind)).toBeTruthy();
    await expect(
      page.getByText("尚未生成参考图", { exact: true })
    ).toBeVisible();
    await page.getByRole("button", { name: "返回资产列表" }).click();
  }
  expect(created).toHaveLength(3);
  expect(created.every((c) => typeof c.operationId === "string")).toBeTruthy();
});

test("选为主图与实际人审分开，限定用途保留AI未知", async ({ page }) => {
  const state = { value: asset() };
  const variant = state.value.revision.variants[0];
  variant.media = [
    {
      id: "media-1",
      variantId: variant.id,
      contentHash: "b".repeat(64),
      width: 1024,
      height: 1024,
      byteSize: 100,
      mimeType: "image/png",
      technicalStatus: "valid",
      source: "upload",
      contentUrl: "/test-image.png",
      createdAt: state.value.createdAt,
      reviews: [],
    },
  ];
  let selected = false,
    reviewed: Record<string, unknown> | undefined;
  await mocks(page, state, (path, body) => {
    if (path.endsWith("/select-media")) {
      selected = true;
      variant.selectedMediaId = "media-1";
      variant.selectionVersion = 1;
      return state.value;
    }
    if (path.endsWith("/reviews")) {
      reviewed = body;
      variant.media[0].reviews.push({
        id: "review-1",
        mediaId: "media-1",
        contentHash: "b".repeat(64),
        scope: body.scope as { purpose: string },
        status: "approved",
        aiStatus: "unknown",
        note: body.note as string,
        revokedAt: null,
        createdAt: state.value.createdAt,
      });
      return state.value;
    }
  });
  await page.goto("/assets.html?assetId=asset-1");
  await page.getByRole("button", { name: "视觉候选", exact: true }).click();
  await page.getByRole("button", { name: "选为主图" }).click();
  await expect.poll(() => selected).toBeTruthy();
  await expect(
    page
      .getByLabel("参考图候选")
      .getByText("已选定 · 待用途审核", { exact: true })
  ).toBeVisible();
  await page.getByRole("button", { name: "审核此图" }).click();
  await page.getByLabel("适用视角").fill("背影");
  await page
    .getByLabel("审核说明")
    .fill("已实际查看，只用于背影镜头，服装一致。");
  await page.getByLabel("我已打开并查看原图").check();
  await page.getByRole("button", { name: "批准此用途" }).click();
  await expect
    .poll(() => reviewed)
    .toMatchObject({
      viewed: true,
      status: "approved",
      scope: { purpose: "主参考", view: "背影" },
    });
  await expect(
    page.getByText("AI 未核验", { exact: true }).first()
  ).toBeVisible();
});

test("生成先预览再确认，能暂停，unknown不自动重发", async ({ page }) => {
  const state = { value: asset("prop") };
  let confirmed = 0,
    paused = 0,
    planned: Record<string, unknown> | undefined;
  const plan: AssetPlanSnapshot = {
    id: "plan-1",
    assetId: "asset-1",
    variantId: "variant-1",
    status: "draft",
    version: 1,
    planHash: "c".repeat(64),
    request: {
      configId: "image-1",
      modelId: "image-model",
      count: 1,
      aspectRatio: "1:1",
      prompt: "行李箱主物件",
      compilerVersion: "asset-v1",
      capability: {
        maxReferences: 1,
        supportsReference: true,
        model: "image-model",
        provider: "test",
        version: "1",
      },
      planned: [],
      compiled: [],
    },
    maxCalls: 1,
    usedCalls: 0,
    runEpoch: 0,
    error: null,
    jobs: [],
    createdAt: state.value.createdAt,
    updatedAt: state.value.createdAt,
  };
  await mocks(page, state, (path, body) => {
    if (path.endsWith("/generation-plans")) {
      planned = body;
      Object.assign(plan.request, body);
      state.value.plans = [plan];
      return plan;
    }
    if (path.endsWith("/confirm")) {
      confirmed++;
      plan.status = "queued";
      return plan;
    }
    if (path.endsWith("/pause")) {
      paused++;
      plan.status = "paused";
      return plan;
    }
  });
  await page.goto("/assets.html?assetId=asset-1");
  await page.getByRole("button", { name: "视觉候选", exact: true }).click();
  await page.getByRole("button", { name: "2:3", exact: true }).click();
  await page.getByLabel("主体构图").selectOption("细节特写");
  await page.getByRole("button", { name: "查看生成计划", exact: true }).click();
  await expect
    .poll(() => planned)
    .toMatchObject({
      framing: "细节特写",
      aspectRatio: "2:3",
      configId: "image-1",
      modelId: "image-model",
      count: 1,
      variantId: "variant-1",
    });
  expect(confirmed).toBe(0);
  await page.getByLabel("主体构图").selectOption("完整物件");
  await expect(
    page.getByRole("button", { name: "确认生成 1 张" })
  ).toBeDisabled();
  await page.getByLabel("主体构图").selectOption("细节特写");
  await page.getByRole("button", { name: "确认生成 1 张" }).click();
  await expect.poll(() => confirmed).toBe(1);
  await page.getByRole("button", { name: "暂停后续生成" }).click();
  await expect.poll(() => paused).toBe(1);
  plan.status = "unknown";
  plan.error = "供应商结果待核对";
  await page.getByRole("button", { name: "刷新状态" }).click();
  await expect(
    page.getByText("结果未知，先核对回执", { exact: true })
  ).toBeVisible();
  expect(confirmed).toBe(1);
});

test("轮询和409保留人工设定，未保存不能切资产", async ({ page }) => {
  const state = { value: asset() };
  await mocks(page, state);
  await page.route("**/api/assets/asset-1", (route) =>
    route.request().method() === "PATCH"
      ? route.fulfill({
          status: 409,
          json: { error: "服务器已有新版本，请保留本地修改" },
        })
      : route.fulfill({ json: { data: state.value } })
  );
  await page.goto("/assets.html?assetId=asset-1");
  await page.getByLabel("视觉设定").fill("人工保留的短发与左耳耳钉");
  state.value = {
    ...state.value,
    version: 2,
    revision: {
      ...state.value.revision,
      definition: { description: "服务端新稿" },
    },
  };
  await page.getByRole("button", { name: "刷新状态" }).click();
  await expect(page.getByLabel("视觉设定")).toHaveValue(
    "人工保留的短发与左耳耳钉"
  );
  await page.getByRole("button", { name: "返回资产列表" }).click();
  await expect(
    page.getByText("请先保存或放弃当前修改，再切换资产。", { exact: true })
  ).toBeVisible();
  await page.getByRole("button", { name: "保存为新版本", exact: true }).click();
  await expect(
    page.getByRole("alert").filter({ hasText: "服务器已有新版本" })
  ).toBeVisible();
  await expect(page.getByLabel("视觉设定")).toHaveValue(
    "人工保留的短发与左耳耳钉"
  );
});

test("新建弹窗的未保存输入受保护，可显式放弃", async ({ page }) => {
  const state = { value: asset() };
  await mocks(page, state);
  await page.goto("/assets.html");
  await page.getByRole("button", { name: "新建道具", exact: true }).click();
  await page.getByLabel("资产名称").fill("只有一把的钥匙");
  await page.keyboard.press("Escape");
  await expect(page.getByLabel("资产名称")).toHaveValue("只有一把的钥匙");
  await expect(
    page.getByRole("alert").filter({ hasText: "新建内容尚未保存" })
  ).toBeVisible();
  await page.getByRole("button", { name: "放弃新建", exact: true }).click();
  await expect(page.getByRole("dialog")).toHaveCount(0);
});

test("限定背影批准不能派生通用造型，合格主锚才进入变体", async ({ page }) => {
  const state = { value: asset() };
  const variant = state.value.revision.variants[0];
  variant.selectedMediaId = "media-1";
  variant.media = [
    {
      id: "media-1",
      variantId: variant.id,
      contentHash: "b".repeat(64),
      width: 1024,
      height: 1024,
      byteSize: 100,
      mimeType: "image/png",
      technicalStatus: "valid",
      source: "upload",
      contentUrl: "/test-image.png",
      createdAt: state.value.createdAt,
      reviews: [
        {
          id: "review-1",
          mediaId: "media-1",
          contentHash: "b".repeat(64),
          scope: { purpose: "主参考", view: "背影" },
          status: "approved",
          aiStatus: "unknown",
          note: "仅背影",
          revokedAt: null,
          createdAt: state.value.createdAt,
        },
      ],
    },
  ];
  let variantRequest: Record<string, unknown> | undefined;
  await mocks(page, state, (path, body) => {
    if (path.endsWith("/variants")) {
      variantRequest = body;
      return { id: "variant-2", revisionId: "rev-1" };
    }
  });
  await page.goto("/assets.html?assetId=asset-1");
  await page.getByRole("button", { name: "定妆造型", exact: true }).click();
  await expect(
    page.getByRole("button", { name: "保存变体设定" })
  ).toBeDisabled();
  variant.media[0].reviews[0].scope = { purpose: "主参考" };
  await page.getByRole("button", { name: "刷新状态" }).click();
  await page.getByLabel("变体名称").fill("雨中外套");
  await page.getByLabel("变化说明").fill("只改变衣服雨湿，保持人物身份与脸型");
  await page.getByRole("button", { name: "保存变体设定" }).click();
  await expect
    .poll(() => variantRequest)
    .toMatchObject({
      parentMediaIds: ["media-1"],
      revisionId: "rev-1",
      expectedVersion: 1,
    });
});

test("采用新版先看影响，显式采用保留旧镜头", async ({ page }) => {
  const state = { value: asset() };
  state.value.revision = { ...state.value.revision, id: "rev-2", number: 2 };
  state.value.currentRevisionId = "rev-2";
  state.value.revisions.push(state.value.revision);
  state.value.instances = [
    {
      id: "instance-1",
      projectId: "project-1",
      assetId: "asset-1",
      revisionId: "rev-1",
      name: "本剧林秀兰",
      version: 3,
      states: [],
    },
  ];
  let adoption: Record<string, unknown> | undefined;
  await mocks(page, state, (path, body) => {
    if (path.endsWith("/adopt-revision")) {
      adoption = body;
      state.value.instances[0].revisionId = "rev-2";
      return state.value.instances[0];
    }
  });
  await page.goto("/assets.html?assetId=asset-1");
  await page.getByRole("button", { name: "使用与影响", exact: true }).click();
  await page.getByRole("button", { name: "查看采用新版影响" }).click();
  expect(adoption).toBeUndefined();
  await expect(page.getByText(/采用设定 v2 只改变后续选用/)).toBeVisible();
  await page.getByRole("button", { name: "确认此实例采用 v2" }).click();
  await expect
    .poll(() => adoption)
    .toMatchObject({ revisionId: "rev-2", expectedVersion: 3 });
});

for (const viewport of [
  { width: 390, height: 844 },
  { width: 1440, height: 900 },
]) {
  test(`同一基础角色分别准备两套定妆（${viewport.width}px）`, async ({
    page,
  }) => {
    await page.setViewportSize(viewport);
    const state = { value: asset() };
    const identity = state.value.revision.variants[0];
    const contentHash = "d".repeat(64);
    identity.selectedMediaId = "identity";
    identity.media = [
      {
        id: "identity",
        variantId: identity.id,
        contentHash,
        width: 1024,
        height: 1024,
        byteSize: 1,
        mimeType: "image/png",
        technicalStatus: "valid",
        source: "upload",
        contentUrl: "/identity.png",
        createdAt: state.value.createdAt,
        reviews: [
          {
            id: "approved",
            mediaId: "identity",
            contentHash,
            scope: { purpose: "主参考" },
            status: "approved",
            aiStatus: "unknown",
            note: "基础定妆已核对",
            revokedAt: null,
            createdAt: state.value.createdAt,
          },
        ],
      },
    ];
    const parents: unknown[] = [];
    await mocks(page, state, (path, body) => {
      if (!path.endsWith("/variants")) return;
      parents.push(body.parentMediaIds);
      const variant = {
        ...identity,
        id: `outfit-${parents.length}`,
        name: String(body.name),
        role: "derived" as const,
        axes: body.axes as Record<string, unknown>,
        parentMediaIds: ["identity"],
        selectedMediaId: null,
        media: [],
      };
      state.value.revision.variants.push(variant);
      return { ...state.value, createdVariantId: variant.id };
    });
    await page.goto("/assets.html?assetId=asset-1");
    const variants = page.getByLabel("当前视觉版本");
    for (const [index, [name, description]] of [
      ["工作装", "灰色棉外套"],
      ["赴宴装", "蓝色礼服和黑鞋"],
    ].entries()) {
      await page.getByRole("button", { name: "定妆造型", exact: true }).click();
      await page.getByLabel("变体名称").fill(name);
      await page.getByLabel("变化说明").fill(description);
      await page.getByRole("button", { name: "保存变体设定" }).click();
      await expect(variants).toHaveValue(`outfit-${index + 1}`);
      await expect(
        page.getByText(`为「${name}」生成图片候选`, { exact: false })
      ).toBeVisible();
      await expect(page.getByAltText("基础定妆原图")).toBeVisible();
    }
    expect(parents).toEqual([["identity"], ["identity"]]);
    await variants.selectOption({ label: "工作装" });
    await expect(
      page.getByText("为「工作装」生成图片候选", { exact: false })
    ).toBeVisible();
  });
}

for (const kind of ["prop", "location"] as const) {
  test(`${kind} 卡片打开对应补图，缺主图有恢复入口，失败保留结构化输入`, async ({
    page,
  }) => {
    await page.setViewportSize(
      kind === "prop"
        ? { width: 390, height: 844 }
        : { width: 1440, height: 900 }
    );
    const state = {
      value: { ...asset(kind), name: kind === "prop" ? "黄铜钥匙" : "旧仓库" },
    };
    const base = state.value.revision.variants[0];
    const hash = "c".repeat(64);
    let attempted = 0;
    const requests: Record<string, unknown>[] = [];
    await mocks(page, state);
    await page.route("**/api/assets/asset-1/variants", async (route) => {
      const body = route.request().postDataJSON();
      requests.push(body);
      if (++attempted === 1)
        return route.fulfill({
          status: 409,
          json: { error: "测试保存失败，请重试" },
        });
      const saved = {
        ...base,
        id: "specialized-variant",
        role: "derived" as const,
        name: body.name,
        axes: body.axes,
        parentMediaIds: body.parentMediaIds,
        selectedMediaId: null,
        media: [],
      };
      state.value.revision.variants.push(saved);
      return route.fulfill({
        json: { data: { ...state.value, createdVariantId: saved.id } },
      });
    });
    await page.goto("/assets.html");
    const action = kind === "prop" ? "制作手持参考" : "补机位";
    await page.getByRole("button", { name: "上传参考图", exact: true }).click();
    await expect(page.getByLabel("上传参考图片")).toBeVisible();
    await page.getByRole("button", { name: "返回资产列表" }).click();
    await page.getByRole("button", { name: action, exact: true }).click();
    await expect(page.getByRole("heading", { name: action })).toBeVisible();
    await expect(
      page.getByRole("button", { name: "保存变体设定" })
    ).toBeDisabled();
    await page.getByRole("button", { name: "去选图与审核" }).click();
    await expect(
      page.getByRole("heading", { name: "候选对比与审核" })
    ).toBeVisible();
    await page.getByRole("button", { name: "返回资产列表" }).click();
    base.selectedMediaId = "base-photo";
    base.media = [
      {
        id: "base-photo",
        variantId: base.id,
        contentHash: hash,
        width: 1024,
        height: 1024,
        byteSize: 100,
        mimeType: "image/png",
        technicalStatus: "valid",
        source: "upload",
        contentUrl: "/test-image.png",
        createdAt: state.value.createdAt,
        reviews: [
          {
            id: "review",
            mediaId: "base-photo",
            contentHash: hash,
            scope: { purpose: "主参考" },
            status: "approved",
            aiStatus: "unknown",
            note: "测试审核",
            revokedAt: null,
            createdAt: state.value.createdAt,
          },
        ],
      },
    ];
    await page.getByRole("button", { name: "刷新状态" }).click();
    await page.getByRole("button", { name: action, exact: true }).click();
    await page.getByLabel("变体名称").fill("专项参考");
    const fields =
      kind === "prop"
        ? [
            ["握持点与朝向", "握住钥匙柄，齿尖向外"],
            ["相对尺度", "约半掌长"],
          ]
        : [
            ["机位与朝向", "站在货架边朝入口"],
            ["可见门窗与固定陈设", "右墙一扇窗"],
          ];
    if (kind === "prop")
      await page.getByLabel("左手／右手").selectOption("右手");
    for (const [label, value] of fields)
      await page.getByLabel(label).fill(value);
    await page.getByRole("button", { name: "保存变体设定" }).click();
    await expect(
      page.getByRole("alert").filter({ hasText: "测试保存失败" })
    ).toBeVisible();
    for (const [label, value] of fields)
      await expect(page.getByLabel(label)).toHaveValue(value);
    await page.getByRole("button", { name: "保存变体设定" }).click();
    await expect(page.getByLabel("当前视觉版本")).toHaveValue(
      "specialized-variant"
    );
    await expect(page.getByAltText("基础主参考原图")).toBeVisible();
    expect(requests[1]).toMatchObject({
      parentMediaIds: ["base-photo"],
      axes: { intent: kind === "prop" ? "prop-hold" : "location-camera" },
      operationId: requests[0].operationId,
    });
    for (const ratio of ["16:9", "9:16", "1:1", "3:2", "2:3", "21:9"])
      await expect(
        page.getByRole("button", { name: ratio, exact: true })
      ).toBeVisible();
  });
}
