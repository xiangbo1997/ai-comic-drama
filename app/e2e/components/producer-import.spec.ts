import { expect, test } from "@playwright/test";

test("导入脚本保留原文并解析角色，进入审阅前不生成媒体", async ({ page }) => {
  const sourceText =
    "第一场 客厅 夜\n林秀兰端着蛋糕，Alex站在门旁。\n林秀兰：生日快乐。\nAlex走出房间。";
  const artifact = {
    filmTitle: "生日",
    genre: "家庭",
    worldview: sourceText,
    protagonist: "林秀兰",
    style: "anime",
    aspectRatio: "9:16",
    durationSec: 10,
    logline: "母亲与Alex相遇",
    scenes: [
      {
        index: 1,
        title: "客厅",
        description: "林秀兰端着蛋糕，Alex站在客厅门旁。",
        dialogue: "林秀兰：生日快乐。",
        narration: null,
        emotion: "neutral",
        durationSec: 10,
        characters: ["林秀兰", "Alex"],
      },
    ],
    importAnalysis: {
      summary: "母亲与Alex相遇",
      sourceHash: "a".repeat(64),
      sourceLength: sourceText.length,
      characters: [
        {
          name: "林秀兰",
          aliases: [],
          gender: "",
          age: "",
          description: "端着蛋糕的人",
          sourceQuote: "林秀兰端着蛋糕",
        },
        {
          name: "Alex",
          aliases: [],
          gender: "",
          age: "",
          description: "站在门旁的人",
          sourceQuote: "Alex站在门旁",
        },
      ],
      warnings: ["年龄与性别待核对"],
      fidelityStatus: "SOURCE_BOUND",
    },
  };
  let run = {
    id: "run1",
    projectId: null as string | null,
    settings: {} as Record<string, unknown>,
    version: 1,
    status: "paused",
    completedSteps: [] as string[],
    createdCharNames: [] as string[],
    leaseExpiresAt: null,
    error: null,
    artifact: undefined as typeof artifact | undefined,
  };
  const linked: Array<{ id: string; name: string }> = [];
  let imported = "",
    media = 0,
    generated = 0;
  await page.route("**/api/**", async (route) => {
    const request = route.request(),
      path = new URL(request.url()).pathname,
      body = request.postDataJSON();
    const reply = (value: unknown) => route.fulfill({ json: value });
    if (path === "/api/market-guidance") return reply({ report: null });
    if (path === "/api/producer-runs") {
      if (request.method() === "GET") return reply([]);
      run = { ...run, settings: body.settings };
      return reply(run);
    }
    if (path === "/api/producer-runs/run1") {
      if (request.method() === "GET") return reply(run);
      if (body.action === "project") {
        run.projectId = "p1";
        run.completedSteps.push("project");
      }
      if (body.action === "worldview") {
        Object.assign(run, { worldviewDraft: body.draft });
        run.completedSteps.push("worldview");
      }
      if (body.action === "script") {
        run.artifact = artifact;
        run.completedSteps.push("script");
      }
      if (body.action === "roster") Object.assign(run, { roster: body.roster });
      if (body.action === "character") run.createdCharNames.push(body.name);
      if (body.action === "characters") run.completedSteps.push("characters");
      if (body.action === "finalize") {
        run.status = "completed";
        run.completedSteps.push("scenes");
      }
      return reply(run);
    }
    if (path === "/api/projects/p1/script-import") {
      imported = body.sourceText;
      return reply({ taskId: "task1" });
    }
    if (path === "/api/script/parse/task1")
      return reply({
        status: "COMPLETED",
        result: { scriptId: "script1", ...artifact },
      });
    if (path === "/api/projects/p1/characters") {
      if (request.method() === "GET") return reply(linked);
      return reply({});
    }
    if (path === "/api/characters") {
      if (request.method() === "GET") return reply([]);
      const value = { id: `character-${linked.length}`, name: body.name };
      linked.push(value);
      return reply(value);
    }
    if (path === "/api/projects/p1/scenes") return reply([{ id: "scene1" }]);
    if (/generate\/(image|video|tts)/.test(path)) media++;
    if (/assist|drama-script/.test(path)) generated++;
    return route.fulfill({
      status: 500,
      json: { error: `Unexpected ${path}` },
    });
  });
  await page.goto("/producer-import.html");
  await page.getByRole("button", { name: "导入已有脚本" }).click();
  await page.locator("#producer-source").fill(sourceText);
  await page.getByRole("button", { name: "AI分析并导入" }).click();
  await expect(
    page.getByRole("button", { name: "进入审阅", exact: true })
  ).toBeVisible({ timeout: 20000 });
  expect(imported).toBe(sourceText);
  expect(run.settings.sourceText).toBe(sourceText);
  expect(linked.map((item) => item.name)).toEqual(["林秀兰", "Alex"]);
  await expect(
    page.getByText("年龄与性别待核对", { exact: true })
  ).toBeVisible();
  expect(media).toBe(0);
  expect(generated).toBe(0);
});

