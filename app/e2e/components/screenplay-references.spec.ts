import { expect, test } from "@playwright/test";
import { defaultWritingSettings } from "../../src/lib/screenplay/contracts";
import { createWritingDocx } from "../../src/lib/screenplay/document";
import type { WritingSnapshot } from "../../src/lib/screenplay/types";

test("粘贴保存后重新打开，并从 DOCX 替换同一份参考资料", async ({ page }) => {
  const snapshot: WritingSnapshot = {
    id: "writing-1",
    title: "永和春",
    version: 1,
    settings: defaultWritingSettings(),
    status: "paused",
    runMode: "step",
    budgetLimit: 12,
    budgetUsed: 0,
    activeJob: null,
    error: null,
    units: [],
    artifacts: [],
    references: [],
    jobs: [],
    updatedAt: new Date().toISOString(),
  };
  let savedText = "";
  const writes: unknown[] = [];
  await page.route("**/api/**", async (route) => {
    const request = route.request();
    const path = new URL(request.url()).pathname;
    if (path === "/api/screenplays/writing-1")
      return route.fulfill({ json: snapshot });
    if (path === "/api/writing-authors") return route.fulfill({ json: [] });
    if (path === "/api/ai-models/configs")
      return route.fulfill({ json: { configs: [] } });
    if (
      path === "/api/screenplays/writing-1/references" &&
      request.method() === "POST"
    ) {
      const body = request.postDataJSON();
      writes.push(body);
      savedText = body.text;
      const reference = {
        id: `reference-${writes.length}`,
        title: body.title,
        length: body.text.length,
        blocks: 1,
        hash: "hash-ref",
        createdAt: snapshot.updatedAt,
      };
      snapshot.version++;
      snapshot.references = [reference];
      snapshot.settings.referenceIds = [reference.id];
      return route.fulfill({ json: reference });
    }
    if (
      path ===
      `/api/screenplays/writing-1/references/${snapshot.references[0]?.id}`
    )
      return route.fulfill({
        json: { ...snapshot.references[0], text: savedText },
      });
    return route.fulfill({
      status: 500,
      json: { error: `Unexpected ${path}` },
    });
  });
  await page.goto("/screenplay.html?advanced=1");
  const editor = page.getByLabel("参考资料原文");
  await page.getByLabel("参考资料名称（可选）").fill("第一份原文");
  await editor.fill("第一章\n老店开门了。");
  expect(writes).toHaveLength(0);
  await page.getByRole("button", { name: "保存参考资料" }).click();
  await expect(page.getByText("第一份原文", { exact: true })).toBeVisible();
  await page.reload();
  await page.getByRole("button", { name: "查看原文" }).click();
  await expect(page.locator("pre")).toHaveText("第一章\n老店开门了。");
  await page.getByRole("button", { name: "编辑或替换" }).click();
  await expect(editor).toHaveValue("第一章\n老店开门了。");
  await page.getByLabel("导入参考书").setInputFiles({
    name: "损坏.docx",
    mimeType:
      "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
    buffer: Buffer.from("broken"),
  });
  await expect(page.getByText(/无法读取 DOCX 正文/)).toBeVisible();
  await expect(editor).toHaveValue("第一章\n老店开门了。");
  const text = "第一章\n柜台前 <一盏灯> 还亮着。\n\n林秀兰推开门。";
  await page.getByLabel("导入参考书").setInputFiles({
    name: "更新稿.docx",
    mimeType:
      "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
    buffer: await createWritingDocx(text),
  });
  await expect(editor).toHaveValue(text);
  expect(writes).toHaveLength(1);
  await page.getByRole("button", { name: "保存替换" }).click();
  await expect(page.getByText("更新稿.docx", { exact: true })).toBeVisible();
  expect(writes[1]).toEqual({
    title: "更新稿.docx",
    text,
    expectedVersion: 2,
    replaceId: "reference-1",
    purpose: "other",
    notes: "",
  });
});
