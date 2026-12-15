import { directorV2Fixture } from "../../tests/fixtures/timed-director-v2";
import {
  applyStoryboardDirection,
  storyboardDirectorInput,
} from "@/services/timed-storyboard-director";
import { expect, test } from "@playwright/test";
import { emptyTimedDocument, type TimedDocument } from "@/lib/timed-storyboard";

const firstTitle = "第1集 你的房间，已经租出去了，钥匙已经交到新租客手里";
const first = `${firstTitle}\n1-1 老店\n△她拿起钥匙。\n林秀兰：开门。`;
const third = "第3集 回家\n3-1 家中\n△她将行李箱放下。";
const fixture = "/screenplay-storyboard.html";
for (const viewport of [
  { width: 375, height: 812 },
  { width: 1440, height: 900 },
]) {
  test(`剧本导入和全剧分镜交接 ${viewport.width}`, async ({ page }) => {
    test.setTimeout(60_000);
    await page.setViewportSize(viewport);
    let version = 0;
    let document: TimedDocument = emptyTimedDocument;
    let saveAllowed = false;
    let finishSave: (() => void) | undefined;
    await page.route("**/api/**", async (route) => {
      const url = new URL(route.request().url());
      if (url.pathname === "/api/screenplays")
        return route.fulfill({
          json: [
            {
              id: "writing1",
              title: "老字号",
              scriptUnits: [
                {
                  key: "episode-1",
                  order: 1,
                  title: "开门",
                  unitType: "episode",
                },
                {
                  key: "episode-3",
                  order: 3,
                  title: "回家",
                  unitType: "episode",
                },
              ],
            },
          ],
        });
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
        const writing = url.searchParams.get("writing");
        const key = url.searchParams.get("unitKey");
        const source = writing ? (key ? third : `${first}\n\n${third}`) : "";
        return route.fulfill({
          json: {
            title: writing ? "老字号" : "时间分镜",
            scope: writing
              ? `writing:${writing}${key ? `:${key}` : ""}`
              : "standalone:default",
            source,
            document: version ? document : { ...document, source },
            version,
          },
        });
      }
      return route.fulfill({ json: [] });
    });

    await page.goto(fixture, { waitUntil: "domcontentloaded" });
    await page.getByRole("button", { name: "关联内部剧本" }).click();
    await page
      .getByRole("combobox", { name: "内部剧本", exact: true })
      .selectOption("writing1");
    await expect(
      page.getByRole("link", { name: "打开全剧分镜" })
    ).toHaveAttribute("href", "/storyboards?writing=writing1");
    await page
      .getByRole("combobox", { name: "导入范围", exact: true })
      .selectOption("episode-3");
    await expect(
      page.getByRole("link", { name: "打开所选章节分镜" })
    ).toHaveAttribute(
      "href",
      "/storyboards?writing=writing1&unitKey=episode-3"
    );
    await page.goto(
      `${fixture}?scope=${encodeURIComponent("writing=writing1&unitKey=episode-3")}`,
      { waitUntil: "domcontentloaded" }
    );
    await page.getByRole("button", { name: "全部生成分镜" }).click();
    await expect(
      page.getByText("已生成 1 集时序草稿，可细化和审阅")
    ).toBeVisible();
    await expect(
      page.getByRole("heading", { name: "第3集 回家" })
    ).toBeVisible();

    await page.goto(fixture, { waitUntil: "domcontentloaded" });
    const file = {
      name: "老字号.txt",
      mimeType: "text/plain",
      buffer: Buffer.from(
        `老字号\n导出已有2个正文单元 · 作品版本4\n稿件状态与源版本见附录。\n\n${firstTitle.replace("第1集 ", "第1集 · ")}\n${first}\n\n第3集 · 回家\n${third}\n\n——导出版本清单——\nepisode-1 | r1`
      ),
    };
    await page.getByLabel("上传剧本文件").setInputFiles(file);
    await expect(page.getByText("文件已读取，请核对原文后导入")).toBeVisible();
    await page.getByRole("button", { name: "解析并导入" }).click();
    await expect(page.getByText("已导入 2 集")).toBeVisible();
    const chapters = page.getByRole("complementary", { name: "章节" });
    const openChapters = async () => {
      if (viewport.width < 1024)
        await page.getByRole("button", { name: /切换集/ }).click();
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
    await expect(page.getByRole("heading", { name: firstTitle })).toBeVisible();
    await page.getByRole("button", { name: "全部生成分镜" }).click();
    await expect(
      page.getByText("已生成 2 集时序草稿，可细化和审阅")
    ).toBeVisible();
    const pendingAssetLink = page.getByRole("button", { name: "创建本集资产" });
    await expect(pendingAssetLink).toBeDisabled();
    await expect(pendingAssetLink).toHaveAccessibleDescription(
      "请先保存分镜更改。"
    );
    await page
      .getByRole("button", { name: "保存分镜更改", exact: true })
      .click();
    await expect(page.getByRole("alert")).toHaveText("服务器版本已更新");
    await expect(pendingAssetLink).toBeDisabled();
    await expect(
      page.getByRole("button", { name: "下载全剧分镜 JSON" })
    ).toBeEnabled();

    saveAllowed = true;
    await page
      .getByRole("button", { name: "保存分镜更改", exact: true })
      .click();
    await expect(
      page.getByRole("button", { name: "正在保存版本…" })
    ).toBeDisabled();
    await expect.poll(() => !!finishSave).toBe(true);
    finishSave?.();
    await expect(
      page.getByRole("link", { name: "去创建剧集资产" })
    ).toHaveAttribute(
      "href",
      "/asset-creation?scope=standalone%3Adefault&version=1"
    );
    expect(document.boards.map(({ episodeId }) => episodeId)).toEqual([
      "1",
      "3",
    ]);
    await page.reload({ waitUntil: "domcontentloaded" });
    const assetLink = page.getByRole("link", { name: "创建本集资产" });
    await expect(assetLink).toBeVisible();
    await expect(assetLink).toHaveAttribute(
      "href",
      "/asset-creation?scope=standalone%3Adefault&version=1&episodeId=1"
    );
    await openChapters();
    await chapters.getByRole("button", { name: "第3集 回家" }).click();
    await expect(assetLink).toHaveAttribute(
      "href",
      "/asset-creation?scope=standalone%3Adefault&version=1&episodeId=3"
    );
    await openChapters();
    await firstChapter.click();
    const prompt = page.getByText("本段提示词模板", { exact: true }).first();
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
    const regenerate = page.getByRole("button", {
      name: "重新生成全部分镜",
      exact: true,
    });
    await expect(regenerate).toBeEnabled();
    await regenerate.click();
    await expect(page.getByRole("region", { name: "分镜候选" })).toBeVisible();
    await expect(assetLink).toBeVisible();
    await page.getByRole("button", { name: "关闭候选" }).click();
    await expect(page.getByRole("region", { name: "分镜候选" })).toHaveCount(0);

    document.boards[0].scenes[0].segments[0].shots[0].locked = true;
    await page.reload({ waitUntil: "domcontentloaded" });
    const regenerateUnlocked = page.getByRole("button", {
      name: "重新生成未锁定分镜",
    });
    await expect(regenerateUnlocked).toBeEnabled();
    await regenerateUnlocked.click();
    await expect(page.getByRole("region", { name: "分镜候选" })).toContainText(
      "候选分镜 · 1 集"
    );
    await page.getByRole("button", { name: "应用候选到草稿" }).click();
    const previousSave = finishSave;
    await page
      .getByRole("button", { name: "保存分镜更改", exact: true })
      .click();
    await expect.poll(() => finishSave).not.toBe(previousSave);
    finishSave?.();
    await expect(page.getByText("已保存版本 2")).toBeVisible();
    expect(document.boards[0].scenes[0].segments[0].shots[0].locked).toBe(true);
    expect(
      await page.evaluate(() => window.document.documentElement.scrollWidth)
    ).toBeLessThanOrEqual(viewport.width);
  });

  test(`单集目标约束新分镜并显示超出秒数 ${viewport.width}`, async ({
    page,
  }) => {
    await page.setViewportSize(viewport);
    const actions = "△她拿起钥匙。\n";
    const source = `第1集 开门\n1-1 老店\n${actions.repeat(22)}林秀兰：等门开了再把钥匙交给我，我们一起进去。\n制作注（不口播）：核对老店钥匙。\n【AI真人视频生成分镜提示词】\n${actions.repeat(30)}\n第2集 整理\n2-1 老店\n${actions.repeat(30)}`;
    await page.route("**/api/**", (route) =>
      route.fulfill({
        json:
          new URL(route.request().url()).pathname === "/api/timed-storyboard"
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
    await page.getByText("分镜设置", { exact: true }).click();
    await page.getByLabel("单集目标最短秒数").fill("60");
    await page.getByLabel("单集目标最长秒数").fill("80");
    await page.getByRole("button", { name: "全部生成分镜" }).click();
    await expect(
      page.getByText("本章 80s · 单集目标 60–80 秒", { exact: false })
    ).toBeVisible();
    await page.getByText("1 集时长待核对", { exact: true }).click();
    await page.getByRole("button", { name: "查看第2集 整理" }).click();
    await expect(
      page.getByRole("heading", { name: "第2集 整理" })
    ).toBeVisible();
    await expect(
      page.getByRole("status").filter({ hasText: "超出目标上限 13 秒" })
    ).toContainText("分镜估时 93 秒，超出目标上限 13 秒");
    await page.getByRole("button", { name: "编辑导入原文" }).click();
    await expect(page.getByLabel("待导入原文")).toBeFocused();
    await expect(page.getByLabel("待导入原文")).toHaveValue(source);
    await expect(page.getByRole("button", { name: "重排本章" })).toBeEnabled();
    await page.getByRole("button", { name: "调整时长目标" }).click();
    await expect(page.getByLabel("单集目标最长秒数")).toBeFocused();
    await page.getByLabel("单集目标最长秒数").fill("100");
    await page.getByRole("button", { name: "重排本章" }).click();
    await expect(
      page.getByText("本章 93s · 单集目标 60–80 秒", { exact: false })
    ).toBeVisible();
    await page.getByRole("button", { name: "应用候选到草稿" }).click();
    await expect(
      page.getByText("本章 99s · 单集目标 60–100 秒", { exact: false })
    ).toBeVisible();
    await expect(
      page.getByText("超出目标上限 13 秒", { exact: false })
    ).toHaveCount(0);
    await expect(page.getByText("1 集时长待核对", { exact: true })).toHaveCount(
      0
    );
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth)
    ).toBeLessThanOrEqual(viewport.width);
  });
}

for (const width of [375, 1440]) {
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
    await expect(
      page.getByRole("button", { name: "创建本集制作草稿" })
    ).toBeDisabled();
    await page.getByText("分镜设置", { exact: true }).click();
    await page
      .getByRole("combobox", { name: "分镜 Skill" })
      .selectOption("seedance_15");
    const regenerate = page.getByRole("button", {
      name: "重新生成本集分镜",
      exact: true,
    });
    await expect(regenerate).toBeEnabled();
    await regenerate.click();
    const running = page.getByRole("button", { name: "正在重新生成本集分镜…" });
    await expect(running).toBeDisabled();
    await expect(
      page.getByRole("button", { name: "创建本集资产" })
    ).toHaveAccessibleDescription("本集分镜生成中，请等待处理完成。");
    await expect.poll(() => started).toBe(1);
    expect(savedVersion).toBe(2);
    await page.reload();
    await expect(running).toBeDisabled();
    await expect(
      page.getByRole("button", { name: "创建本集资产" })
    ).toBeDisabled();
    status = "invalid";
    finish?.();
    await expect(
      page.getByText("声画超出预算，可重排", { exact: false })
    ).toBeVisible();
    await regenerate.click();
    await page.getByRole("button", { name: "查看导演候选" }).click();
    await page.getByRole("button", { name: "应用候选到草稿" }).click();
    await expect(page.getByText(/证据文字图层 · 协议/)).toBeVisible();
    await expect(
      page.getByText("余款三万", { exact: false }).last()
    ).toBeVisible();
    await expect(
      page.getByRole("button", { name: "保存分镜更改", exact: true })
    ).toBeVisible();
  });
}

