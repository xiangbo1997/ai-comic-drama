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
    await page.getByText("本集更多", { exact: true }).click();
    await expect(
      page.getByRole("link", { name: "去创建本章资产" })
    ).toHaveAttribute(
      "href",
      "/asset-creation?scope=standalone%3Adefault&version=1&episodeId=1"
    );
    const regenerate = page.getByRole("button", {
      name: "重新生成全部分镜",
      exact: true,
    });
    await expect(regenerate).toBeEnabled();
    await regenerate.click();
    await expect(page.getByRole("region", { name: "分镜候选" })).toBeVisible();
    await expect(
      page.getByRole("link", { name: "去创建本章资产" })
    ).toBeVisible();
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
