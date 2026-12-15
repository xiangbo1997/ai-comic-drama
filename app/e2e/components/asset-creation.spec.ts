import { expect, test } from "@playwright/test";

const trackedBoard = {
  scope: "writing:show-1",
  title: "签字前夜",
  version: 2,
  episodes: [{ id: "1", title: "第一集", shotCount: 1 }],
};

for (const width of [375, 1440]) {
  test(`${width}px 从本集分镜新建项目可确认或修改建议名称`, async ({
    page,
  }) => {
    await page.setViewportSize({ width, height: 900 });
    const source =
      width === 375
        ? trackedBoard
        : { ...trackedBoard, scope: "standalone:default", title: "时间分镜" };
    const latest =
      width === 375
        ? source
        : {
            ...source,
            version: 3,
            episodes: [{ id: "1", title: "新版第一集", shotCount: 2 }],
          };
    let created: { title: string; aspectRatio: string } | undefined;
    await page.route("**/api/**", async (route) => {
      const url = new URL(route.request().url());
      if (url.pathname === "/api/writing-skills/personal")
        return route.fulfill({ json: [] });
      if (url.pathname === "/api/projects") {
        if (route.request().method() === "POST") {
          created = route.request().postDataJSON();
          return route.fulfill({
            json: { id: "created-project", title: created?.title },
          });
        }
        return route.fulfill({
          json: { items: [{ id: "existing-project", title: "已有制作项目" }] },
        });
      }
      if (url.pathname === "/api/timed-storyboard/sources") {
        if (url.searchParams.has("version")) {
          expect(url.searchParams.get("version")).toBe("2");
          expect(url.searchParams.get("scope")).toBe(source.scope);
          return route.fulfill({ json: { data: source } });
        }
        return route.fulfill({ json: { data: { items: [latest] } } });
      }
      if (url.pathname === "/api/assets")
        return route.fulfill({ json: { data: { items: [], total: 0 } } });
      if (url.pathname === "/api/assets/storyboard-analysis")
        return route.fulfill({ json: { data: null } });
      return route.fulfill({ json: [] });
    });
    const query = new URLSearchParams({
      scope: source.scope,
      version: "2",
      episodeId: "1",
    });
    const linkedUrl = `/asset-creation.html?${query}`;
    await page.goto(linkedUrl);
    await expect(page.getByLabel("制作项目")).toHaveValue("");
    await page.getByRole("button", { name: "新建项目" }).click();
    const title = page.getByLabel("项目名称");
    await expect(title).toHaveValue(
      width === 375 ? "签字前夜 · 第一集" : "第一集"
    );
    await page.getByLabel("制作项目").selectOption("existing-project");
    await expect(title).toHaveCount(0);
    await expect(page.getByLabel("集数范围")).toHaveValue("1");
    expect(created).toBeUndefined();

    await page.evaluate(() => sessionStorage.clear());
    await page.goto(linkedUrl);
    await page.getByRole("button", { name: "新建项目" }).click();
    await expect(title).toHaveValue(
      width === 375 ? "签字前夜 · 第一集" : "第一集"
    );
    await title.fill("首集试制");
    await page.getByRole("button", { name: "创建并选择项目" }).click();
    await expect(page.getByLabel("制作项目")).toHaveValue("created-project");
    await expect(page.getByLabel("分镜作品")).toHaveValue(source.scope);
    await expect(page.getByLabel("集数范围")).toHaveValue("1");
    expect(created).toEqual({ title: "首集试制", aspectRatio: "9:16" });
    expect(new URL(page.url()).searchParams.get("version")).toBe("2");
  });
}

