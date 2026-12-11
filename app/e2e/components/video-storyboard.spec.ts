import { expect, test } from "@playwright/test";
import { BlobWriter, TextReader, ZipWriter } from "@zip.js/zip.js";
import {
  emptyTimedDocument,
  parseBoardTable,
} from "../../src/lib/timed-storyboard";
import type { ProjectStoryboardContext } from "../../src/lib/video-storyboard";

test.describe.configure({ timeout: 120_000 });
const eventually = expect.configure({ timeout: 30_000 });

for (const width of [375, 1366]) {
  test(`${width}px 关联、上传分镜并匹配和补充资产`, async ({ page }) => {
    await page.setViewportSize({ width, height: 900 });
    const source = {
      scope: "standalone:test",
      title: "老店",
      version: 1,
      episodes: [{ id: "1", title: "第 1 集", shotCount: 1 }],
    };
    const pack = {
      id: "set-1",
      name: "老店套装",
      members: [
        {
          assetId: "role",
          name: "秀兰",
          kind: "character",
          voiceName: "沉稳女声",
        },
        { assetId: "prop", name: "铜钥匙", kind: "prop" },
      ],
    } as const;
    let state: ProjectStoryboardContext = { assetSet: null, shots: [] };
    let imported = false;
    let rejected = false;
    let finish = () => {};
    const wait = new Promise<void>((resolve) => {
      finish = resolve;
    });
    await page.route("**/api/**", async (route) => {
      const request = route.request();
      const url = new URL(request.url());
      if (url.pathname === "/api/timed-storyboard/sources")
        return route.fulfill({
          json: url.search ? source : { items: [source] },
        });
      if (url.pathname === "/api/assets/sets")
        return route.fulfill({
          json: { data: [{ ...pack, projectTitle: "老店" }] },
        });
      if (request.method() === "GET") return route.fulfill({ json: state });
      const input = request.postDataJSON();
      if (input.action === "import") {
        if (input.preview)
          return route.fulfill({
            json: {
              ...state,
              importPreview: {
                token: "a".repeat(64),
                added: 1,
                changed: 0,
                removed: 0,
                retained: 0,
                protectedCount: 0,
                reordered: false,
                sourceAspects: ["16:9"],
                aspect: "9:16",
              },
            },
          });
        expect(input.token).toBe("a".repeat(64));
        if (input.source.kind === "internal" && !imported) {
          expect(input.episodeIds).toEqual(["1"]);
          await wait;
        }
        if (input.source.kind === "file")
          expect(input.source.document.filename).toBe("整剧");
        const count = imported ? 0 : 1;
        imported = true;
        state = {
          ...state,
          shots: [
            {
              sceneId: "scene",
              key: "scene",
              shotId: "1/S1",
              episodeTitle: "第 1 集",
              location: "后厨",
              startMs: 0,
              characters: ["秀兰"],
              props: [],
              action: "回家",
              speaker: "秀兰",
              selectedIds: [],
              unavailableIds: [],
            },
          ],
        };
        return route.fulfill({ json: { ...state, imported: count } });
      }
      if (input.action === "match") {
        state = {
          ...state,
          assetSet: { ...pack, members: [...pack.members] },
          shots: [
            {
              ...state.shots[0],
              selectedIds: ["role"],
              unavailableIds: ["role"],
            },
          ],
        };
        return route.fulfill({ json: state });
      }
      if (!rejected) {
        rejected = true;
        return route.fulfill({
          status: 409,
          json: { error: "分镜已更新，请重试保存引用" },
        });
      }
      state.shots[0].selectedIds = input.selectedIds;
      return route.fulfill({ json: state });
    });

    await page.goto("/video-storyboard.html");
    const importButton = page.getByRole("button", {
      name: "预览导入差异",
      exact: true,
    });
    await eventually(
      page.getByRole("combobox", { name: "分镜集数" })
    ).toHaveValue("1");
    await importButton.click();
    await eventually(
      page.getByText("分镜画幅 16:9，导入后使用项目画幅 9:16。")
    ).toBeVisible();
    await page.getByRole("button", { name: "确认导入分镜" }).click();
    await eventually(
      page.getByRole("button", { name: "导入所选分镜中…" })
    ).toBeDisabled();
    finish();
    await eventually(
      page.getByRole("status").filter({ hasText: "已导入 1 镜" })
    ).toBeVisible();
    await page.getByRole("button", { name: "关联套装并匹配全部分镜" }).click();
    await eventually(page.getByText("@秀兰（待备图或审核）")).toBeVisible();
    await eventually(page.getByText("@秀兰的音色 · 沉稳女声")).toBeVisible();
    const addition = page.getByRole("combobox", { name: "选择要添加的资产" });
    await addition.selectOption("prop");
    const addButton = page.getByRole("button", { name: "添加 @资产" });
    await addButton.click();
    await eventually(page.getByRole("alert")).toHaveText(
      "分镜已更新，请重试保存引用"
    );
    await eventually(addition).toHaveValue("prop");
    await addButton.click();
    await eventually(page.getByText("@铜钥匙", { exact: true })).toBeVisible();
    await page.reload({ waitUntil: "commit" });
    await eventually(page.getByText("@铜钥匙", { exact: true })).toBeVisible();

    const boardFile = {
      ...emptyTimedDocument,
      mode: "table",
      filename: "整剧",
      boards: parseBoardTable(
        "集,场次,场景,开始,结束,画面\n1,1,后厨,0,8,回到后厨"
      ),
    };
    const zip = new ZipWriter(new BlobWriter());
    await zip.add("storyboard.json", new TextReader(JSON.stringify(boardFile)));
    await page.getByRole("button", { name: "导入文件" }).click();
    await page.getByLabel("分镜文件").setInputFiles({
      name: "分镜.zip",
      mimeType: "application/zip",
      buffer: Buffer.from(await (await zip.close()).arrayBuffer()),
    });
    await eventually(
      page.getByRole("combobox", { name: "分镜集数" })
    ).toHaveValue("");
    await importButton.click();
    await page.getByRole("button", { name: "确认导入分镜" }).click();
    await eventually(
      page.getByRole("status").filter({ hasText: "这些分镜已在项目中" })
    ).toBeVisible();
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth)
    ).toBeLessThanOrEqual(width);
  });
}

