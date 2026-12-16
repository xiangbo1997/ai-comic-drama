import { expect, test } from "@playwright/test";
import {
  emptyTimedDocument,
  parseBoardTable,
} from "../../src/lib/timed-storyboard";

for (const width of [375, 1280]) {
  test(`区间重拍提交和拼接重试 ${width}`, async ({ page }) => {
    await page.setViewportSize({ width, height: 820 });
    const endpoint = "/api/projects/board-project/video-board";
    let phase = "";
    const seen: unknown[] = [];
    const card = {
      id: "reshoot-card",
      title: "走廊",
      prompt: "走进长廊",
      duration: 8,
      aspectRatio: "9:16",
      references: [],
      sourceSceneIds: [],
    };
    await page.route("**/api/**", async (route) => {
      const { pathname } = new URL(route.request().url());
      if (pathname === endpoint)
        return route.fulfill({
          json: {
            board: {
              id: "board",
              version: 1,
              document: {
                name: "测试",
                defaults: { duration: 8, aspectRatio: "9:16" },
                cards: [card],
              },
              history: [],
              assets: [],
            },
          },
        });
      if (pathname === endpoint + "/generate") {
        if (route.request().method() === "POST") {
          const body = route.request().postDataJSON();
          seen.push(body);
          phase = body.action === "retry" ? "COMPLETED" : "MERGE_FAILED";
        }
        return route.fulfill({
          json: {
            groups: [
              ...(phase
                ? [
                    {
                      id: "new",
                      cardId: card.id,
                      cardVersion: 1,
                      status: phase,
                      reshoot: {
                        startMs: 1250,
                        endMs: 2500,
                        sourceResultId: "source",
                      },
                      results: [
                        {
                          id: "result",
                          status: phase,
                          phase: "merge",
                          ...(phase === "COMPLETED"
                            ? { videoUrl: "/new.mp4", duration: 8 }
                            : { error: "已保留重拍片段" }),
                        },
                      ],
                    },
                  ]
                : []),
              {
                id: "old",
                cardId: card.id,
                cardVersion: 1,
                status: "COMPLETED",
                results: [
                  {
                    id: "source",
                    status: "COMPLETED",
                    videoUrl: "/source.mp4",
                    duration: 8,
                  },
                ],
              },
            ],
          },
        });
      }
      return route.fulfill({ json: { configs: [], jobs: [] } });
    });
    await page.goto("/video-board.html");
    await page.getByText("重拍视频区间", { exact: true }).click();
    await page.getByLabel("开始（秒）").fill("1.25");
    await page.getByLabel("结束（秒）").fill("2.50");
    await page.getByLabel("区间重拍提示词").fill("改变走廊内的灯光");
    await page.getByRole("button", { name: "生成并拼回所选区间" }).click();
    await expect(page.getByText("已保留重拍片段")).toBeVisible();
    await page.reload();
    await page.getByRole("button", { name: "重试拼接" }).click();
    await expect(page.locator('video[src="/new.mp4"]')).toBeVisible();
    await expect(page.locator('video[src="/source.mp4"]')).toBeVisible();
    expect(seen).toEqual([
      expect.objectContaining({
        expectedVersion: 1,
        reshoot: {
          sourceResultId: "source",
          startMs: 1250,
          endMs: 2500,
          prompt: "改变走廊内的灯光",
        },
      }),
      expect.objectContaining({ action: "retry", resultId: "result" }),
    ]);
  });
}

