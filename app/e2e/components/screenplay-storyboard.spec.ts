import { readFile } from "node:fs/promises";
import { directorV2Fixture } from "../../tests/fixtures/timed-director-v2";
import {
  applyStoryboardDirection,
  storyboardDirectorInput,
} from "@/services/timed-storyboard-director";
import { expect, test, type Page } from "@playwright/test";
import {
  buildTimedEpisode,
  emptyTimedDocument,
  storyboardSource,
  type TimedDocument,
} from "@/lib/timed-storyboard";

const firstTitle = "第1集 你的房间，已经租出去了，钥匙已经交到新租客手里";
const first = `${firstTitle}\n1-1 老店\n△她拿起钥匙。\n林秀兰：开门。`;
const third = "第3集 回家\n3-1 家中\n△她将行李箱放下。";
const fixture = "/screenplay-storyboard.html";
const openTool = async (page: Page, name: string) => {
  await page.getByRole("button", { name: "更多", exact: true }).click();
  await page
    .getByRole("navigation", { name: "更多功能" })
    .getByRole("button", { name })
    .click();
};

for (const viewport of [
  { width: 375, height: 812 },
  { width: 1440, height: 900 },
]) {
  test(`下载的剧本和分镜文件在独立工作区往返 ${viewport.width}`, async ({
    page,
  }) => {
    test.setTimeout(60_000);
    await page.setViewportSize(viewport);
    let version = 0;
    let document: TimedDocument = emptyTimedDocument;
    let saveAllowed = false;
    let finishSave: (() => void) | undefined;
    await page.route("**/api/**", async (route) => {
      const url = new URL(route.request().url());
      if (url.pathname === "/api/timed-storyboard") {
        if (route.request().method() === "POST") {
          if (!saveAllowed)
            return route.fulfill({
              status: 409,
              json: { error: "服务器版本已更新" },
            });
          await new Promise<void>((resolve) => {
            finishSave = resolve;
          });
          document = route.request().postDataJSON().document;
          return route.fulfill({ json: { version: ++version } });
        }
        if (url.searchParams.has("directorEpisode"))
          return route.fulfill({ json: { receipt: null } });
        const roundTrip = url.searchParams.get("board") === "round-trip";
        return route.fulfill({
          json: {
            title: "时间分镜",
            document: roundTrip ? emptyTimedDocument : document,
            version: roundTrip ? 0 : version,
          },
        });
      }
      return route.fulfill({ json: [] });
    });

    await page.goto(fixture, { waitUntil: "domcontentloaded" });
    await expect(page.getByText("把剧本或分镜放进来")).toBeVisible();
    await page.getByLabel("上传文件").setInputFiles({
      name: "无效剧本.json",
      mimeType: "application/json",
      buffer: Buffer.from("{}"),
    });
    await expect(page.getByRole("alert")).toContainText("无法读取剧本 JSON");
    const file = {
      name: "老字号.txt",
      mimeType: "text/plain",
      buffer: Buffer.from(
        `老字号\n导出已有2个正文单元 · 作品版本4\n稿件状态与源版本见附录。\n\n${firstTitle.replace("第1集 ", "第1集 · ")}\n${first}\n\n第3集 · 回家\n${third}\n\n——导出版本清单——\nepisode-1 | r1`
      ),
    };
    // 没存上时内容留在页面里，可以再存一次。
    await page.getByLabel("上传文件").setInputFiles(file);
    await expect(page.getByRole("alert")).toHaveText("服务器版本已更新");
    await expect(page.getByRole("heading", { name: firstTitle })).toBeVisible();
    saveAllowed = true;
    await page.getByRole("button", { name: "保存分镜更改" }).click();
    await expect(
      page.getByRole("button", { name: "正在保存…" })
    ).toBeDisabled();
    const finish = async () => {
      await expect.poll(() => !!finishSave).toBe(true);
      finishSave?.();
      finishSave = undefined;
    };
    await finish();
    await expect(
      page.getByText("已保存", { exact: true }).last()
    ).toBeVisible();

    const chapters = page.getByRole("complementary", { name: "集和场" });
    const openChapters = async () => {
      if (viewport.width < 1024)
        await page.getByRole("button", { name: /换一集或跳到某场/ }).click();
    };
    await openChapters();
    const firstChapter = chapters.getByRole("button", { name: firstTitle });
    await expect(firstChapter).toBeVisible();
    const chaptersBox = (await chapters.boundingBox())!;
    const firstChapterBox = (await firstChapter.boundingBox())!;
    expect(firstChapterBox.x).toBeGreaterThanOrEqual(chaptersBox.x);
    expect(firstChapterBox.x + firstChapterBox.width).toBeLessThanOrEqual(
      chaptersBox.x + chaptersBox.width
    );
    await chapters.getByRole("button", { name: "第3集 回家" }).click();
    await expect(
      page.getByRole("heading", { name: "第3集 回家" })
    ).toBeVisible();
    await openChapters();
    await firstChapter.click();

    await openTool(page, "一次做多集");
    await page.getByRole("button", { name: "按规则拆全部" }).click();
    await finish();
    await expect(page.getByText(/按规则拆好了 2 集/)).toBeVisible();
    expect(document.boards.map(({ episodeId }) => episodeId)).toEqual([
      "1",
      "3",
    ]);
    await expect(
      page.getByRole("link", { name: "去做参考图" })
    ).toHaveAttribute("href", /asset-creation\?storyboard=board%3Ddefault/);
    await page.reload({ waitUntil: "domcontentloaded" });
    const prompt = page
      .getByText("复制这段的视频提示词", { exact: true })
      .first();
    await prompt.click();
    await expect(page.getByRole("textbox", { name: "本段模板" })).toHaveValue(
      /【参考】[\s\S]+【叙事】[\s\S]+【约束】/
    );
    await page.getByLabel("声音方案").selectOption("native");
    await expect(page.getByRole("textbox", { name: "本段模板" })).toHaveValue(
      /开门。/
    );
    await page.getByLabel("声音方案").selectOption("post");
    await expect(
      page.getByRole("textbox", { name: "本段模板" })
    ).not.toHaveValue(/「开门。」/);
    await prompt.click();

    await openTool(page, "一次做多集");
    await page.getByRole("button", { name: "按规则重排全部" }).click();
    const candidate = page.getByRole("region", { name: "新分镜" });
    await expect(candidate).toBeVisible();
    await page.getByRole("button", { name: "不换", exact: true }).click();
    await expect(candidate).toHaveCount(0);

    document.boards[0].scenes[0].segments[0].shots[0].locked = true;
    await page.reload({ waitUntil: "domcontentloaded" });
    await expect(page.getByText("已锁定").first()).toBeVisible();
    await openTool(page, "一次做多集");
    await page.getByRole("button", { name: "按规则重排没锁定的" }).click();
    await expect(candidate).toContainText("第3集 回家");
    await page.getByRole("button", { name: "换成新分镜" }).click();
    await finish();
    await expect(page.getByText("分镜拆好了，已经保存。")).toBeVisible();
    expect(document.boards[0].scenes[0].segments[0].shots[0].locked).toBe(true);

    // 改一镜自动保存。
    await page
      .getByRole("button", { name: /^编辑镜头/ })
      .first()
      .click();
    await page.locator("textarea[name=visual]").fill("她攥紧钥匙。");
    await page.getByRole("button", { name: "保存修改" }).click();
    await finish();
    await expect(page.getByText("改好了，已保存")).toBeVisible();
    expect(document.boards[0].scenes[0].segments[0].shots[0].visual).toBe(
      "她攥紧钥匙。"
    );
    expect(
      await page.evaluate(() => window.document.documentElement.scrollWidth)
    ).toBeLessThanOrEqual(viewport.width);

    await page.locator("summary", { hasText: "下载" }).click();
    await page.getByLabel("下载哪些").selectOption("all");
    await page.getByLabel("下载什么").selectOption("backup");
    const downloading = page.waitForEvent("download");
    await page.getByRole("button", { name: "下载", exact: true }).click();
    const download = await downloading;
    const filePath = await download.path();
    const saved = JSON.parse(await readFile(filePath, "utf8")) as TimedDocument;
    expect(saved.source).toBe(document.source);
    expect(saved.boards.map(({ episodeId }) => episodeId)).toEqual(["1", "3"]);
    await page.goto(`${fixture}?scope=board%3Dround-trip`, {
      waitUntil: "domcontentloaded",
    });
    await page.getByLabel("上传文件").setInputFiles({
      name: "分镜备份.json",
      mimeType: "application/json",
      buffer: Buffer.from(JSON.stringify(saved)),
    });
    await finish();
    await expect(page.getByText("读好了，共 2 集。")).toBeVisible();
    await expect(page.getByRole("heading", { name: firstTitle })).toBeVisible();
  });

  test(`单集目标约束新分镜并显示超出秒数 ${viewport.width}`, async ({
    page,
  }) => {
    await page.setViewportSize(viewport);
    const actions = "△她拿起钥匙。\n";
    const source = `第1集 开门\n1-1 老店\n${actions.repeat(22)}林秀兰：等门开了再把钥匙交给我，我们一起进去。\n制作注（不口播）：核对老店钥匙。\n【AI真人视频生成分镜提示词】\n${actions.repeat(30)}\n第2集 整理\n2-1 老店\n${actions.repeat(30)}`;
    let version = 0;
    await page.route("**/api/**", (route) =>
      route.fulfill({
        json:
          route.request().method() === "POST"
            ? { version: ++version }
            : new URL(route.request().url()).pathname ===
                "/api/timed-storyboard"
              ? {
                  title: "时间分镜",
                  version: 0,
                  source,
                  document: { ...emptyTimedDocument, source },
                }
              : [],
      })
    );

    await page.goto(fixture, { waitUntil: "domcontentloaded" });
    await openTool(page, "分镜设置");
    const cap = page.getByLabel("每段视频最长几秒");
    for (const tier of ["5", "6", "8", "10", "30", "15"]) {
      await cap.selectOption(tier);
      await expect(cap).toHaveValue(tier);
    }
    await page.getByLabel("每集最短秒数").fill("60");
    await page.getByLabel("每集最长秒数").fill("80");
    await page.getByRole("button", { name: "保存分镜更改" }).click();
    await openTool(page, "一次做多集");
    await page.getByRole("button", { name: "按规则拆全部" }).click();
    await page.getByText(/处要看一眼|没发现问题/).click();
    await page.getByText("其他说明").click();
    await page.getByRole("button", { name: "第2集 整理" }).last().click();
    await expect(
      page.getByRole("heading", { name: "第2集 整理" })
    ).toBeVisible();
    await expect(
      page.getByText("分镜估时 93 秒，超出目标上限 13 秒")
    ).toBeVisible();
    await page.getByRole("button", { name: "去改原文" }).click();
    await expect(page.getByLabel("剧本或分镜原文")).toBeFocused();
    await expect(page.getByLabel("剧本或分镜原文")).toHaveValue(source);
    await page.getByRole("button", { name: "改每集时长" }).click();
    await expect(page.getByLabel("每集最长秒数")).toBeFocused();
    await page.getByLabel("每集最长秒数").fill("100");
    await page.getByRole("button", { name: "保存分镜更改" }).click();
    await openTool(page, "重做这一集");
    await page.getByRole("button", { name: "按规则重排，不用模型" }).click();
    await page.getByRole("button", { name: "换成新分镜" }).click();
    await expect(page.getByText(/约 1 分 39 秒/).first()).toBeVisible();
    await expect(
      page.getByText("超出目标上限 13 秒", { exact: false })
    ).toHaveCount(0);
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth)
    ).toBeLessThanOrEqual(viewport.width);
  });
}