for (const width of [375, 1440]) {
  test(`${width}px 读取本集资产进度并打开同一集制作草稿`, async ({ page }) => {
    test.setTimeout(90_000);
    await page.setViewportSize({ width, height: 900 });
    const source = {
      ...trackedBoard,
      episodes: [
        ...trackedBoard.episodes,
        { id: "2", title: "第二集", shotCount: 1 },
      ],
    };
    const roster = [
      {
        id: "character-1",
        name: "林秀兰",
        kind: "character",
        key: "character:林秀兰",
      },
      { id: "prop-1", name: "账单", kind: "prop", key: "prop:账单" },
    ];
    let queued = false;
    const operationIds: string[] = [];
    await page.route("**/api/**", async (route) => {
      const { pathname, searchParams } = new URL(route.request().url());
      if (pathname === "/api/writing-skills/personal")
        return route.fulfill({ json: [] });
      if (pathname === "/api/projects")
        return route.fulfill({
          json: { items: [{ id: "play-1", title: source.title }] },
        });
      if (pathname === "/api/assets")
        return route.fulfill({ json: { data: { items: [], total: 0 } } });
      if (pathname === "/api/timed-storyboard/sources")
        return route.fulfill({ json: { data: { items: [source] } } });
      if (pathname === "/api/assets/storyboard-analysis") {
        expect(searchParams.get("scope")).toBe(source.scope);
        expect(searchParams.get("version")).toBe("2");
        const saved =
          searchParams.get("episodeId") === "1"
            ? {
                id: "done",
                stage: "states",
                status: "COMPLETED",
                confirmed: true,
                saved: roster,
              }
            : null;
        return route.fulfill({ json: { data: saved } });
      }
      if (pathname === "/api/assets/episode-references") {
        expect(route.request().postDataJSON()).toEqual({
          projectId: "play-1",
          ids: ["character-1", "prop-1"],
        });
        return route.fulfill({
          json: {
            data: {
              items: roster.map((asset) => ({
                ...asset,
                version: 1,
                revision: {
                  definition:
                    asset.kind === "prop" ? { displayText: "已付清" } : {},
                  variants: [
                    {
                      id: "base",
                      role: "base",
                      name: "主参考",
                      axes: {},
                      media: [],
                    },
                  ],
                },
                plans:
                  queued && asset.kind === "character"
                    ? [
                        {
                          variantId: "base",
                          status: "QUEUED",
                          request: { target: "asset" },
                        },
                      ]
                    : [],
              })),
            },
          },
        });
      }
      if (pathname === "/api/assets/character-1/generate-main") {
        operationIds.push(route.request().postDataJSON().operationId);
        if (operationIds.length === 1)
          return route.fulfill({
            status: 400,
            json: { error: "默认图像模型暂不可用" },
          });
        queued = true;
        return route.fulfill({
          json: { data: { id: "job-1", status: "QUEUED" } },
        });
      }
      if (pathname === "/api/projects/play-1/asset-sets")
        return route.fulfill({
          json: { data: { id: "pack-1", name: "制作资产", members: roster } },
        });
      if (pathname === "/api/timed-storyboard") {
        expect(searchParams.get("writing")).toBe("show-1");
        expect(route.request().postDataJSON()).toEqual({
          action: "handoff",
          expectedVersion: 2,
          episodeId: "1",
          confirmed: true,
        });
        return route.fulfill({ json: { data: { id: "draft-1" } } });
      }
      return route.fulfill({ json: { data: [] } });
    });
    await page.goto(
      "/asset-creation.html?projectId=play-1&scope=writing%3Ashow-1&version=2&episodeId=1"
    );
    const references = page.getByRole("region", { name: "已确认资产主参考" });
    await expect(references.getByText(/账单.*带字道具，待准备/)).toBeVisible({
      timeout: 20_000,
    });
    const generate = references.getByRole("button", {
      name: "生成缺少的 1 张主参考",
    });
    await generate.click();
    await expect(references.getByRole("alert")).toContainText(
      "默认图像模型暂不可用"
    );
    await generate.click();
    await expect(references.getByText(/林秀兰.*生成中/)).toBeVisible();
    expect(operationIds).toHaveLength(2);
    expect(new Set(operationIds).size).toBe(1);
    await page.reload();
    await expect(references.getByText(/林秀兰.*生成中/)).toBeVisible();
    const episode = page.getByLabel("集数范围");
    await episode.selectOption("2");
    await expect(references).toHaveCount(0);
    await episode.selectOption("1");
    await expect(references.getByText(/林秀兰.*生成中/)).toBeVisible();
    await page.getByRole("button", { name: "整套入库" }).click();
    await page.getByLabel("套装名称").fill("制作资产");
    await page.getByRole("button", { name: "保存资产套装" }).click();
    await page.getByRole("button", { name: "带此套装去本集视频创作" }).click();
    await expect(page.locator("body")).toHaveAttribute(
      "data-navigation",
      "/editor/draft-1?assetSet=pack-1&scope=writing%3Ashow-1&version=2&episodeId=1"
    );
  });
}

