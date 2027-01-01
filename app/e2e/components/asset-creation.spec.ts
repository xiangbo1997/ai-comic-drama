import { expect, test } from "@playwright/test";

test.slow();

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
    .getByLabel("或上传分镜文件（ZIP、JSON、TXT 或 Markdown）")
    .setInputFiles({
      name: "分镜.txt",
      mimeType: "text/plain",
      buffer: Buffer.from(
        "第一集\n场景：客厅\n人物：秀兰、体检预约单、照护记录及副本\n道具：纸杯\n△秀兰打开手机，屏幕显示「体检预约成功；周五上午九点」。"
      ),
    });
  await page.getByRole("button", { name: "不用 AI，按名字找" }).click();
  const phone = page.getByRole("group", { name: "手机", exact: true });
  await expect(phone.getByLabel("画面可见文字（选填）")).toHaveValue(
    "体检预约成功；周五上午九点"
  );
  await expect(
    page.getByRole("group", { name: "纸杯", exact: true })
  ).toHaveCount(0);
  await page.getByRole("button", { name: "保存 5 项素材" }).click();
  await expect(
    page.getByRole("link", { name: "手机", exact: true })
  ).toHaveAttribute("href", "/assets?tab=all&assetId=phone-1");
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
    await page
      .getByLabel("或上传分镜文件（ZIP、JSON、TXT 或 Markdown）")
      .setInputFiles({
        name: "第1集.txt",
        mimeType: "text/plain",
        buffer: Buffer.from("△吴敏摊开接班表。"),
      });
    await page
      .getByRole("button", { name: "识别分镜素材", exact: true })
      .click();
    await expect(
      page.getByRole("button", { name: "正在识别分镜素材…" })
    ).toBeDisabled();
    await page.reload();
    await expect(
      page.getByRole("button", { name: "正在识别分镜素材…" })
    ).toBeDisabled();
    task = { ...initial, status: "COMPLETED", assets: [asset] };
    const decisions = page.getByText("为什么画这些 · 保留 1 项 · 略过 1 项");
    await expect(decisions).toHaveCount(1);
    await decisions.click();
    await expect(page.getByText("镜头摊开并持续使用。")).toBeVisible();
    await page.getByText("即梦素材提示词 · 1 条", { exact: true }).click();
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
    await page.getByRole("button", { name: "确认 1 项素材" }).click();
    await page
      .getByRole("button", { name: "识别镜头状态", exact: true })
      .click();
    await page.getByText("接班表 · 1/1-1/S15", { exact: true }).click();
    await page.getByLabel("出镜状态").fill("已签认");
    await page.getByRole("button", { name: "确认镜头状态" }).click();
    await expect(page.getByText(/状态已确认/)).toBeVisible();
    await page.reload();
    await page.getByText("即梦素材提示词 · 1 条", { exact: true }).click();
    await expect(
      page.getByRole("textbox", { name: "全部即梦素材提示词", exact: true })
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
    await page.getByRole("button", { name: "复制全部即梦素材提示词" }).click();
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
  test(`${width}px 素材库文件下载、错误重试与导入`, async ({ page }) => {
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
    await page.goto("/asset-creation.html?page=all");

    const downloaded = page.waitForEvent("download");
    await page.getByRole("button", { name: "下载素材库" }).click();
    expect((await downloaded).suggestedFilename()).toBe("素材库.assets.json");
    await page.getByLabel("选择素材文件", { exact: true }).setInputFiles({
      name: "asset.json",
      mimeType: "application/json",
      buffer: Buffer.from(JSON.stringify(assetFile)),
    });
    await page.getByRole("button", { name: "导入素材", exact: true }).click();
    await expect(
      page.getByRole("button", { name: "正在导入素材…" })
    ).toBeDisabled();
    release();
    await expect(
      page.getByRole("alert").getByText("服务繁忙，请重试。")
    ).toBeVisible();
    await expect(page.getByText("asset.json")).toBeVisible();
    await page.getByRole("button", { name: "导入素材", exact: true }).click();
    await expect(page.getByText("已导入 1 项素材。")).toBeVisible();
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