for (const width of [375, 1440]) {
  test(`换了视频模型后提醒重新分段，镜头内容不动 ${width}`, async ({
    page,
  }) => {
    await page.setViewportSize({ width, height: 900 });
    const source = `第1集 开门\n1-1 老店\n${"△她拿起钥匙走到门口。\n".repeat(8)}`;
    const document: TimedDocument = { ...emptyTimedDocument, source };
    const board = buildTimedEpisode(
      storyboardSource(document).episodes[0],
      document.options
    );
    let saved: TimedDocument | undefined;
    await page.route("**/api/**", (route) => {
      if (route.request().method() === "POST") {
        saved = route.request().postDataJSON().document;
        return route.fulfill({ json: { version: 2 } });
      }
      return route.fulfill({
        json:
          new URL(route.request().url()).pathname === "/api/timed-storyboard"
            ? {
                title: "时间分镜",
                version: 1,
                document: { ...document, boards: [board] },
                videoLimit: { model: "gen3a_turbo", maxSec: 10 },
              }
            : [],
      });
    });
    await page.goto(fixture, { waitUntil: "domcontentloaded" });
    await openTool(page, "重做这一集");
    await expect(
      page.getByText(/一次最多拍 10 秒，会按 10 秒分段/)
    ).toBeVisible();
    await expect(
      page.getByLabel("每段视频最长几秒").locator("option").last()
    ).toHaveText("15 秒（模型拍不到）");
    if (process.env.SHOT)
      await page.screenshot({ path: `${process.env.SHOT}-${width}.png` });
    await page
      .getByRole("button", { name: "按每段最长 10 秒重新分段" })
      .click();
    await expect(
      page.getByText(/重新分成了 \d+ 段，镜头内容没有动/)
    ).toBeVisible();
    const shots = (b: typeof board) =>
      b.scenes.flatMap((s) => s.segments.flatMap((g) => g.shots));
    expect(saved!.options.clipSec).toBe(10);
    expect(shots(saved!.boards[0])).toEqual(shots(board));
    await expect(page.getByRole("button", { name: /重新分段$/ })).toHaveCount(
      0
    );
    expect(
      await page.evaluate(() => globalThis.document.documentElement.scrollWidth)
    ).toBeLessThanOrEqual(width);
  });

  test(`15 秒导演稿等待、刷新恢复、重试与文字图层 ${width}`, async ({
    page,
  }) => {
    await page.setViewportSize({ width, height: 900 });
    const { options, episode, board, document, candidate } =
      directorV2Fixture();
    const directed = applyStoryboardDirection(
      board,
      storyboardDirectorInput(board, episode, options),
      candidate,
      options
    );
    let savedDocument: TimedDocument = {
      ...document,
      options: { ...options, skill: "standard" },
    };
    let savedVersion = 1;
    let status = "";
    let started = 0;
    let finish: (() => void) | undefined;
    await page.route("**/api/**", async (route) => {
      const url = new URL(route.request().url());
      if (url.pathname === "/api/ai-models/configs")
        return route.fulfill({
          json: {
            configs: [
              {
                id: "director",
                provider: {
                  category: "LLM",
                  name: "测试模型服务",
                  models: [{ id: "test", name: "测试文字模型" }],
                },
                testStatus: "SUCCESS",
                selectedModel: "test",
                isDefault: true,
              },
            ],
          },
        });
      if (url.pathname !== "/api/timed-storyboard")
        return route.fulfill({ json: [] });
      if (route.request().method() === "POST") {
        const body = route.request().postDataJSON();
        expect(body.expectedVersion).toBe(savedVersion);
        if (body.action === "save") {
          expect(body.document.options.skill).toBe("seedance_15");
          savedDocument = body.document;
          return route.fulfill({ json: { version: ++savedVersion } });
        }
        expect(body.settings.skill).toBe("seedance_15");
        started++;
        status = "running";
        if (started === 1) {
          await new Promise<void>((resolve) => {
            finish = resolve;
          });
          return route
            .fulfill({ status: 409, json: { error: "声画超出预算，可重排" } })
            .catch(() => {});
        }
        status = "ready";
        return route.fulfill({ json: { id: "test", board: directed } });
      }
      if (url.searchParams.has("directorEpisode"))
        return route.fulfill({
          json: {
            receipt: status
              ? {
                  id: "test",
                  version: savedVersion,
                  model: "测试文字模型",
                  status,
                  ...(status === "ready" && { board: directed }),
                  ...(status === "invalid" && {
                    issue: "声画超出预算，可重排",
                  }),
                }
              : null,
          },
        });
      return route.fulfill({
        json: {
          version: savedVersion,
          title: "时间分镜",
          scope: "standalone:default",
          document: savedDocument,
          source: savedDocument.source,
        },
      });
    });
    await page.goto(fixture);
    await openTool(page, "分镜设置");
    await page
      .getByRole("combobox", { name: "拍法" })
      .selectOption("seedance_15");
    await openTool(page, "重做这一集");
    const regenerate = page.getByRole("button", {
      name: "让导演重做这一集",
      exact: true,
    });
    await expect(regenerate).toBeEnabled();
    await regenerate.click();
    const running = page.getByRole("button", { name: "正在拆分镜…" });
    await expect(running).toBeDisabled();
    await expect.poll(() => started).toBe(1);
    expect(savedVersion).toBe(2);
    await page.reload();
    await expect(running).toBeDisabled();
    status = "invalid";
    finish?.();
    await expect(
      page.getByText("声画超出预算，可重排", { exact: false })
    ).toBeVisible();
    await openTool(page, "重做这一集");
    await regenerate.click();
    await page.getByRole("button", { name: "看新分镜" }).click();
    await page.getByRole("button", { name: "换成新分镜" }).click();
    await expect(page.getByText("分镜拆好了，已经保存。")).toBeVisible();
    for (const row of await page.getByText("拍法和依据").all())
      await row.click();
    await expect(page.getByText(/协议 · 第/).first()).toBeVisible();
    await expect(
      page.getByText("余款三万", { exact: false }).last()
    ).toBeVisible();
    await expect(page.getByRole("link", { name: "去做参考图" })).toBeVisible();
  });
}