test("links a saved board on mobile and retries an interrupted asset save", async ({
  page,
}) => {
  let finishReading!: () => void;
  const reading = new Promise<void>((resolve) => {
    finishReading = resolve;
  });
  let saveAttempts = 0;
  await page.route("**/api/projects?limit=100", (route) =>
    route.fulfill({
      json: {
        items: [
          { id: "play-1", title: "签字前夜" },
          { id: "play-2", title: "另一部剧" },
        ],
      },
    })
  );
  await page.route("**/api/timed-storyboard/sources**", async (route) => {
    if (!route.request().url().includes("?"))
      return route.fulfill({ json: { data: { items: [trackedBoard] } } });
    expect(new URL(route.request().url()).searchParams.get("version")).toBe(
      "2"
    );
    await reading;
    return route.fulfill({
      json: {
        data: {
          ...trackedBoard,
          document: {
            boards: [
              {
                episodeId: "1",
                title: "第一集",
                scenes: [
                  {
                    id: "1-1",
                    location: "宴会厅",
                    characters: ["林秀兰"],
                    props: ["红色跑车", "车钥匙"],
                    anchor: "",
                    opening: "",
                    segments: [
                      {
                        shots: [
                          {
                            speaker: "林秀兰",
                            dialogue: "我不签。",
                            visual: "林秀兰把车钥匙放在桌上。",
                          },
                        ],
                      },
                    ],
                  },
                ],
              },
            ],
          },
        },
      },
    });
  });
  await page.route("**/api/assets?**", (route) =>
    route.fulfill({
      json: { data: { items: [], total: 0, page: 1, pageSize: 18 } },
    })
  );
  await page.route("**/api/assets/storyboard-intake", (route) => {
    const data = route.request().postDataJSON();
    expect(data.projectId).toBe("play-1");
    expect(
      data.candidates.find(({ name }: { name: string }) => name === "红色跑车")
        .aspectRatio
    ).toBe("9:16");
    expect(
      data.candidates.find(({ name }: { name: string }) => name === "车钥匙")
        .aspectRatio
    ).toBe("1:1");
    if (!saveAttempts++)
      return route.fulfill({
        status: 409,
        json: { error: "提交未完成，请重试。" },
      });
    return route.fulfill({
      json: {
        data: {
          items: data.candidates.map((asset: { name: string }) => ({
            ...asset,
            id: asset.name,
            existing: false,
          })),
        },
      },
    });
  });

  await page.goto("/asset-creation.html?projectId=play-1");
  await page.getByRole("button", { name: "从分镜导入" }).click();
  await page.getByLabel("分镜作品").selectOption(trackedBoard.scope);
  await page.getByRole("button", { name: "按规则识别" }).click();
  await expect(
    page.getByRole("button", { name: "正在按规则识别…" })
  ).toBeDisabled();
  finishReading();
  await expect(
    page.getByRole("group", { name: "林秀兰" }).getByLabel("角色音色")
  ).not.toHaveValue("");
  await expect(
    page.getByRole("group", { name: "红色跑车" }).getByLabel("画幅")
  ).toHaveValue("9:16");
  await page
    .getByRole("group", { name: "红色跑车" })
    .getByLabel("视觉设定")
    .fill("红色车漆");
  await page.goto("/screenplay.html");
  await page.goto("/asset-creation.html");
  await expect(page.getByLabel("制作项目")).toHaveValue("play-1");
  await expect(page.getByLabel("分镜作品")).toHaveValue(trackedBoard.scope);
  await expect(
    page.getByRole("group", { name: "红色跑车" }).getByLabel("视觉设定")
  ).toHaveValue("红色车漆");
  await expect(page.getByLabel("分镜作品")).toBeDisabled();
  await page.getByLabel("制作项目").selectOption("play-2");
  await expect(page.getByLabel("制作项目")).toHaveValue("play-1");
  await expect(
    page.getByText("请先保存或放弃待保存的导入，再切换项目。")
  ).toBeVisible();
  await page.getByRole("button", { name: "保存 4 项剧内资产" }).click();
  await expect(page.getByText("提交未完成，请重试。")).toBeVisible();
  await page.getByRole("button", { name: "保存 4 项剧内资产" }).click();
  await expect(page.getByText(/已保存 4 项新资产/)).toBeVisible();
  await page
    .getByRole("navigation", { name: "资产子库" })
    .getByRole("link", { name: "道具" })
    .click();
  await page.goto("/screenplay.html");
  const refreshedAssets = page.waitForRequest((request) => {
    const url = new URL(request.url());
    return (
      url.pathname === "/api/assets" &&
      url.searchParams.get("projectId") === "play-1" &&
      url.searchParams.get("kind") === "prop"
    );
  });
  await page.goto("/asset-creation.html");
  await refreshedAssets;
  await expect(
    page
      .getByRole("navigation", { name: "资产子库" })
      .getByRole("link", { name: "道具" })
  ).toHaveAttribute("aria-current", "page");
  await page.reload();
  await expect(page.getByLabel("制作项目")).toHaveValue("play-1");
  await expect(
    page.getByRole("button", { name: "从分镜导入" })
  ).toHaveAttribute("aria-expanded", "false");
  expect(
    await page.evaluate(() => document.documentElement.scrollWidth)
  ).toBeLessThanOrEqual(375);
  await page.goto("/asset-creation.html?projectId=play-2");
  await expect(page.getByLabel("制作项目")).toHaveValue("play-2");
  await expect(page.getByRole("group", { name: "红色跑车" })).toHaveCount(0);
});