test("AI优化与配音UI：原稿保留、角色隔离和刷新恢复", async ({ page }) => {
  const endpoint = "/api/projects/board-project/video-board";
  const voice = {
    id: "voice-ref",
    type: "voice",
    alias: "@使用林秀兰的声音",
    name: "林秀兰",
    voiceId: "voice",
    provider: "volcano",
  };
  const prompt =
    "台词（陈国栋的声音·平淡）：秀兰，签了吧。\n台词（林秀兰@使用林秀兰的声音的声音·激动）：我三十年没上班？\n台词（陈子昂的声音·不耐）：妈，这事我来定。";
  const document = {
    name: "声音画板",
    defaults: { duration: 8, aspectRatio: "9:16" },
    cards: [
      {
        id: "card",
        title: "宴会厅",
        prompt,
        references: [voice],
        duration: 8,
        aspectRatio: "9:16",
        sourceSceneIds: [],
      },
    ],
  };
  let jobStatus = "";
  let submitted:
    | {
        lines: Array<{
          start: number;
          end: number;
          startMs: number;
          referenceId: string;
        }>;
      }
    | undefined;
  let finishOptimize = () => {};
  const gate = new Promise<void>((resolve) => {
    finishOptimize = resolve;
  });
  await page.route("**" + endpoint, (route) =>
    route.fulfill({
      json: {
        board: { id: "board", version: 1, document, history: [], assets: [] },
      },
    })
  );
  await page.route("**/api/ai-models/configs", (route) =>
    route.fulfill({ json: { configs: [] } })
  );
  await page.route("**" + endpoint + "/generate", (route) =>
    route.fulfill({
      json: {
        groups: [
          {
            id: "group",
            cardId: "card",
            cardVersion: 1,
            status: "COMPLETED",
            sourcePrompt: prompt,
            references: [voice],
            results: [
              {
                id: "result",
                status: "COMPLETED",
                videoUrl: "/test.mp4",
                duration: 8,
              },
            ],
          },
        ],
      },
    })
  );
  await page.route("**" + endpoint + "/optimize", async (route) => {
    await gate;
    await route.fulfill({
      json: { prompt: prompt + "\n结束状态：三人未移动。" },
    });
  });
  await page.route("**" + endpoint + "/voice", (route) => {
    if (route.request().method() === "POST") {
      submitted = route.request().postDataJSON();
      jobStatus = "PROCESSING";
      return route.fulfill({
        json: {
          job: { id: "voice-job", sourceResultId: "result", status: jobStatus },
        },
      });
    }
    return route.fulfill({
      json: {
        jobs: jobStatus
          ? [
              {
                id: "voice-job",
                sourceResultId: "result",
                status: jobStatus,
                resultId: jobStatus === "COMPLETED" ? "voiced" : undefined,
              },
            ]
          : [],
      },
    });
  });
  await page.goto("/video-board.html");
  await page.getByRole("checkbox", { name: "自动保存" }).uncheck();
  await page.getByText("AI 提示词优化", { exact: true }).click();
  await page
    .getByRole("button", { name: "生成本卡优化候选", exact: true })
    .click();
  await expect(
    page.getByRole("button", { name: "正在优化本卡提示词…" })
  ).toBeDisabled();
  await expect(page.getByRole("textbox", { name: "卡片提示词" })).toHaveValue(
    prompt
  );
  finishOptimize();
  await expect(
    page.getByRole("textbox", { name: "待采用提示词候选" })
  ).toHaveValue(/结束状态/);
  await expect(page.getByRole("textbox", { name: "卡片提示词" })).toHaveValue(
    prompt
  );
  await page.getByRole("button", { name: "采用候选为当前正文" }).click();
  await expect(page.getByRole("textbox", { name: "卡片提示词" })).toHaveValue(
    /结束状态/
  );
  await page.getByText("多角色配音并合成", { exact: true }).click();
  await expect(page.getByRole("combobox", { name: "第1句音色" })).toHaveValue(
    ""
  );
  await expect(page.getByRole("combobox", { name: "第2句音色" })).toHaveValue(
    "voice-ref"
  );
  await expect(page.getByRole("combobox", { name: "第3句音色" })).toHaveValue(
    ""
  );
  await page
    .getByRole("button", { name: "生成配音并合成这个视频", exact: true })
    .click();
  await expect(page.getByRole("alert")).toContainText("每句选中的对白");
  await page.getByRole("checkbox", { name: "陈国栋", exact: true }).uncheck();
  await page.getByRole("checkbox", { name: "陈子昂", exact: true }).uncheck();
  await page.getByRole("spinbutton", { name: "第2句开始秒数" }).fill("2.5");
  await page
    .getByRole("button", { name: "生成配音并合成这个视频", exact: true })
    .click();
  await expect(
    page.getByRole("button", { name: "正在配音并合成…", exact: true })
  ).toBeDisabled();
  expect(submitted?.lines).toHaveLength(1);
  expect(submitted?.lines[0]).toMatchObject({
    referenceId: "voice-ref",
    startMs: 2500,
  });
  expect(prompt.slice(submitted!.lines[0].start, submitted!.lines[0].end)).toBe(
    "我三十年没上班？"
  );
  await page.reload();
  await page.getByText("多角色配音并合成", { exact: true }).click();
  await expect(
    page.getByRole("button", { name: "正在配音并合成…", exact: true })
  ).toBeDisabled();
  await expect(
    page.getByRole("spinbutton", { name: "第2句开始秒数" })
  ).toHaveValue("2.5");
  jobStatus = "COMPLETED";
  await expect(
    page.getByText("配音合成完成，待成片复核。", { exact: true })
  ).toBeVisible();
  await expect(
    page.getByRole("link", { name: "下载配音合成结果" })
  ).toHaveAttribute("href", /voiced/);
});

