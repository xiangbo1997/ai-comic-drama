import { expect, test } from "@playwright/test";

for (const scenario of ["upload", "empty", "candidates"] as const) {
  test(`${scenario}：参考图保存后直接展示新图`, async ({ page }) => {
    const id = scenario === "empty" ? "empty" : "hero";
    const name = id === "empty" ? "无图角色" : "测试角色";
    const oldImages = id === "empty" ? [] : ["/portrait.svg"];
    let images = oldImages;
    const generatedUrl = "/generated-portrait.svg";
    await page.route("**/generated-portrait.svg", (route) =>
      route.fulfill({
        contentType: "image/svg+xml",
        body: '<svg xmlns="http://www.w3.org/2000/svg" width="200" height="200"><rect width="200" height="200" fill="#287c62"/></svg>',
      })
    );
    await page.route("**/api/characters?*", (route) => {
      // 保存已成功，即使随后的列表刷新失败，也应立即显示保存响应中的新图。
      if (scenario === "upload" && images !== oldImages) return route.abort();
      return route.fulfill({
        json: {
          items: [{ id, name, referenceImages: images, tags: [] }],
          nextCursor: null,
        },
      });
    });
    await page.route(`**/api/characters/${id}/generate-reference/*`, (route) =>
      route.fulfill({
        json: {
          status: "COMPLETED",
          result: {
            candidates: (scenario === "candidates"
              ? ["/portrait.svg", generatedUrl]
              : [generatedUrl]
            ).map((imageUrl) => ({
              imageUrl,
              vlmScore: null,
              recommended: imageUrl === generatedUrl,
            })),
            cost: 5,
          },
        },
      })
    );
    await page.route(`**/api/characters/${id}/select-reference`, (route) => {
      expect(route.request().postDataJSON().imageUrl).toBe(generatedUrl);
      images = [...oldImages, generatedUrl];
      return route.fulfill({
        json: {
          imageUrl: generatedUrl,
          character: { id, referenceImages: images },
        },
      });
    });
    await page.reload();
    await page
      .getByRole("button", { name: "上传垫图生成参考图", exact: true })
      .click();
    const dialog = page.getByRole("dialog");
    await dialog.locator('input[type="file"]').setInputFiles({
      name: "reference.png",
      mimeType: "image/png",
      buffer: Buffer.from(
        "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jgWQAAAAASUVORK5CYII=",
        "base64"
      ),
    });
    await expect(dialog.getByAltText("参考图预览")).toBeVisible();
    if (scenario === "candidates")
      await dialog.getByRole("button", { name: "2 张", exact: true }).click();
    const submitted = page.waitForRequest(
      (req) =>
        req.method() === "POST" && req.url().endsWith("generate-reference")
    );
    await dialog.getByRole("button", { name: /生成参考图.*积分/ }).click();
    expect((await submitted).postDataJSON().baseImage).toMatch(
      /^data:image\/png;base64,/
    );
    if (scenario === "candidates") {
      await page
        .getByRole("dialog")
        .getByRole("button", { name: /选这张/ })
        .last()
        .click();
    }
    const result = page.getByAltText(name, { exact: true });
    await expect(result).toHaveAttribute("src", generatedUrl);
    await expect(result).toHaveJSProperty("naturalWidth", 200);
    await expect(page.getByRole("dialog")).toHaveCount(0);
    if (scenario !== "upload") {
      await page.reload();
      await expect(result).toHaveAttribute("src", generatedUrl);
    }
    if (oldImages.length) {
      await page.getByRole("button", { name: "上一张图片" }).click();
      await expect(result).toHaveAttribute("src", oldImages[0]);
    }
  });
}