test("imports an annotated text board on desktop and blocks a save until a project is selected", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 960 });
  await page.route("**/api/projects?limit=100", (route) =>
    route.fulfill({ json: { items: [] } })
  );
  await page.route("**/api/timed-storyboard/sources", (route) =>
    route.fulfill({ json: { data: { items: [] } } })
  );
  await page.goto("/asset-creation.html?projectId=");
  await page.getByRole("button", { name: "从分镜导入" }).click();
  await page.getByRole("button", { name: "导入分镜文件" }).click();
  await page
    .getByLabel("分镜文件（ZIP、JSON、TXT 或 Markdown）")
    .setInputFiles({
      name: "分镜.txt",
      mimeType: "text/plain",
      buffer: Buffer.from(
        "分镜01：15s\n场景：仓库\n人物：小林@小林-1\n道具：钥匙\n△小林拿出钥匙。\n台词（小林的声音：轻声）：来。"
      ),
    });
  await page.getByRole("button", { name: "按规则识别" }).click();
  await expect(page.getByRole("group", { name: "小林" })).toBeVisible();
  await expect(
    page.getByRole("button", { name: "保存 3 项剧内资产" })
  ).toBeDisabled();
  await expect(page.getByText("选择归属项目后即可保存。")).toBeVisible();
  expect(
    await page.evaluate(() => document.documentElement.scrollWidth)
  ).toBeLessThanOrEqual(1440);
});

