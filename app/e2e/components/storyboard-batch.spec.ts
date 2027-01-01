import { expect, test } from "@playwright/test";
import {
  buildTimedEpisode,
  emptyTimedDocument,
  storyboardSource,
  type TimedDocument,
} from "@/lib/timed-storyboard";

const source = [1, 2, 3]
  .map((n) => `第${n}集 回信${n}\n${n}-1 老店\n△她拿起信封${n}。\n秀兰：来。`)
  .join("\n");
const build = (document: TimedDocument) => ({
  ...document,
  boards: storyboardSource(document).episodes.map((episode) =>
    buildTimedEpisode(episode, document.options)
  ),
});

for (const width of [375, 1366])
  test(`整批导演、版本对比 ${width}`, async ({ page }) => {
    await page.setViewportSize({ width, height: 850 });
    let version = 2;
    let document = build({ ...emptyTimedDocument, source });
    document.boards[1].scenes[0].segments[0].shots[0].locked = true;
    const older = structuredClone(document);
    older.boards[0].scenes[0].segments[0].shots[0].visual = "旧画面";
    let batch: { state: string; items: object[] } | null = null;
    const posts: Array<Record<string, unknown>> = [];
    let refuse = true;
    const direct = structuredClone(document.boards[0]);
    direct.scenes[0].segments[0].shots[0].visual = "导演改过的画面";
    const items = (first: string, third: string) => [
      { episodeId: "1", title: "第1集 回信1", status: first },
      {
        episodeId: "3",
        title: "第3集 回信3",
        status: third,
        ...(third === "failed" && { error: "余额不足" }),
      },
    ];
    await page.route("**/api/**", async (route) => {
      const url = new URL(route.request().url());
      if (url.pathname === "/api/ai-models/configs")
        return route.fulfill({
          json: {
            configs: [
              {
                id: "llm",
                providerId: "openai",
                provider: {
                  id: "openai",
                  name: "测试模型",
                  slug: "openai",
                  category: "LLM",
                  models: [{ id: "writer", name: "文字模型" }],
                },
                selectedModel: "writer",
                isDefault: true,
                testStatus: "SUCCESS",
              },
            ],
          },
        });
      if (url.pathname !== "/api/timed-storyboard")
        return route.fulfill({ json: [] });
      if (route.request().method() === "POST") {
        const body = route.request().postDataJSON();
        posts.push(body);
        if (body.action === "save") {
          document = body.document;
          return route.fulfill({ json: { version: ++version } });
        }
        if (body.action === "direct-batch" && refuse) {
          refuse = false;
          return route.fulfill({
            status: 409,
            json: { error: "该工作区已有整批导演正在执行。" },
          });
        }
        batch =
          body.action === "direct-batch"
            ? { state: "running", items: items("running", "pending") }
            : body.command === "stop"
              ? { state: "stopped", items: items("ready", "failed") }
              : { state: "running", items: items("ready", "running") };
        return route.fulfill({
          status: body.action === "direct-batch" ? 202 : 200,
          json: { batch: { id: "b1", model: "writer", ...batch } },
        });
      }
      if (url.searchParams.has("versions"))
        return route.fulfill({
          json: {
            versions: [2, 1].map((n) => ({
              version: n,
              createdAt: "2026-12-31T08:00:00Z",
              episodes: 3,
              durationMs: 30_000,
            })),
          },
        });
      if (url.searchParams.has("directorBatch"))
        return route.fulfill({
          json: {
            batch: batch && {
              id: "b1",
              model: "writer",
              ...batch,
              items: batch.items.map((item) =>
                url.searchParams.has("boards") &&
                (item as { status: string }).status === "ready"
                  ? { ...item, board: direct, adopted: false, stale: false }
                  : item
              ),
            },
          },
        });
      if (url.searchParams.has("directorEpisode"))
        return route.fulfill({ json: { receipt: null } });
      return route.fulfill({
        json: {
          title: "时间分镜",
          version: url.searchParams.get("version") ? 1 : version,
          document: url.searchParams.get("version") === "1" ? older : document,
        },
      });
    });
    await page.goto("/screenplay-storyboard.html?scope=board%3Dbatch");

    const openTool = async (name: RegExp) => {
      await page.getByRole("button", { name: "更多", exact: true }).click();
      await page
        .getByRole("navigation", { name: "更多功能" })
        .getByRole("button", { name })
        .click();
    };
    await openTool(/^历史版本/);
    const compare = page.getByRole("region", { name: "版本对比" });
    await expect(compare.getByText("旧画面")).toBeVisible();
    await expect(compare.getByLabel("对比前")).toHaveValue("1");
    await compare.getByLabel("对比前").selectOption("2");
    await expect(compare.getByText("分镜内容相同")).toBeVisible();
    await compare.getByLabel("对比前").selectOption("1");
    await page.screenshot({
      path: `test-results/storyboard-compare-${width}.png`,
      fullPage: true,
    });
    await openTool(/^一次做多集/);
    const locked = page.getByRole("checkbox", { name: /第2集/ });
    await expect(locked).toBeDisabled();
    const submit = page.getByRole("button", { name: "让导演做这 2 集" });
    await submit.click();
    await expect(page.getByRole("alert")).toHaveText(
      "该工作区已有整批导演正在执行。"
    );
    await submit.click();
    const progress = page.getByRole("region", { name: "整批导演进度" });
    await expect(progress.getByText("正在生成")).toBeVisible();
    expect(posts.at(-1)).toMatchObject({
      action: "direct-batch",
      expectedVersion: 2,
      episodeIds: ["1", "3"],
      configId: "llm",
    });

    // 刷新后仍能看到进度。
    await page.reload();
    await openTool(/^一次做多集/);
    await progress.getByRole("button", { name: "停止后续生成" }).click();
    await expect(progress.getByText(/余额不足/)).toBeVisible();
    const review = progress.getByRole("button", {
      name: "看新分镜（1 集）",
    });
    await expect(review).toBeEnabled();
    await page.screenshot({
      path: `test-results/storyboard-batch-${width}.png`,
      fullPage: true,
    });
    expect(
      await page.evaluate(
        () => window.document.documentElement.scrollWidth <= innerWidth
      )
    ).toBe(true);
    await review.click();
    const candidate = page.getByRole("region", { name: "新分镜" });
    await expect(candidate).toBeFocused();
    await expect(candidate).toContainText("第1场第1镜");
    await page.getByRole("button", { name: "不换", exact: true }).click();
    await openTool(/^一次做多集/);
    await progress.getByRole("button", { name: "继续未完成的集" }).click();
    await expect(progress.getByText("正在生成")).toBeVisible();
    expect(posts.at(-1)).toMatchObject({ command: "resume", batchId: "b1" });
  });