for (const initialStatus of ["COMPLETED", "PROCESSING"] as const) {
  test(`${initialStatus}：刷新恢复原任务候选，选图后再次刷新仍可见`, async ({
    page,
  }) => {
    let saved = false;
    let polls = 0;
    const generationPosts: string[] = [];
    page.on("request", (request) => {
      if (
        request.method() === "POST" &&
        request.url().endsWith("generate-reference")
      )
        generationPosts.push(request.url());
    });
    await page.route("**/recovered-*.svg", (route) =>
      route.fulfill({
        contentType: "image/svg+xml",
        body: '<svg xmlns="http://www.w3.org/2000/svg" width="200" height="200"><rect width="200" height="200" fill="#287c62"/></svg>',
      })
    );
    await page.route("**/api/characters/reference-generations", (route) =>
      route.fulfill({
        json: {
          tasks: saved ? [] : [{ taskId: "recover-task", characterId: "hero" }],
        },
      })
    );
    await page.route("**/api/characters?*", (route) =>
      route.fulfill({
        json: {
          items: [
            {
              id: "hero",
              name: "测试角色",
              referenceImages: saved
                ? ["/portrait.svg", "/recovered-b.svg"]
                : ["/portrait.svg"],
              canonicalImageUrl: "/portrait.svg",
              tags: [],
            },
          ],
          nextCursor: null,
        },
      })
    );
    await page.route(
      "**/api/characters/hero/generate-reference/recover-task",
      (route) => {
        polls++;
        return route.fulfill({
          json:
            initialStatus === "PROCESSING" && polls === 1
              ? { status: "PROCESSING" }
              : {
                  status: "COMPLETED",
                  result: {
                    candidates: ["/recovered-a.svg", "/recovered-b.svg"].map(
                      (imageUrl) => ({
                        imageUrl,
                        vlmScore: null,
                        recommended: false,
                      })
                    ),
                    cost: 6,
                  },
                },
        });
      }
    );
    await page.route("**/api/characters/hero/select-reference", (route) => {
      expect(route.request().postDataJSON().imageUrl).toBe("/recovered-b.svg");
      saved = true;
      return route.fulfill({
        json: {
          imageUrl: "/recovered-b.svg",
          character: {
            id: "hero",
            referenceImages: ["/portrait.svg", "/recovered-b.svg"],
            canonicalImageUrl: "/portrait.svg",
          },
        },
      });
    });
    await page.reload();
    if (initialStatus === "PROCESSING")
      await expect(
        page.getByRole("button", { name: "AI 生成参考图", exact: true })
      ).toBeDisabled();
    await expect(
      page.getByRole("dialog").getByAltText("候选参考图")
    ).toHaveCount(2);
    await page.reload();
    await expect(
      page.getByRole("dialog").getByAltText("候选参考图")
    ).toHaveCount(2);
    await page
      .getByRole("dialog")
      .getByRole("button", { name: /选这张/ })
      .last()
      .click();
    await expect(
      page.getByAltText("测试角色", { exact: true })
    ).toHaveAttribute("src", "/recovered-b.svg");
    await page.reload();
    await expect(
      page.getByAltText("测试角色", { exact: true })
    ).toHaveAttribute("src", "/recovered-b.svg");
    await expect(page.getByRole("dialog")).toHaveCount(0);
    expect(generationPosts).toHaveLength(0);
    await expect(
      page.getByRole("button", { name: "设为定妆照" }).first()
    ).toBeVisible();
  });
}

test("恢复单张自动保存时保留其它角色的多候选", async ({ page }) => {
  let saved = false;
  let releaseSingle: () => void = () => {};
  const singleReady = new Promise<void>((resolve) => {
    releaseSingle = resolve;
  });
  // 保存后页面会重新读取列表，列表要带上已保存的图
  await page.route("**/api/characters?*", (route) =>
    route.fulfill({
      json: {
        items: [
          {
            id: "hero",
            name: "测试角色",
            referenceImages: ["/portrait.svg"],
            canonicalImageUrl: "/portrait.svg",
            tags: [],
          },
          {
            id: "empty",
            name: "无图角色",
            referenceImages: saved ? ["/portrait.svg"] : [],
            tags: [],
          },
        ],
        nextCursor: null,
      },
    })
  );
  await page.route("**/api/characters/reference-generations", (route) =>
    route.fulfill({
      json: {
        tasks: [
          ...(!saved ? [{ taskId: "single-task", characterId: "empty" }] : []),
          { taskId: "multi-task", characterId: "hero" },
        ],
      },
    })
  );
  await page.route(
    "**/api/characters/*/generate-reference/*",
    async (route) => {
      const single = route.request().url().endsWith("single-task");
      if (single) await singleReady;
      await route.fulfill({
        json: {
          status: "COMPLETED",
          result: {
            candidates: (single
              ? ["/portrait.svg"]
              : ["/portrait.svg", "/other.svg"]
            ).map((imageUrl) => ({
              imageUrl,
              vlmScore: null,
              recommended: false,
            })),
            cost: 3,
          },
        },
      });
    }
  );
  await page.route("**/api/characters/empty/select-reference", (route) => {
    saved = true;
    return route.fulfill({
      json: {
        imageUrl: "/portrait.svg",
        character: { id: "empty", referenceImages: ["/portrait.svg"] },
      },
    });
  });
  await page.reload();
  await expect(page.getByRole("dialog").getByAltText("候选参考图")).toHaveCount(
    2
  );
  releaseSingle();
  await expect(page.getByAltText("无图角色", { exact: true })).toHaveAttribute(
    "src",
    "/portrait.svg"
  );
  await expect(page.getByRole("dialog").getByAltText("候选参考图")).toHaveCount(
    2
  );
});