for (const width of [375, 1440]) {
  test(`漫剧一键生成本集，保存候选并带入资产 ${width}`, async ({ page }) => {
    await page.setViewportSize({ width, height: 900 });
    let saved: TimedDocument = {
      ...emptyTimedDocument,
      source: first,
      options: { ...emptyTimedDocument.options, skill: "motion_comic" },
    };
    let version = 0;
    let directing = false;
    let candidateReady = false;
    let failAdoption = true;
    const calls: string[] = [];
    await page.route("**/api/**", async (route) => {
      const request = route.request();
      const url = new URL(request.url());
      if (url.pathname === "/api/ai-models/configs")
        return route.fulfill({
          json: {
            configs: [
              {
                id: "director",
                provider: {
                  category: "LLM",
                  name: "测试服务",
                  models: [{ id: "model", name: "文字模型" }],
                },
                selectedModel: "model",
                testStatus: "SUCCESS",
              },
            ],
          },
        });
      if (url.pathname !== "/api/timed-storyboard")
        return route.fulfill({ json: [] });
      if (request.method() === "POST") {
        const body = request.postDataJSON();
        calls.push(body.action);
        expect(body.expectedVersion).toBe(version);
        if (body.action === "save") {
          if (version === 1 && failAdoption) {
            failAdoption = false;
            return route.fulfill({
              status: 409,
              json: { error: "保存失败，请重试。" },
            });
          }
          saved = body.document;
          return route.fulfill({ json: { version: ++version } });
        }
        expect(body).toMatchObject({
          action: "direct",
          episodeId: "1",
          configId: "director",
          settings: { skill: "motion_comic" },
        });
        directing = true;
        await expect.poll(() => candidateReady, { timeout: 20_000 }).toBe(true);
        return route.fulfill({ json: { ok: true } }).catch(() => {});
      }
      if (url.searchParams.has("directorEpisode"))
        return route.fulfill({
          json: {
            receipt:
              directing && version === 1
                ? {
                    id: "comic-director",
                    version,
                    model: "文字模型",
                    status: candidateReady ? "ready" : "running",
                    ...(candidateReady && { board: saved.boards[0] }),
                  }
                : null,
          },
        });
      return route.fulfill({
        json: { title: "漫剧", source: first, version, document: saved },
      });
    });

    await page.goto(fixture);
    const generate = page.getByRole("button", {
      name: "生成本集分镜",
      exact: true,
    });
    await expect(generate).toBeEnabled();
    await generate.click();
    await expect.poll(() => directing).toBe(true);
    await expect(
      page.getByRole("button", { name: "正在生成本集分镜…" })
    ).toBeDisabled();
    await page.reload();
    await expect(
      page.getByRole("button", { name: "正在生成本集分镜…" })
    ).toBeDisabled();
    candidateReady = true;
    await page.getByRole("button", { name: "查看本集分镜候选" }).click();
    const adopt = page.getByRole("button", { name: "应用并保存分镜" });
    await adopt.click();
    await expect(page.getByRole("alert")).toContainText("保存失败，请重试。");
    await expect(adopt).toBeEnabled();
    await adopt.click();
    await expect(adopt).toHaveCount(0);
    await expect(
      page.getByRole("link", { name: "创建本集资产" })
    ).toHaveAttribute("href", /version=2&episodeId=1/);
    expect(calls).toEqual(["save", "direct", "save", "save"]);
  });
}
