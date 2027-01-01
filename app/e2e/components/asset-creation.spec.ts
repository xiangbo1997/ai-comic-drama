import { expect, test } from "@playwright/test";

test.slow();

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
      mimeType: "image/gif",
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
          !searchParams.has("projectId") &&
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
    await page.goto("/asset-creation.html");
    const list = page.getByRole("complementary", { name: "资产列表" });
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
    await expect(
      page.getByRole("button", { name: "下载当前资产" })
    ).toBeDisabled();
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
    await detail
      .getByRole("button", { name: "准备四栏视频角色参考图" })
      .click();
    await expect(
      detail.getByRole("button", { name: "保存四栏设定并准备候选" })
    ).toBeDisabled();
    await expect(
      detail.getByText("先选定主参考并审核其主图用途，再准备这个版本。")
    ).toBeVisible();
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
    const { candidates, projectId } = route.request().postDataJSON();
    expect(projectId).toBeUndefined();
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
  await page.goto("/asset-creation.html");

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
  await page.getByRole("button", { name: "保存 5 项资产" }).click();
  await expect(
    page.getByRole("link", { name: "手机", exact: true })
  ).toHaveAttribute("href", "/asset-creation?assetId=phone-1&kind=prop");
});

for (const width of [390, 1366]) {
  test(`${width}px 模型和 Skill 提交两步识别，刷新恢复和确认状态`, async ({
    page,
  }) => {
    await page.setViewportSize({ width, height: 900 });
    const initial = {
      id: "analysis",
      source: "第1集",
      stage: "recognize",
      decisions: [
        {
          kind: "prop",
          name: "接班表",
          selected: true,
          reason: "镜头摊开并持续使用。",
          shots: ["1/1-1/S15"],
        },
        {
          kind: "prop",
          name: "纸杯",
          selected: false,
          reason: "仅作背景摆设。",
          shots: ["1/1-1/S15"],
        },
      ],
    };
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
          configId: "llm1",
          modelId: "text",
          builtin: true,
          personal: [],
          source: {
            kind: "text",
            label: "第1集.txt",
            text: "△吴敏摊开接班表。",
          },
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
    await page.goto("/asset-creation.html");
    await expect(
      page.getByText("资产提取 Agent", { exact: true })
    ).toBeVisible();

    await page
      .getByLabel("分镜文件（ZIP、JSON、TXT 或 Markdown）")
      .setInputFiles({
        name: "第1集.txt",
        mimeType: "text/plain",
        buffer: Buffer.from("△吴敏摊开接班表。"),
      });
    await page
      .getByRole("button", { name: "识别分镜资产", exact: true })
      .click();
    await expect(
      page.getByRole("button", { name: "正在识别分镜资产…" })
    ).toBeDisabled();
    await page.reload();
    await expect(
      page.getByRole("button", { name: "正在识别分镜资产…" })
    ).toBeDisabled();
    task = { ...initial, status: "COMPLETED", assets: [asset] };
    const decisions = page.getByText("为什么画这些 · 保留 1 项 · 略过 1 项");
    await expect(decisions).toHaveCount(1);
    await decisions.click();
    await expect(page.getByText("镜头摊开并持续使用。")).toBeVisible();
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

for (const width of [375, 1440]) {
  test(`${width}px 资产库文件下载、错误重试与导入`, async ({ page }) => {
    await page.setViewportSize({ width, height: 900 });
    const assetFile = {
      format: "ai-comic-asset-library",
      version: 1,
      assets: [
        {
          name: "钥匙",
          kind: "prop",
          definition: { description: "黄铜钥匙" },
          variants: [{ name: "主参考", role: "base", axes: {} }],
        },
      ],
    };
    const crossModuleRequests: string[] = [];
    const attempts: string[] = [];
    let release!: () => void;
    const pending = new Promise<void>((resolve) => {
      release = resolve;
    });
    await page.route("**/api/**", async (route) => {
      const { pathname, searchParams } = new URL(route.request().url());
      if (pathname === "/api/assets/file") {
        if (route.request().method() === "GET")
          return route.fulfill({ json: assetFile });
        expect(route.request().postDataJSON()).toEqual(assetFile);
        attempts.push(searchParams.get("operationId") ?? "");
        if (attempts.length === 1) {
          await pending;
          return route.fulfill({
            status: 503,
            json: { error: "服务繁忙，请重试。" },
          });
        }
        return route.fulfill({ json: { data: { items: [{ id: "key" }] } } });
      }
      if (
        pathname === "/api/projects" ||
        pathname.startsWith("/api/timed-storyboard") ||
        pathname.startsWith("/api/screenplays")
      )
        crossModuleRequests.push(pathname);
      expect(searchParams.has("projectId")).toBe(false);
      if (pathname === "/api/assets")
        return route.fulfill({
          json: { data: { items: [], page: 1, pageSize: 18, total: 0 } },
        });
      if (pathname === "/api/ai-models/configs")
        return route.fulfill({ json: { configs: [] } });
      return route.fulfill({ json: { data: null } });
    });
    await page.goto("/asset-creation.html");
    await expect(
      page.getByLabel("分镜文件（ZIP、JSON、TXT 或 Markdown）")
    ).toBeVisible();
    await expect(
      page.getByRole("button", { name: "按规则识别资产" })
    ).toBeDisabled();

    const downloaded = page.waitForEvent("download");
    await page.getByRole("button", { name: "下载资产库" }).click();
    expect((await downloaded).suggestedFilename()).toBe("资产库.assets.json");
    await page.getByLabel("选择资产文件", { exact: true }).setInputFiles({
      name: "asset.json",
      mimeType: "application/json",
      buffer: Buffer.from(JSON.stringify(assetFile)),
    });
    await page.getByRole("button", { name: "导入资产", exact: true }).click();
    await expect(
      page.getByRole("button", { name: "正在导入资产…" })
    ).toBeDisabled();
    release();
    await expect(
      page.getByRole("alert").getByText("服务繁忙，请重试。")
    ).toBeVisible();
    await expect(page.getByText("asset.json")).toBeVisible();
    await page.getByRole("button", { name: "导入资产", exact: true }).click();
    await expect(page.getByText("已导入 1 项资产。")).toBeVisible();
    expect(attempts[0]).toBeTruthy();
    expect(attempts[0]).toBe(attempts[1]);
    // 页面只读取已保存分镜的列表，供作者直接选用
    expect(
      crossModuleRequests.filter((path) => path !== "/api/timed-storyboard")
    ).toEqual([]);
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth)
    ).toBeLessThanOrEqual(width);
  });
}