const endpoint = "/api/projects/board-project/video-board";
const reference = {
  id: "ref",
  type: "image",
  alias: "@林秀兰-1",
  name: "林秀兰",
  assetId: "asset",
  revisionId: "revision",
  variantId: "variant",
  mediaId: "media",
  contentHash: "a".repeat(64),
  kind: "character",
};
const original =
  "人物：林秀兰@林秀兰-1。\n初始站位：林秀兰@林秀兰-1围裙立主桌边。\n镜头一：近景，推。";

for (const width of [390, 1366]) {
  test(`优化${width}：刷新读取原回执，未知禁止重投，完成候选保留原文`, async ({
    page,
  }) => {
    await page.setViewportSize({ width, height: 900 });
    const document = {
      name: "恢复画板",
      defaults: { duration: 8, aspectRatio: "9:16" },
      cards: [
        {
          id: "card",
          title: "卡片",
          prompt: original,
          references: [reference],
          duration: 8,
          aspectRatio: "9:16",
          sourceSceneIds: [],
        },
      ],
    };
    let status = "PROCESSING";
    let posts = 0;
    await page.addInitScript(
      ({ original }) =>
        localStorage.setItem(
          "video-board-optimize/board-project",
          JSON.stringify({
            cardId: "card",
            original,
            operationId: "original-operation",
          })
        ),
      { original }
    );
    await page.route(`**${endpoint}`, (route) =>
      route.fulfill({
        json: {
          board: { id: "board", version: 1, document, assets: [], history: [] },
        },
      })
    );
    await page.route("**/api/ai-models/configs", (route) =>
      route.fulfill({ json: { configs: [] } })
    );
    await page.route(`**${endpoint}/generate`, (route) =>
      route.fulfill({ json: { groups: [] } })
    );
    await page.route(`**${endpoint}/optimize**`, (route) => {
      if (route.request().method() === "POST") posts++;
      return route.fulfill({
        json: {
          status,
          prompt: status === "COMPLETED" ? original + "缓慢推近。" : undefined,
          error: status === "UNKNOWN" ? "原优化请求结果待核对" : undefined,
        },
      });
    });
    await page.goto("/video-board.html");
    await page.getByText("AI 提示词优化", { exact: true }).click();
    await expect(
      page.getByRole("button", { name: "正在优化本卡提示词…", exact: true })
    ).toBeDisabled();
    await page.reload();
    await page.getByText("AI 提示词优化", { exact: true }).click();
    await expect(
      page.getByRole("button", { name: "正在优化本卡提示词…", exact: true })
    ).toBeDisabled();
    status = "UNKNOWN";
    await expect(
      page.getByRole("button", { name: "优化结果待核对原通道", exact: true })
    ).toBeDisabled();
    status = "COMPLETED";
    await expect(
      page.getByRole("textbox", { name: "待采用提示词候选" })
    ).toHaveValue(original + "缓慢推近。");
    await expect(page.getByRole("textbox", { name: "卡片提示词" })).toHaveValue(
      original
    );
    expect(posts).toBe(0);
    expect(
      await page.evaluate(
        () => window.document.documentElement.scrollWidth <= window.innerWidth
      )
    ).toBe(true);
  });
}