test("文件导入拒绝二进制且市场参考不修改风格", async ({ page }) => {
  await page.route("**/api/producer-runs", (route) =>
    route.fulfill({ json: [] })
  );
  await page.route("**/api/market-guidance", (route) =>
    route.fulfill({ json: { report: null } })
  );
  await page.goto("/producer-import.html");
  await page.getByRole("button", { name: "导入已有脚本" }).click();
  await page.getByLabel("导入脚本文件").setInputFiles({
    name: "bad.txt",
    mimeType: "text/plain",
    buffer: Buffer.from([0xff, 0xfe, 0]),
  });
  await expect(
    page.getByText("文本不是有效UTF-8编码，请另存为UTF-8后导入")
  ).toBeVisible();
  await page.getByLabel("导入脚本文件").setInputFiles({
    name: "good.txt",
    mimeType: "text/plain",
    buffer: Buffer.from("Alex：你好。"),
  });
  await expect(page.locator("#producer-source")).toHaveValue("Alex：你好。");
  await expect(
    page.getByText("（历史研究参考，可不选；非实时热榜）")
  ).toBeVisible();
});

test("AI审核未通过时显示待审阅和重新完善，保留候选且不生成角色分镜", async ({
  page,
}) => {
  const artifact = {
    filmTitle: "待审核的原稿",
    worldview: "Alex站在门旁。",
    protagonist: "",
    style: "anime",
    aspectRatio: "9:16",
    durationSec: 90,
    genre: "",
    logline: "待审阅",
    scenes: [],
    importAnalysis: {
      summary: "原稿已保留",
      sourceHash: "a".repeat(64),
      sourceLength: 10,
      characters: [],
      warnings: [],
      fidelityStatus: "UNVERIFIED",
      review: {
        status: "needs_review",
        summary: "画面信息仍待核对",
        issues: ["第23镜缺少可见动作"],
        rounds: 3,
        repaired: false,
        rejectedDraft: '{"draft":"待审核候选"}',
      },
    },
  };
  let run = {
    id: "pending-run",
    projectId: "p1",
    settings: {
      idea: "原稿",
      style: "anime",
      aspectRatio: "9:16",
      durationSec: 90,
      genre: "",
      mode: "script",
      sourceText: artifact.worldview,
    },
    version: 1,
    status: "paused",
    completedSteps: ["worldview", "project", "script"],
    createdCharNames: [],
    leaseExpiresAt: null,
    error: null,
    worldviewDraft: {
      filmTitle: "待审核的原稿",
      worldview: artifact.worldview,
      protagonist: "",
      genre: "",
    },
    artifact,
  };
  let downstream = 0;
  await page.route("**/api/**", async (route) => {
    const request = route.request(),
      path = new URL(request.url()).pathname;
    const reply = (json: unknown) => route.fulfill({ json });
    if (path === "/api/market-guidance") return reply({ report: null });
    if (path === "/api/producer-runs") return reply([run]);
    if (path === "/api/producer-runs/pending-run") {
      const action = request.postDataJSON();
      if (action.action === "release")
        run = { ...run, status: "paused", error: null };
      return reply(run);
    }
    if (path === "/api/projects/p1/script-import")
      return reply({ taskId: "review-task" });
    if (path === "/api/script/parse/review-task")
      return reply({
        status: "COMPLETED",
        result: { scriptId: "pending-script", ...artifact },
      });
    downstream++;
    return route.fulfill({ status: 500, json: { error: "不应进行下游制作" } });
  });
  await page.goto("/producer-import.html");
  await page.getByRole("button", { name: "继续制作", exact: true }).click();
  await expect(
    page.getByText("AI已审核并尝试修订，仍有待审阅项")
  ).toBeVisible();
  await expect(page.getByText("第23镜缺少可见动作")).toBeVisible();
  await expect(
    page.getByRole("button", { name: "重新审核完善" })
  ).toBeVisible();
  await expect(page.getByText(/失败：/)).toHaveCount(0);
  await page.getByText("查看保留的候选稿").click();
  await expect(page.getByText('{"draft":"待审核候选"}')).toBeVisible();
  expect(downstream).toBe(0);
});