for (const width of [375, 1366]) {
  test(`${width}px 制作预检等待、失败恢复与复制`, async ({ page }) => {
    await page.setViewportSize({ width, height: 900 });
    await page.addInitScript(() => {
      Object.defineProperty(navigator, "clipboard", {
        value: {
          writeText: async (text: string) => {
            document.documentElement.dataset.copied = text;
          },
        },
      });
    });
    let finish = () => {};
    const wait = new Promise<void>((resolve) => {
      finish = resolve;
    });
    let reads = 0;
    await page.route("**/api/**", async (route) => {
      const url = new URL(route.request().url());
      expect(route.request().method()).toBe("GET");
      if (!url.searchParams.has("promptPreview"))
        return route.fulfill({ json: { shots: [], assetSet: null } });
      expect(url.searchParams.get("videoConfigId")).toBe("muse");
      if (++reads === 1) {
        await wait;
        return route.fulfill({ status: 503, json: { error: "读取暂时失败" } });
      }
      return route.fulfill({
        json: {
          segmentId: "段 2",
          originMs: 15000,
          sourceVersion: 3,
          aspect: "9:16",
          sourceFingerprint: "abcdef123456789",
          shots: [
            {
              sceneId: "scene",
              duration: 3,
              mode: "image-to-video",
              model: "muse-video",
              shot: {
                id: "镜 1",
                startMs: 15000,
                endMs: 18000,
                visual: "她打开交接表",
                sourceLine: 7,
                dialogue: "少了一页",
              },
              slots: [
                {
                  slot: "[图1]",
                  purpose: "运动起点",
                  name: "本镜首帧图",
                  version: "version1",
                },
              ],
            },
            {
              sceneId: "scene2",
              duration: 4,
              mode: "previous-tail",
              slots: [],
              shot: {
                id: "镜 2",
                startMs: 18000,
                endMs: 22000,
                visual: "她望向门口",
              },
              issue: "请先生成同场上一镜的当前视频，再接其尾帧。",
            },
          ],
        },
      });
    });
    await page.goto("/video-storyboard.html?preflight");
    await page.getByRole("button", { name: "核对本段制作输入" }).click();
    await expect(
      page.getByRole("button", { name: "正在核对制作输入…" })
    ).toBeDisabled();
    finish();
    await expect(page.getByRole("alert")).toContainText("读取暂时失败");
    await page.getByRole("button", { name: "重新核对制作输入" }).click();
    await expect(page.getByText("原文第 7 行", { exact: false })).toBeVisible();
    await expect(
      page.getByText("请先生成同场上一镜", { exact: false })
    ).toBeVisible();
    await expect(
      page
        .getByRole("listitem")
        .filter({ hasText: "[图1] · 运动起点 · 本镜首帧图" })
    ).toBeVisible();
    await page.getByText("本镜提示词模板", { exact: true }).click();
    await expect(page.getByRole("textbox", { name: "本镜模板" })).toHaveValue(
      /【参考】[\s\S]+【叙事】[\s\S]+【约束】/
    );
    await page.getByRole("button", { name: "复制本镜模板" }).click();
    await expect(page.getByRole("status")).toHaveText("已复制");
    await expect(page.locator("html")).toHaveAttribute(
      "data-copied",
      /她打开交接表/
    );
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth)
    ).toBeLessThanOrEqual(width);
    expect(reads).toBe(2);
  });
}
