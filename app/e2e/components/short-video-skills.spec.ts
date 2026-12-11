import { expect, test, type Page } from "@playwright/test";
import type { SkillItem } from "../../src/lib/short-video/skills";

const endpoint = "**/api/short-videos/skills";
const markdown =
  "---\nname: orbit-demo\ndescription: 观察自身旋转的物体\n---\n逐步画出路径。\n";
const builtin: SkillItem = {
  id: "builtin:blueprint",
  name: "蓝图流程",
  description: "分阶段建立流程图",
  instructions: "画出前后不同状态",
  renderer: "blueprint",
  origin: "builtin",
  version: 1,
  enabled: false,
  source: {
    label: "SeeCode",
    url: "https://github.com/Aryanutkarsh/SeeCode",
    license: "MIT",
  },
};
const imported: SkillItem = {
  id: "user:orbit-demo",
  name: "orbit-demo",
  description: "观察自身旋转的物体",
  instructions: "逐步画出路径。",
  renderer: null,
  origin: "upload",
  version: 1,
  enabled: false,
};

function gate() {
  let open!: () => void;
  const wait = new Promise<void>((resolve) => {
    open = resolve;
  });
  return { open, wait };
}

async function setup(page: Page) {
  const items = [{ ...builtin }];
  const writes: { id: string; body: Record<string, unknown> }[] = [];
  let initial = true;
  const list = gate();
  const upload = gate();
  const enable = gate();
  const save = gate();
  await page.route(endpoint, async (route) => {
    if (route.request().method() === "GET") {
      if (initial) {
        initial = false;
        await list.wait;
      }
      return route.fulfill({ json: { items } });
    }
    const body = route.request().postDataJSON();
    writes.push({ id: "upload", body });
    await upload.wait;
    items.push({ ...imported });
    return route.fulfill({ status: 201, json: { item: imported } });
  });
  await page.route(endpoint + "/*", async (route) => {
    const id = decodeURIComponent(
      new URL(route.request().url()).pathname.split("/").at(-1)!
    );
    const body = route.request().postDataJSON();
    writes.push({ id, body });
    const index = items.findIndex((item) => item.id === id);
    const item = items[index];
    if (body.enabled !== undefined) await enable.wait;
    else await save.wait;
    if (body.version !== item.version) {
      return route.fulfill({
        status: 409,
        json: { error: { code: "VERSION_CONFLICT", message: "版本已更新" } },
      });
    }
    const next = { ...item, ...body, version: item.version + 1 };
    items[index] = next;
    return route.fulfill({ json: { item: next } });
  });
  return { items, writes, list, upload, enable, save };
}

for (const width of [375, 1280]) {
  test(`短视频 Skill 的启用、上传和编辑（${width}px）`, async ({ page }) => {
    const { writes, list, upload, enable, save } = await setup(page);
    await page.setViewportSize({ width, height: 812 });
    await page.goto("/short-video-skills.html");
    await expect(page.getByRole("status")).toHaveText("正在读取 Skill 列表…");
    await expect(
      page.getByRole("link", { name: "动画 Skill" })
    ).toHaveAttribute("href", "/short-videos/skills");
    list.open();
    const card = page.getByRole("article", { name: builtin.name });
    await expect(card).toContainText("SeeCode");
    const preview = card.getByRole("button", { name: "预览动画" });
    await preview.click();
    await expect(
      card.getByRole("button", { name: "收起动画" })
    ).toHaveAttribute("aria-expanded", "true");

    const enabled = card.getByRole("checkbox", { name: "启用 蓝图流程" });
    await enabled.click();
    await expect(enabled).toBeDisabled();
    await expect(card.getByText("正在启用…")).toBeVisible();
    enable.open();
    await expect(enabled).toBeChecked();
    expect(writes[0]).toEqual({
      id: builtin.id,
      body: { enabled: true, version: 1 },
    });

    const file = page.getByLabel("选择 SKILL.md 文件");
    await file.setInputFiles({
      name: "skill.txt",
      mimeType: "text/plain",
      buffer: Buffer.from(markdown),
    });
    await page.getByRole("button", { name: "上传 Skill 文件" }).click();
    await expect(page.getByRole("alert")).toContainText(".md 文件");
    expect(writes).toHaveLength(1);
    await file.setInputFiles({
      name: "SKILL.md",
      mimeType: "text/markdown",
      buffer: Buffer.from(markdown),
    });
    await page.getByRole("button", { name: "上传 Skill 文件" }).click();
    await expect(
      page.getByRole("button", { name: "正在上传 Skill…" })
    ).toBeDisabled();
    upload.open();
    await expect(
      page.getByRole("status", { name: "" }).filter({ hasText: "已上传" })
    ).toContainText(imported.name);
    const uploaded = page.getByRole("article", { name: imported.name });
    await expect(uploaded.getByRole("checkbox")).not.toBeChecked();
    expect(writes[1]).toEqual({
      id: "upload",
      body: { markdown, requestId: expect.any(String) },
    });

    await uploaded.getByRole("button", { name: "编辑 orbit-demo" }).click();
    const dialog = page.getByRole("dialog", { name: "编辑 Skill" });
    await dialog.getByLabel("名称").fill("行星旋转");
    await dialog
      .getByLabel("脚本参考指引")
      .fill("分步显示自转和公转，按来源核对比例。");
    await dialog.getByLabel("动画样例").selectOption("experiment");
    await dialog.getByRole("button", { name: "保存 Skill" }).click();
    await expect(
      dialog.getByRole("button", { name: "正在保存 Skill…" })
    ).toBeDisabled();
    await expect(
      dialog.getByRole("button", { name: "取消编辑" })
    ).toBeDisabled();
    save.open();
    await expect(dialog.getByRole("status")).toHaveText("Skill 已保存。");
    await dialog.getByRole("button", { name: "关闭", exact: true }).click();
    await expect(page.getByRole("article", { name: "行星旋转" })).toBeVisible();
    expect(writes[2]).toEqual({
      id: imported.id,
      body: {
        version: 1,
        name: "行星旋转",
        instructions: "分步显示自转和公转，按来源核对比例。",
        renderer: "experiment",
      },
    });
    expect(
      await page.evaluate(
        () => document.documentElement.scrollWidth <= innerWidth
      )
    ).toBe(true);
  });
}