test.beforeEach(async ({ page }) => {
  await page.route("**/portrait.svg", (route) =>
    route.fulfill({
      contentType: "image/svg+xml",
      body: '<svg xmlns="http://www.w3.org/2000/svg" width="200" height="200"><rect width="200" height="200" fill="#756758"/></svg>',
    })
  );
  await page.route("**/api/**", async (route) => {
    const url = new URL(route.request().url());
    if (url.pathname === "/api/characters") {
      await route.fulfill({
        json: {
          items: [
            {
              id: "hero",
              name: "测试角色",
              referenceImages: ["/portrait.svg"],
              canonicalImageUrl: "/portrait.svg",
              tags: [],
            },
            { id: "empty", name: "无图角色", referenceImages: [], tags: [] },
          ],
          nextCursor: null,
        },
      });
    } else if (url.pathname === "/api/user/credits") {
      await route.fulfill({ json: { credits: 100 } });
    } else if (url.pathname === "/api/tags") {
      await route.fulfill({ json: [] });
    } else if (route.request().method() === "POST") {
      await route.fulfill({ json: { taskId: "pending-task" } });
    } else if (url.pathname.includes("pending-task")) {
      await route.fulfill({ json: { status: "PROCESSING" } });
    } else {
      await route.fulfill({ json: { configs: [] } });
    }
  });
  await page.goto("/characters.html");
});

test("参考图弹窗只有一个生成操作，四张候选的总价清楚", async ({ page }) => {
  await page
    .getByRole("button", { name: "AI 生成参考图", exact: true })
    .first()
    .click();
  const dialog = page.getByRole("dialog");
  await dialog.getByRole("button", { name: "4 张", exact: true }).click();
  await expect(
    dialog.getByRole("button", { name: /生成参考图.*4 张.*12 积分/ })
  ).toBeVisible();
  await expect(
    dialog.getByRole("button", { name: /三视图|表情集/ })
  ).toHaveCount(0);
});

for (const viewport of [
  { width: 1440, height: 900 },
  { width: 390, height: 844 },
]) {
  test(`参考图 9:16 画幅可提交并显示等待状态（${viewport.width}px）`, async ({
    page,
  }) => {
    await page.setViewportSize(viewport);
    const configId = "chat2api-image";
    const model = "gpt-image-2.6";
    await page.route("**/api/ai-models/configs", (route) =>
      route.fulfill({
        json: {
          configs: [
            {
              id: configId,
              selectedModel: model,
              isDefault: true,
              testStatus: "SUCCESS",
              provider: {
                category: "IMAGE",
                name: "chat2api",
                slug: "openai-compatible",
                models: [{ id: model, name: model }],
              },
            },
          ],
        },
      })
    );
    let finishCanvas!: () => void;
    const canvasReady = new Promise<void>((resolve) => {
      finishCanvas = resolve;
    });
    await page.route("**/api/assets/image-options?*", async (route) => {
      expect(
        Object.fromEntries(new URL(route.request().url()).searchParams)
      ).toMatchObject({
        configId,
        modelId: model,
        usage: "character-reference",
      });
      await canvasReady;
      await route.fulfill({
        json: {
          data: {
            options: [
              { value: "1:1", label: "1:1 方图", size: "1024x1024" },
              { value: "9:16", label: "9:16 竖图", size: "864x1536" },
            ],
          },
        },
      });
    });
    await page.reload();
    await page
      .getByRole("button", { name: "AI 生成参考图", exact: true })
      .first()
      .click();
    const dialog = page.getByRole("dialog", { name: "生成参考图" });
    const portrait = dialog.getByRole("button", { name: "9:16", exact: true });
    const submit = dialog.getByRole("button", { name: /生成参考图.*3 积分/ });
    await expect(dialog.getByText("正在读取模型画幅…")).toBeVisible();
    await expect(portrait).toBeDisabled();
    await expect(submit).toBeDisabled();
    finishCanvas();
    await portrait.click();
    await expect(portrait).toHaveAttribute("aria-pressed", "true");
    await expect(dialog.getByText(/864 × 1536/)).toBeVisible();
    const submitted = page.waitForRequest(
      "**/api/characters/hero/generate-reference"
    );
    await submit.click();
    expect((await submitted).postDataJSON()).toMatchObject({
      imageConfigId: configId,
      aspectRatio: "9:16",
    });
    await expect(
      page.getByRole("button", { name: "AI 生成参考图", exact: true }).first()
    ).toBeDisabled();
  });
}