for (const width of [375, 1440]) {
  test(`${width}px 角色出图在参考图区，等待可刷新，未知任务优先于草案`, async ({
    page,
  }) => {
    await page.setViewportSize({ width, height: 900 });
    const image =
      "data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7";
    const media = {
      id: "candidate",
      variantId: "base",
      source: "generated",
      technicalStatus: "valid",
      contentUrl: image,
      contentHash: "fixture",
      width: 320,
      height: 480,
      reviews: [],
    };
    const base = {
      id: "base",
      role: "base",
      name: "基础定妆",
      axes: {},
      parentMediaIds: [],
      selectionVersion: 0,
      selectedMediaId: null as string | null,
      media: [] as (typeof media)[],
    };
    const revision = {
      id: "rev",
      number: 1,
      definition: { description: "蓝外套，短发" },
      source: {},
      variants: [base],
    };
    const plan = {
      id: "main-plan",
      variantId: "base",
      request: {
        target: "asset",
        count: 1,
        aspectRatio: "9:16",
        planned: [],
        compiled: [],
        prompt: "定妆",
      },
      jobs: [],
      attempts: [],
      status: "QUEUED",
      error: "",
    };
    let plans: (typeof plan)[] = [];
    const operations: string[] = [];
    let finish!: () => void;
    const waiting = new Promise<void>((resolve) => {
      finish = resolve;
    });
    await page.route("**/api/**", async (route) => {
      const { pathname, searchParams } = new URL(route.request().url());
      if (pathname === "/api/writing-skills/personal")
        return route.fulfill({ json: [] });
      if (pathname === "/api/assets/storyboard-analysis")
        return route.fulfill({ json: { data: null } });
      const asset = {
        id: "character-1",
        projectId: "play-1",
        name: "林秀兰",
        kind: "character",
        version: 1,
        revision,
        revisions: [revision],
        instances: [],
        plans,
      };
      if (pathname === "/api/projects")
        return route.fulfill({
          json: {
            items: [
              { id: "play-1", title: "老字号" },
              { id: "play-2", title: "新项目" },
            ],
          },
        });
      if (pathname === "/api/assets") {
        const items =
          searchParams.get("projectId") === "play-1" &&
          searchParams.get("kind") === "character"
            ? [asset]
            : [];
        return route.fulfill({
          json: { data: { items, total: items.length, page: 1, pageSize: 18 } },
        });
      }
      if (pathname === "/api/assets/character-1")
        return route.fulfill({ json: { data: asset } });
      if (pathname.endsWith("/generate-main")) {
        const data = route.request().postDataJSON();
        expect(data.expectedVersion).toBe(1);
        operations.push(data.operationId);
        if (operations.length === 1) {
          await waiting;
          return route.fulfill({
            status: 400,
            json: { error: "请先在设置中启用图像模型，再重试生成。" },
          });
        }
        plans = [plan];
        return route.fulfill({ json: { data: plan } });
      }
      if (pathname.endsWith("/select-media")) {
        expect(route.request().postDataJSON()).toMatchObject({
          mediaId: "candidate",
          expectedSelectionVersion: 0,
        });
        base.selectedMediaId = "candidate";
        return route.fulfill({ json: {} });
      }
      return route.fulfill({ json: { data: [] } });
    });
    await page.goto("/asset-creation.html?projectId=play-1");
    await expect(
      page.getByRole("button", { name: "从分镜导入" })
    ).toHaveAttribute("aria-expanded", "false");
    const list = page.getByRole("complementary", { name: "剧内资产列表" });
    await list.getByRole("textbox", { name: "搜索资产" }).fill("林秀兰");
    await list.getByRole("button", { name: "搜索", exact: true }).click();
    await list.getByRole("button", { name: "打开林秀兰" }).click();
    const detail = page.getByRole("region", { name: "当前资产", exact: true });
    if (width < 1024) {
      await expect(list).toBeHidden();
      await detail.getByRole("button", { name: "返回资产列表" }).click();
      await expect(list.getByRole("textbox", { name: "搜索资产" })).toHaveValue(
        "林秀兰"
      );
      await list.getByRole("button", { name: "打开林秀兰" }).click();
    } else {
      await expect(
        list.getByRole("button", { name: "打开林秀兰" })
      ).toHaveAttribute("aria-current", "true");
    }
    await detail.getByRole("button", { name: "设定与音色" }).click();
    await detail.getByLabel("视觉设定").fill("修改中的设定");
    await page.getByLabel("制作项目").selectOption("play-2");
    await expect(page.getByLabel("制作项目")).toHaveValue("play-1");
    await expect(detail.getByLabel("视觉设定")).toHaveValue("修改中的设定");
    await detail.getByRole("button", { name: "放弃修改并载入当前版" }).click();
    await detail.getByRole("button", { name: "参考图", exact: true }).click();
    await expect(
      detail.getByRole("button", { name: "加入当前作品" })
    ).toHaveCount(0);
    const generate = detail.getByRole("button", {
      name: "生成角色定妆图",
      exact: true,
    });
    await generate.click();
    await expect(
      detail.getByRole("button", { name: "正在生成角色定妆图…" })
    ).toBeDisabled();
    finish();
    await expect(
      detail.getByRole("link", { name: "打开模型设置" })
    ).toBeVisible();
    await generate.click();
    await expect(detail.getByText(/正在排队/)).toBeVisible();
    expect(operations[0]).toBe(operations[1]);
    await page.reload();
    await expect(
      detail.getByRole("button", { name: "正在生成角色定妆图…" })
    ).toBeDisabled();

    plans = [
      { ...plan, id: "newer-draft", status: "DRAFT" },
      { ...plan, status: "UNKNOWN", error: "供应商回执待核对" },
    ];
    await page.reload();
    await expect(generate).toBeDisabled();
    await detail.getByRole("button", { name: "结果待核对 · 查看任务" }).click();
    await expect(detail.getByLabel("生成计划详情")).toContainText("结果未知");
    await expect(
      detail.getByRole("button", { name: "查看生成计划" })
    ).toBeDisabled();

    base.media = [media];
    plans = [{ ...plan, status: "COMPLETED" }];
    await page.reload();
    await expect(
      detail.getByRole("img", { name: "林秀兰待选候选图" })
    ).toBeVisible();
    await detail.getByRole("button", { name: "选为主图" }).click();
    await expect(
      detail.getByRole("img", { name: "林秀兰已选参考图" })
    ).toBeVisible();
    await expect(detail.getByText("已选定 · 待用途审核").first()).toBeVisible();
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth)
    ).toBeLessThanOrEqual(width);
  });
}