for (const width of [375, 1440]) {
  test(`分镜首页按作品和集数挑，上传自动认格式 ${width}`, async ({ page }) => {
    await page.setViewportSize({ width, height: 900 });
    const posts: Array<{ path: string; body: Record<string, unknown> }> = [];
    const episodes = [
      {
        order: 1,
        title: "开门",
        unitKey: "e1",
        revisionId: "r1",
        state: "done",
        board: {
          href: "/storyboards?board=script-r1&episodeId=1",
          shots: 12,
          durationMs: 80_000,
        },
      },
      {
        order: 2,
        title: "还钱",
        unitKey: "e2",
        revisionId: "r2b",
        state: "changed",
        board: {
          href: "/storyboards?board=script-r2&episodeId=2",
          shots: 9,
          durationMs: 50_000,
        },
      },
      {
        order: 3,
        title: "第 3 集",
        unitKey: "e3",
        revisionId: "r3",
        state: "ready",
      },
      { order: 4, title: "第 4 集", unitKey: "e4", state: "no_script" },
    ];
    await page.route("**/api/**", (route) => {
      const url = new URL(route.request().url());
      if (route.request().method() === "POST") {
        posts.push({
          path: url.pathname + url.search,
          body: route.request().postDataJSON(),
        });
        return route.fulfill({ json: { id: "w2", version: 1 } });
      }
      return route.fulfill({
        json: {
          works: [{ id: "w1", title: "老字号", episodes }],
          others: [
            {
              href: "/storyboards?board=default",
              title: "互动.json",
              version: 1,
              shots: 0,
              interactive: true,
            },
          ],
        },
      });
    });
    await page.goto(`${fixture}?home=1`);
    await expect(
      page.getByRole("link", { name: "接着看《老字号》第 1 集" })
    ).toHaveAttribute("href", "/storyboards?board=script-r1&episodeId=1");
    await expect(page.getByText("12 个镜头，约 1 分 20 秒")).toBeVisible();
    await expect(
      page.getByRole("link", { name: "看《老字号》第 2 集的旧分镜" })
    ).toBeVisible();
    await expect(
      page.getByRole("button", { name: "按新剧本做《老字号》第 2 集" })
    ).toBeVisible();
    await expect(
      page.getByRole("button", { name: "做分镜《老字号》第 3 集" })
    ).toBeVisible();
    await expect(
      page.getByRole("link", { name: "打开《互动.json》" })
    ).toHaveAttribute("href", "/storyboards?board=default");
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth)
    ).toBeLessThanOrEqual(width);

    const upload = (name: string, text: string) =>
      page
        .getByLabel("上传文件")
        .setInputFiles({ name, mimeType: "", buffer: Buffer.from(text) });
    await upload("乱码.pdf", "x");
    await expect(page.getByRole("alert")).toContainText("读不了这个文件");
    await upload("新剧本.txt", `${first}\n${third}`);
    await expect(
      page.getByText(/《新剧本》已经放进来了，共 2 集/)
    ).toBeVisible();
    expect(posts.at(-1)).toMatchObject({
      path: "/api/screenplays/import",
      body: {
        script: { title: "新剧本", units: [{ order: 1 }, { order: 3 }] },
      },
    });
    await upload(
      "分镜.csv",
      "集,场次,场景,开始,结束,画面\n1,1-1,店里,0,3,她开门。"
    );
    await expect
      .poll(() => posts.at(-1)?.path)
      .toMatch(/^\/api\/timed-storyboard\?board=/);
    expect(posts.at(-1)?.body).toMatchObject({
      action: "save",
      expectedVersion: 0,
      document: { mode: "table", filename: "分镜.csv" },
    });
  });
}