test("互动剧显示路径时长和断链", async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 850 });
  const document = build({
    ...emptyTimedDocument,
    mode: "interactive",
    source: JSON.stringify({
      start: "开场",
      nodes: [
        ["开场", ["留下", "离开"]],
        ["留下", []],
        ["离开", ["开场", "丢失"]],
        ["孤岛", []],
      ].map(([id, targets]) => ({
        id,
        script: "1-1 老店\n△她转身。",
        choices: (targets as string[]).map((target) => ({
          text: `去${target}`,
          target,
        })),
      })),
    }),
  });
  await page.route("**/api/**", (route) => {
    const url = new URL(route.request().url());
    if (url.pathname !== "/api/timed-storyboard")
      return route.fulfill({ json: [] });
    if (url.searchParams.has("directorBatch"))
      return route.fulfill({ json: { batch: null } });
    if (url.searchParams.has("directorEpisode"))
      return route.fulfill({ json: { receipt: null } });
    return route.fulfill({ json: { title: "互动剧", version: 1, document } });
  });
  await page.goto("/screenplay-storyboard.html?scope=board%3Dinteractive");
  await page.getByText(/^观看时长/).click();
  await expect(page.getByText(/最短路径.*开场 → 留下/)).toBeVisible();
  await expect(page.getByText(/循环，.*离开→开场/)).toBeVisible();
  await expect(page.getByText(/指向不存在的节点：离开→丢失/)).toBeVisible();
  await page.getByRole("button", { name: "孤岛", exact: true }).first().click();
  await page.screenshot({
    path: "test-results/storyboard-paths-375.png",
    fullPage: true,
  });
});