for (const width of [390, 1366])
  test(`画板${width}：原文、引用、保存失败和刷新等待`, async ({ page }) => {
    await page.setViewportSize({ width, height: 900 });
    let version = 1;
    let saved = {
      name: "宴会厅画板",
      defaults: { duration: 8, aspectRatio: "9:16", videoConfigId: "config" },
      cards: [
        {
          id: "card",
          title: "宴会厅",
          prompt: original,
          references: [reference],
          duration: 8,
          aspectRatio: "9:16",
          videoConfigId: "config",
          sourceSceneIds: [],
        },
      ],
    };
    let failSave = false;
    let processing = false;
    const snapshot = () => ({
      id: "board",
      version,
      document: saved,
      history: [{ version, createdAt: new Date().toISOString() }],
      assets: [
        {
          assetId: "asset",
          revisionId: "revision",
          kind: "character",
          name: "林秀兰",
          definition: {},
          images: [
            {
              variantId: "variant",
              variantName: "正面",
              mediaId: "media",
              contentHash: "a".repeat(64),
            },
          ],
        },
      ],
    });
    await page.route("**/api/ai-models/configs", (route) =>
      route.fulfill({
        json: {
          configs: [
            {
              id: "config",
              provider: {
                id: "provider",
                name: "Muse",
                slug: "muse",
                category: "VIDEO",
                models: [{ id: "muse-video", name: "Muse 视频" }],
              },
              selectedModel: "muse-video",
              testStatus: "SUCCESS",
              isDefault: true,
            },
          ],
        },
      })
    );
    await page.route(`**${endpoint}`, async (route) => {
      if (route.request().method() === "GET")
        return route.fulfill({ json: { board: snapshot() } });
      if (failSave)
        return route.fulfill({
          status: 409,
          json: { error: "其他页面已保存新版，请先比较" },
        });
      saved = route.request().postDataJSON().document;
      version++;
      return route.fulfill({ json: { board: snapshot() } });
    });
    await page.route(`**${endpoint}/generate`, async (route) => {
      if (route.request().method() === "POST") processing = true;
      return route.fulfill({
        json: {
          groups: processing
            ? [
                {
                  id: "group",
                  cardId: "card",
                  cardVersion: version,
                  status: "PROCESSING",
                  results: [],
                },
              ]
            : [],
        },
      });
    });
    await page.goto("/video-board.html");
    const prompt = page.getByRole("textbox", { name: "卡片提示词" });
    await expect(prompt).toHaveValue(original);
    await page.screenshot({
      path: `../.codex/artifacts/video-board-implementation-20261209/frontend-${width}.png`,
      fullPage: true,
    });
    await expect(
      page
        .getByRole("region", { name: "参考素材池" })
        .getByText(/@林秀兰-1/)
        .first()
    ).toBeVisible();
    await page.getByRole("checkbox", { name: "自动保存" }).uncheck();
    failSave = true;
    await prompt.fill(original + "\n结束状态：三人未移动。");
    await page.getByRole("button", { name: "保存画板", exact: true }).click();
    await expect(page.getByRole("alert")).toContainText("其他页面");
    await expect(prompt).toHaveValue(/三人未移动/);
    failSave = false;
    await page.getByRole("button", { name: "保存画板", exact: true }).click();
    await expect(page.getByText(/已保存 · 版本 2/).first()).toBeVisible();
    await page
      .getByRole("button", { name: "生成本卡视频", exact: true })
      .click();
    await expect(
      page.getByRole("button", { name: "正在生成本卡视频…", exact: true })
    ).toBeDisabled();
    await page.reload();
    await expect(
      page.getByRole("button", { name: "正在生成本卡视频…", exact: true })
    ).toBeDisabled();
    await expect(prompt).toHaveValue(/三人未移动/);
    expect(
      await page.evaluate(
        () => document.documentElement.scrollWidth <= innerWidth
      )
    ).toBe(true);
  });