test("编辑冲突保留输入并合并其他页面的更新", async ({ page }) => {
  const { items, writes, list, save } = await setup(page);
  list.open();
  save.open();
  await page.goto("/short-video-skills.html");
  await page.getByRole("button", { name: "编辑 蓝图流程" }).click();
  const dialog = page.getByRole("dialog", { name: "编辑 Skill" });
  await dialog.getByLabel("脚本参考指引").fill("保留这条新写的指引");
  items[0] = { ...builtin, version: 2, description: "另一个窗口已修改说明" };
  await dialog.getByRole("button", { name: "保存 Skill" }).click();
  await expect(dialog.getByRole("alert")).toContainText("当前输入会保留");
  await expect(dialog.getByLabel("脚本参考指引")).toHaveValue(
    "保留这条新写的指引"
  );
  await expect(
    dialog.getByRole("button", { name: "保存 Skill" })
  ).toBeDisabled();
  await dialog.getByRole("button", { name: "读取最新版本" }).click();
  await expect(dialog.getByLabel("用途说明")).toHaveValue(
    "另一个窗口已修改说明"
  );
  await expect(dialog.getByLabel("脚本参考指引")).toHaveValue(
    "保留这条新写的指引"
  );
  await dialog.getByRole("button", { name: "保存 Skill" }).click();
  await expect(dialog.getByRole("status")).toHaveText("Skill 已保存。");
  expect(writes[1].body).toEqual({
    version: 2,
    instructions: "保留这条新写的指引",
  });
});

test("上传失败后保留文件，允许直接重试", async ({ page }) => {
  const requestIds: string[] = [];
  await page.route(endpoint, (route) => {
    if (route.request().method() === "GET")
      return route.fulfill({ json: { items: [] } });
    requestIds.push(route.request().postDataJSON().requestId);
    if (requestIds.length === 1)
      return route.fulfill({
        status: 500,
        json: { error: { code: "INTERNAL_ERROR", message: "服务暂不可用" } },
      });
    return route.fulfill({ json: { item: imported } });
  });
  await page.goto("/short-video-skills.html");
  await page.getByLabel("选择 SKILL.md 文件").setInputFiles({
    name: "SKILL.md",
    mimeType: "text/markdown",
    buffer: Buffer.from(markdown),
  });
  const submit = page.getByRole("button", { name: "上传 Skill 文件" });
  await submit.click();
  await expect(page.getByRole("alert")).toContainText("服务暂不可用");
  await expect(submit).toBeEnabled();
  await submit.click();
  await expect(
    page.getByRole("article", { name: imported.name })
  ).toBeVisible();
  expect(requestIds).toEqual([expect.any(String), requestIds[0]]);
});