test("keeps visible phone text as a square prop and opens the saved reference workflow", async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.route("**/api/projects?limit=100", (route) =>
    route.fulfill({
      json: { items: [{ id: "play-1", title: "预约" }] },
    })
  );
  await page.route("**/api/timed-storyboard/sources", (route) =>
    route.fulfill({
      json: { data: { items: [] } },
    })
  );
  await page.route("**/api/assets?**", (route) =>
    route.fulfill({
      json: { data: { items: [], total: 0, page: 1, pageSize: 18 } },
    })
  );
  await page.route("**/api/assets/storyboard-intake", (route) => {
    const { candidates } = route.request().postDataJSON();
    expect(
      candidates
        .filter(({ kind }: { kind: string }) => kind === "character")
        .map(({ name }: { name: string }) => name)
    ).toEqual(["秀兰"]);
    expect(
      candidates.filter(({ kind }: { kind: string }) => kind === "prop")
    ).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ name: "体检预约单", aspectRatio: "1:1" }),
        expect.objectContaining({ name: "照护记录及副本", aspectRatio: "1:1" }),
        expect.objectContaining({
          name: "手机",
          aspectRatio: "1:1",
          displayText: "体检预约成功；周五上午九点",
        }),
      ])
    );
    return route.fulfill({
      json: {
        data: {
          items: candidates.map(
            ({ name, kind }: { name: string; kind: string }) => ({
              name,
              kind,
              id: name === "手机" ? "phone-1" : name,
              existing: false,
            })
          ),
        },
      },
    });
  });
  await page.goto("/asset-creation.html?projectId=play-1");
  await page.getByRole("button", { name: "从分镜导入" }).click();
  await page.getByRole("button", { name: "导入分镜文件" }).click();
  await page
    .getByLabel("分镜文件（ZIP、JSON、TXT 或 Markdown）")
    .setInputFiles({
      name: "分镜.txt",
      mimeType: "text/plain",
      buffer: Buffer.from(
        "第一集\n场景：客厅\n人物：秀兰、体检预约单、照护记录及副本\n道具：纸杯\n△秀兰打开手机，屏幕显示「体检预约成功；周五上午九点」。"
      ),
    });
  await page.getByRole("button", { name: "按规则识别" }).click();
  const phone = page.getByRole("group", { name: "手机", exact: true });
  await expect(phone.getByLabel("画面可见文字（选填）")).toHaveValue(
    "体检预约成功；周五上午九点"
  );
  await expect(
    page.getByRole("group", { name: "纸杯", exact: true })
  ).toHaveCount(0);
  await page.getByRole("button", { name: "保存 5 项剧内资产" }).click();
  await expect(
    page.getByRole("link", { name: "为手机制作参考图" })
  ).toHaveAttribute("href", "?projectId=play-1&kind=prop&assetId=phone-1");
});