test("粘贴引用选择具体图，单处替换与原文保真", async ({ page }) => {
  const first = { ...reference };
  const second = {
    id: "side",
    type: "image",
    alias: "@林秀兰-2",
    name: "林秀兰",
    kind: "character",
    mediaId: "upload:side-media",
    contentHash: "b".repeat(64),
    purpose: "侧面",
  };
  const doc = {
    name: "引用测试",
    defaults: { duration: 8, aspectRatio: "9:16" },
    cards: [
      {
        id: "card",
        title: "宴会厅",
        prompt: original,
        references: [first, second],
        duration: 8,
        aspectRatio: "9:16",
        sourceSceneIds: [],
      },
    ],
  };
  await page.route(`**${endpoint}`, (route) =>
    route.fulfill({
      json: {
        board: {
          id: "board",
          version: 1,
          document: doc,
          history: [],
          assets: [],
        },
      },
    })
  );
  await page.route(`**${endpoint}/generate`, (route) =>
    route.fulfill({ json: { groups: [] } })
  );
  await page.route("**/api/ai-models/configs", (route) =>
    route.fulfill({ json: { configs: [] } })
  );
  await page.goto("/video-board.html");
  await page.getByRole("checkbox", { name: "自动保存" }).uncheck();
  await page.getByText("查看与替换正文引用", { exact: true }).click();
  await page
    .getByRole("button", { name: "替换此处", exact: true })
    .first()
    .click();
  await page.getByRole("button", { name: /林秀兰.*图片 · 侧面/ }).click();
  const prompt = page.getByRole("textbox", { name: "卡片提示词" });
  await expect(prompt).toHaveValue(
    "人物：林秀兰@林秀兰-2。\n初始站位：林秀兰@林秀兰-1围裙立主桌边。\n镜头一：近景，推。"
  );
  await prompt.fill(
    "道具：股权转让协议@股权转让协议-2。\n结束状态：三人未移动。"
  );
  await expect(
    page.getByText("以下标记尚未关联具体素材，处理后才能生成：")
  ).toBeVisible();
  await page.getByRole("button", { name: "解除这处标记" }).click();
  await expect(prompt).toHaveValue(
    "道具：股权转让协议。\n结束状态：三人未移动。"
  );
  await page.getByRole("button", { name: "复制卡片", exact: true }).click();
  await expect(page.getByRole("textbox", { name: "卡片提示词" })).toHaveCount(
    2
  );
});

test("新卡数量、导入差异与图片上传失败反馈", async ({ page }) => {
  const doc = {
    name: "新画板",
    defaults: { duration: 8, aspectRatio: "9:16" },
    cards: [],
  };
  await page.route(`**${endpoint}`, (route) =>
    route.fulfill({
      json: {
        board: {
          id: "board",
          version: 0,
          document: doc,
          history: [],
          assets: [],
        },
      },
    })
  );
  await page.route(`**${endpoint}/generate`, (route) =>
    route.fulfill({ json: { groups: [] } })
  );
  await page.route("**/api/ai-models/configs", (route) =>
    route.fulfill({ json: { configs: [] } })
  );
  const projectReads: string[] = [];
  await page.route("**/api/projects/board-project", (route) => {
    projectReads.push(route.request().url());
    return route.fulfill({ json: {} });
  });
  await page.route(`**${endpoint}/media`, (route) =>
    route.fulfill({ status: 422, json: { error: "图片解码失败，请更换文件" } })
  );
  await page.goto("/video-board.html");
  await page.getByRole("checkbox", { name: "自动保存" }).uncheck();
  await page.getByRole("spinbutton", { name: "新增卡片数量" }).fill("2");
  await page.getByRole("button", { name: "添加空白卡片", exact: true }).click();
  await expect(page.getByRole("textbox", { name: "卡片提示词" })).toHaveCount(
    2
  );
  const input = page.getByLabel("导入分镜文件");
  await input.setInputFiles({
    name: "bad.json",
    mimeType: "application/json",
    buffer: Buffer.from("{"),
  });
  await expect(page.getByRole("alert")).toContainText("无法读取 JSON");
  const storyboard = {
    ...emptyTimedDocument,
    mode: "table",
    boards: parseBoardTable(
      "集,场次,场景,开始,结束,画面\n1,1,宴会厅,0,5,林秀兰站在主桌边。"
    ),
  };
  await input.setInputFiles({
    name: "分镜.json",
    mimeType: "application/json",
    buffer: Buffer.from(JSON.stringify(storyboard)),
  });
  await expect(
    page.getByRole("region", { name: "分镜导入预览" })
  ).toContainText("林秀兰站在主桌边");
  await page.getByRole("button", { name: "采用导入卡片" }).click();
  await expect(page.getByRole("textbox", { name: "卡片提示词" })).toHaveCount(
    3
  );
  await page
    .getByLabel("上传参考图片", { exact: true })
    .first()
    .setInputFiles({
      name: "bad.png",
      mimeType: "image/png",
      buffer: Buffer.from("bad"),
    });
  await expect(page.getByRole("alert")).toContainText("图片解码失败");
  await expect(
    page.getByRole("textbox", { name: "卡片提示词" }).last()
  ).toHaveValue(/林秀兰站在主桌边/);
  expect(projectReads).toEqual([]);
});