test("三视图和表情集独立确认，不展示无效的来源或候选张数", async ({ page }) => {
  for (const [name, cost] of [
    ["三视图", 9],
    ["表情集", 18],
  ] as const) {
    await page
      .getByRole("button", { name: `生成${name}`, exact: true })
      .first()
      .click();
    const dialog = page.getByRole("dialog");
    await expect(
      dialog.getByRole("heading", { name: `生成${name}` })
    ).toBeVisible();
    await expect(
      dialog.getByRole("button", {
        name: `生成${name}（${cost} 积分）`,
        exact: true,
      })
    ).toBeVisible();
    await expect(dialog.getByRole("radio")).toHaveCount(0);
    await expect(
      dialog.getByRole("button", { name: "4 张", exact: true })
    ).toHaveCount(0);
    await expect(dialog.getByAltText("生成使用的角色参考图")).toHaveAttribute(
      "src",
      "/portrait.svg"
    );
    await dialog.getByRole("button", { name: "取消", exact: true }).click();
  }
});

test("三视图生成时仍能提交角色参考图，同类任务保持禁用", async ({ page }) => {
  const posts: string[] = [];
  page.on("request", (request) => {
    if (request.method() === "POST")
      posts.push(new URL(request.url()).pathname);
  });
  await page
    .getByRole("button", { name: "生成三视图", exact: true })
    .first()
    .click();
  await page
    .getByRole("dialog")
    .getByRole("button", { name: "生成三视图（9 积分）", exact: true })
    .click();
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await expect(
    page.getByRole("button", { name: "生成三视图", exact: true }).first()
  ).toBeDisabled();
  await page
    .getByRole("button", { name: "AI 生成参考图", exact: true })
    .first()
    .click();
  await page
    .getByRole("dialog")
    .getByRole("button", { name: /生成参考图.*3 积分/ })
    .click();
  await expect
    .poll(
      () => posts.filter((url) => url.endsWith("generate-three-views")).length
    )
    .toBe(1);
  await expect
    .poll(
      () => posts.filter((url) => url.endsWith("generate-reference")).length
    )
    .toBe(1);
  await expect(
    page.getByRole("button", { name: "生成表情集", exact: true }).first()
  ).toBeEnabled();
  await page
    .getByRole("button", { name: "生成表情集", exact: true })
    .first()
    .click();
  await page
    .getByRole("dialog")
    .getByRole("button", { name: "生成表情集（18 积分）", exact: true })
    .click();
  await expect
    .poll(
      () => posts.filter((url) => url.endsWith("generate-expressions")).length
    )
    .toBe(1);
  await expect(
    page.getByRole("button", { name: "生成表情集", exact: true }).first()
  ).toBeDisabled();
});

test("参考图生成中仍能启动三视图，失败后同类入口可重试", async ({ page }) => {
  await page
    .getByRole("button", { name: "AI 生成参考图", exact: true })
    .first()
    .click();
  await page
    .getByRole("dialog")
    .getByRole("button", { name: /生成参考图.*3 积分/ })
    .click();
  await expect(
    page.getByRole("button", { name: "AI 生成参考图", exact: true }).first()
  ).toBeDisabled();
  await page.route("**/api/characters/hero/generate-three-views", (route) =>
    route.fulfill({ status: 500, json: { error: "测试失败" } })
  );
  await page
    .getByRole("button", { name: "生成三视图", exact: true })
    .first()
    .click();
  await page
    .getByRole("dialog")
    .getByRole("button", { name: "生成三视图（9 积分）", exact: true })
    .click();
  await expect(
    page.getByRole("button", { name: "生成三视图", exact: true }).first()
  ).toBeEnabled();
  await page.route("**/api/characters/hero/generate-three-views", (route) =>
    route.fulfill({ json: { taskId: "pending-task" } })
  );
  await page
    .getByRole("button", { name: "生成三视图", exact: true })
    .first()
    .click();
  const request = page.waitForRequest(
    (req) =>
      req.method() === "POST" && req.url().endsWith("generate-three-views")
  );
  await page
    .getByRole("dialog")
    .getByRole("button", { name: "生成三视图（9 积分）", exact: true })
    .click();
  await request;
  await expect(
    page.getByRole("button", { name: "生成三视图", exact: true }).first()
  ).toBeDisabled();
});

test("缺少参考图时表情集说明前置条件，参考图仍可生成", async ({ page }) => {
  const expressions = page
    .getByRole("button", { name: "生成表情集", exact: true })
    .last();
  await expect(expressions).toBeDisabled();
  await expect(expressions).toHaveAttribute("title", /先.*参考图/);
  await expect(
    page.getByRole("button", { name: "AI 生成参考图", exact: true }).last()
  ).toBeEnabled();
});

test("专项生成按自身费用判断余额", async ({ page }) => {
  await page.route("**/api/user/credits", (route) =>
    route.fulfill({ json: { credits: 10 } })
  );
  await page
    .getByRole("button", { name: "生成表情集", exact: true })
    .first()
    .click();
  const dialog = page.getByRole("dialog");
  await expect(
    dialog.getByRole("button", { name: "生成表情集（18 积分）", exact: true })
  ).toBeDisabled();
  await expect(dialog.getByRole("link", { name: /去充值/ })).toBeVisible();
});
