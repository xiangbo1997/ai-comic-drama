import { readFile } from "node:fs/promises";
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
        if (url.searchParams.has("list"))
          return route.fulfill({
            json: {
              items: version
                ? [
                    {
                      href: "/storyboards?board=default",
                      title: document.filename,
                      version,
                    },
                  ]
                : [],
            },
          });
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
    await expect(
      page.getByRole("button", { name: "全部生成分镜" })
    ).toBeDisabled();
    await expect(
      page.getByRole("button", { name: "关联内部剧本" })
    ).toHaveCount(0);
    await page.getByLabel("上传剧本文件").setInputFiles({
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
    await page
      .getByRole("button", { name: "保存分镜更改", exact: true })
      .click();
    await expect(page.getByRole("alert")).toHaveText("服务器版本已更新");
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
    await expect(page.getByText("已保存版本 1")).toBeVisible();
    await page.getByText("已保存的分镜", { exact: true }).click();
    await expect(
      page.getByRole("link", { name: "老字号.txt · 版本 1" })
    ).toHaveAttribute("href", "/storyboards?board=default");
    expect(document.boards.map(({ episodeId }) => episodeId)).toEqual([
      "1",
      "3",
    ]);
    await page.reload({ waitUntil: "domcontentloaded" });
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
    await expect(
      page.getByRole("button", { name: "下载本集分镜 JSON" })
    ).toBeVisible();
    const regenerate = page.getByRole("button", {
      name: "重新生成全部分镜",
      exact: true,
    });
    await expect(regenerate).toBeEnabled();
    await regenerate.click();
    await expect(page.getByRole("region", { name: "分镜候选" })).toBeVisible();
    await expect(
      page.getByRole("button", { name: "下载本集分镜 JSON" })
    ).toBeEnabled();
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
    const downloading = page.waitForEvent("download");
    await page.getByRole("button", { name: "下载全剧分镜 JSON" }).click();
    const download = await downloading;
    const filePath = await download.path();
    const saved = JSON.parse(await readFile(filePath, "utf8")) as TimedDocument;
    expect(saved.source).toBe(document.source);
    expect(saved.boards.map(({ episodeId }) => episodeId)).toEqual(["1", "3"]);
    await page.goto(`${fixture}?scope=board%3Dround-trip`, {
      waitUntil: "domcontentloaded",
    });
    await page.getByLabel("上传分镜文件").setInputFiles({
      name: download.suggestedFilename(),
      mimeType: "application/json",
      buffer: Buffer.from(JSON.stringify(saved)),
    });
    await page.getByRole("button", { name: "解析并导入" }).click();
    await expect(page.getByText("已导入 2 集")).toBeVisible();
    await expect(page.getByRole("heading", { name: firstTitle })).toBeVisible();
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
    const cap = page.getByLabel("生成段规划上限");
    for (const tier of ["5", "6", "8", "10", "30", "15"]) {
      await cap.selectOption(tier);
      await expect(cap).toHaveValue(tier);
    }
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
      page.getByRole("button", { name: "下载本集分镜 JSON" })
    ).toBeEnabled();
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
    await expect.poll(() => started).toBe(1);
    expect(savedVersion).toBe(2);
    await page.reload();
    await expect(running).toBeDisabled();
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