for (const width of [390, 1366]) {
  test(`${width}px 模型和 Skill 提交两步识别，刷新恢复和确认状态`, async ({
    page,
  }) => {
    await page.setViewportSize({ width, height: 900 });
    const initial = { id: "analysis", source: "第1集", stage: "recognize" };
    const asset = {
      key: "prop:接班表",
      name: "接班表",
      kind: "prop",
      priority: "P0",
      reason: "镜头使用接班表",
      aspectRatio: "1:1",
      appearances: [{ shot: "1/1-1/S15", quote: "吴敏摊开接班表" }],
    };
    const state = {
      assetId: "prop-id",
      shot: "1/1-1/S15",
      quote: "摊开接班表",
      start: "收起",
      end: "空表",
    };
    const saved = [{ key: asset.key, id: state.assetId, name: asset.name }];
    let task: Record<string, unknown> | null = null;
    await page.route("**/api/projects?limit=100", (route) =>
      route.fulfill({ json: { items: [{ id: "play-1", title: "测试" }] } })
    );
    await page.route("**/api/timed-storyboard/sources", (route) =>
      route.fulfill({ json: { data: { items: [trackedBoard] } } })
    );
    await page.route("**/api/assets?**", (route) =>
      route.fulfill({
        json: { data: { items: [], total: 0, page: 1, pageSize: 18 } },
      })
    );
    await page.route("**/api/ai-models/configs", (route) =>
      route.fulfill({
        json: {
          configs: [
            {
              id: "llm1",
              providerId: "p1",
              provider: {
                id: "p1",
                category: "LLM",
                models: [{ id: "text", name: "验收文字模型" }],
              },
              selectedModel: "text",
              isDefault: true,
              testStatus: "SUCCESS",
              isEnabled: true,
            },
          ],
        },
      })
    );
    await page.route("**/api/writing-skills/personal", (route) =>
      route.fulfill({ json: [] })
    );
    await page.route("**/api/assets/storyboard-analysis**", (route) => {
      if (route.request().method() === "GET") {
        const id = new URL(route.request().url()).searchParams.get("id");
        return route.fulfill({
          json: {
            data:
              id === "analysis"
                ? { ...initial, status: "COMPLETED", assets: [asset], saved }
                : task,
          },
        });
      }
      const input = route.request().postDataJSON();
      if (input.action === "recognize") {
        expect(input).toMatchObject({
          projectId: "play-1",
          configId: "llm1",
          modelId: "text",
          builtin: true,
          personal: [],
          source: { scope: trackedBoard.scope, version: 2 },
        });
        task = { ...initial, status: "PENDING" };
      } else if (input.action === "save-assets") {
        expect(input.selection).toEqual([
          expect.objectContaining({ name: "接班表", aspectRatio: "1:1" }),
        ]);
        task = { ...initial, status: "COMPLETED", assets: [asset], saved };
      } else if (input.action === "states") {
        expect(input.parentId).toBe("analysis");
        task = {
          id: "states",
          parentId: "analysis",
          source: "第1集",
          stage: "states",
          status: "COMPLETED",
          saved,
          states: [state],
        };
      } else if (input.action === "confirm-states") {
        expect(input.states[0]).toMatchObject({ end: "已签认" });
        task = { ...task, confirmed: true, states: input.states };
      }
      return route.fulfill({ json: { data: task } });
    });
    await page.goto("/asset-creation.html?projectId=play-1");
    await page.getByRole("button", { name: "从分镜导入" }).click();
    await page.getByLabel("分镜作品").selectOption(trackedBoard.scope);
    await page
      .getByRole("button", { name: "识别分镜资产", exact: true })
      .click();
    await expect(
      page.getByRole("button", { name: "正在识别分镜资产…" })
    ).toBeDisabled();
    await page.reload();
    const expand = page.getByRole("button", { name: "从分镜导入" });
    if ((await expand.getAttribute("aria-expanded")) === "false")
      await expand.click();
    await expect(
      page.getByRole("button", { name: "正在识别分镜资产…" })
    ).toBeDisabled();
    task = { ...initial, status: "COMPLETED", assets: [asset] };
    await page.getByText("即梦资产提示词 · 1 条", { exact: true }).click();
    await page
      .getByLabel("要复制的提示词")
      .selectOption({ label: "接班表 · 道具三视图 · 16:9" });
    await expect(
      page.getByRole("textbox", { name: "即梦提示词", exact: true })
    ).toHaveValue(/哈苏 X1D[\s\S]*正面、侧面、背面三视图/);
    await page.evaluate(() => {
      Object.defineProperty(navigator, "clipboard", {
        configurable: true,
        value: { writeText: () => Promise.reject(new Error("剪贴板不可用")) },
      });
    });
    await page
      .getByRole("button", { name: "复制即梦提示词", exact: true })
      .click();
    await expect(
      page.getByText("浏览器无法自动复制，已选中文字，请手动复制。", {
        exact: true,
      })
    ).toBeVisible();
    await page.getByRole("button", { name: "确认 1 项资产" }).click();
    await page
      .getByRole("button", { name: "识别镜头状态", exact: true })
      .click();
    await page.getByText("接班表 · 1/1-1/S15", { exact: true }).click();
    await page.getByLabel("出镜状态").fill("已签认");
    await page.getByRole("button", { name: "确认镜头状态" }).click();
    await expect(page.getByText(/状态已确认/)).toBeVisible();
    await page.reload();
    if ((await expand.getAttribute("aria-expanded")) === "false")
      await expand.click();
    await page.getByText("即梦资产提示词 · 1 条", { exact: true }).click();
    await expect(
      page.getByRole("textbox", { name: "全部即梦资产提示词", exact: true })
    ).toHaveValue(/接班表[\s\S]*三视图/);
    await page.evaluate(() => {
      Object.defineProperty(navigator, "clipboard", {
        configurable: true,
        value: {
          writeText: (value: string) =>
            Promise.resolve(
              sessionStorage.setItem("copied-asset-prompts", value)
            ),
        },
      });
    });
    await page.getByRole("button", { name: "复制全部即梦资产提示词" }).click();
    await expect(page.getByText("已复制", { exact: true })).toBeVisible();
    expect(
      await page.evaluate(() => sessionStorage.getItem("copied-asset-prompts"))
    ).toContain("正面、侧面、背面三视图");
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth)
    ).toBeLessThanOrEqual(width);
  });
}