test("失败候选定向重试、UNKNOWN查询与指定结果ZIP下载", async ({ page }) => {
  const doc = {
    name: "结果画板",
    defaults: { duration: 8, aspectRatio: "9:16" },
    cards: [
      {
        id: "card",
        title: "宴会厅",
        prompt: original,
        references: [reference],
        duration: 8,
        aspectRatio: "9:16",
        sourceSceneIds: [],
      },
    ],
  };
  let failedStatus = "FAILED";
  let unknownStatus = "UNKNOWN";
  const requests: Array<Record<string, unknown>> = [];
  const groups = () => [
    {
      id: "group",
      cardId: "card",
      cardVersion: 1,
      status: failedStatus === "PROCESSING" ? "PROCESSING" : "UNKNOWN",
      results: [
        {
          id: "failed",
          status: failedStatus,
          error: failedStatus === "FAILED" ? "通道明确失败" : undefined,
        },
        { id: "unknown", status: unknownStatus, error: "原供应商请求待核对" },
        {
          id: "complete",
          status: "COMPLETED",
          videoUrl: "/test.mp4",
          duration: 8,
        },
      ],
    },
  ];
  await page.route(`**${endpoint}`, (route) =>
    route.fulfill({
      json: {
        board: {
          id: "board",
          version: 1,
          document: doc,
          history: [],
          assets: [],
        },
      },
    })
  );
  await page.route("**/api/ai-models/configs", (route) =>
    route.fulfill({ json: { configs: [] } })
  );
  await page.route(`**${endpoint}/generate`, (route) => {
    if (route.request().method() === "POST") {
      const body = route.request().postDataJSON();
      requests.push(body);
      if (body.action === "retry") failedStatus = "PROCESSING";
      if (body.action === "resume") unknownStatus = "PROCESSING";
    }
    return route.fulfill({ json: { groups: groups() } });
  });
  const editReads: string[] = [];
  await page.route("**/api/projects/board-project/video-edit", (route) => {
    editReads.push(route.request().url());
    return route.fulfill({ json: { timeline: { version: 0, clips: [] } } });
  });
  await page.route(`**${endpoint}/download`, (route) => {
    requests.push(route.request().postDataJSON());
    return route.fulfill({ json: { url: "/test-bundle.zip" } });
  });
  await page.route("**/test-bundle.zip", (route) =>
    route.fulfill({
      body: Buffer.from("zip"),
      headers: {
        "content-type": "application/zip",
        "content-disposition": "attachment; filename=videos.zip",
      },
    })
  );
  page.on("dialog", (dialog) => dialog.accept());
  await page.goto("/video-board.html");
  await page
    .getByRole("button", { name: "重试这个失败候选", exact: true })
    .click();
  await expect
    .poll(() => requests.filter((body) => body.action === "retry").length)
    .toBe(1);
  expect(requests.find((body) => body.action === "retry")).toMatchObject({
    resultId: "failed",
    operationId: expect.any(String),
  });
  await page
    .getByRole("button", { name: "继续查询原供应商任务", exact: true })
    .click();
  await expect
    .poll(() => requests.filter((body) => body.action === "resume").length)
    .toBe(1);
  expect(requests.find((body) => body.action === "resume")).toEqual({
    action: "resume",
    resultId: "unknown",
  });
  await page
    .getByRole("button", { name: "选为批量下载版本", exact: true })
    .click();
  await page.getByRole("checkbox", { name: "选择全部卡片" }).check();
  const download = page.waitForEvent("download");
  await page
    .getByRole("button", { name: "下载所选卡片结果", exact: true })
    .click();
  await download;
  expect(editReads).toEqual([]);
  expect(requests.find((body) => Array.isArray(body.resultIds))).toEqual({
    resultIds: ["complete"],
  });
});

for (const width of [375, 1440]) {
  test(`${width}px 四栏角色参考上传、失败重试和提交预览`, async ({ page }) => {
    await page.setViewportSize({ width, height: 900 });
    const document = {
      name: "角色参考画板",
      defaults: { duration: 8, aspectRatio: "9:16" },
      cards: [
        {
          id: "card",
          title: "周敏转身",
          prompt: "周敏转身离开。",
          references: [],
          duration: 8,
          aspectRatio: "9:16",
          sourceSceneIds: [],
        },
      ],
    };
    await page.route(`**${endpoint}`, (route) =>
      route.fulfill({
        json: {
          board: { id: "board", version: 1, document, history: [], assets: [] },
        },
      })
    );
    await page.route(`**${endpoint}/generate`, (route) =>
      route.fulfill({ json: { groups: [] } })
    );
    await page.route("**/api/ai-models/configs", (route) =>
      route.fulfill({ json: { configs: [] } })
    );
    let attempts = 0;
    let release!: () => void;
    const waiting = new Promise<void>((resolve) => {
      release = resolve;
    });
    await page.route(`**${endpoint}/media`, async (route) => {
      expect(route.request().postData()).toContain("character-sheet");
      if (++attempts === 1) {
        await waiting;
        return route.fulfill({
          status: 422,
          json: { error: "图片解码失败，请更换文件" },
        });
      }
      return route.fulfill({
        json: {
          reference: {
            id: "sheet",
            alias: "@周敏-1",
            name: "周敏",
            type: "image",
            kind: "character",
            mediaId: "upload:sheet",
            contentHash: "sheet-hash",
            imageLayout: "character-sheet",
            purpose: "四栏视频角色参考图",
          },
        },
      });
    });
    await page.goto("/video-board.html");
    await page.getByRole("checkbox", { name: "自动保存" }).uncheck();
    const file = {
      name: "周敏.png",
      mimeType: "image/png",
      buffer: Buffer.from("test"),
    };
    const input = page.getByLabel("上传四栏视频角色参考图", { exact: true });
    await input.setInputFiles(file);
    await expect(
      page.getByText("正在上传四栏视频角色参考图…", { exact: true })
    ).toBeVisible();
    await expect(input).toBeDisabled();
    release();
    await expect(page.getByRole("alert")).toContainText("图片解码失败");
    await expect(input).toBeEnabled();
    await input.setInputFiles(file);
    await expect(page.getByText("参考素材 · 1")).toBeVisible();
    await expect(page.getByRole("textbox", { name: "卡片提示词" })).toHaveValue(
      "周敏转身离开。"
    );
    await page.getByText("核对提交图片和提示词", { exact: true }).click();
    await expect(page.getByText(/四栏均为同一人物/).first()).toBeVisible();
    await page.getByText("本卡设置、空间锚点与故事版", { exact: true }).click();
    await expect(page.getByLabel("起画图").getByRole("option")).toHaveCount(1);
  });
}
