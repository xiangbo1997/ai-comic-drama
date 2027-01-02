import { expect, type Page } from "@playwright/test";

/** 打开视频页右上角“更多”里的一项功能。 */
export async function openMore(page: Page, name: string) {
  await page.getByRole("button", { name: "更多", exact: true }).click();
  await page
    .getByRole("navigation", { name: "更多功能" })
    .getByRole("button", { name })
    .click();
}

/** 关掉自动保存，测试里自己点保存，才能数清保存了几次。 */
export async function saveByHand(page: Page) {
  await openMore(page, "新片段默认设置");
  await page.getByRole("checkbox", { name: "自动保存" }).uncheck();
  await page.getByRole("button", { name: "收起", exact: true }).first().click();
}

/** “这一段拍什么”里的文字，小图还原成它的 @ 名字，空行不计。 */
export const wordsIn = (page: Page) =>
  page.getByRole("textbox", { name: "这一段的文字" }).evaluate((area) => {
    const copy = area.cloneNode(true) as HTMLElement;
    for (const chip of copy.querySelectorAll<HTMLElement>("[data-alias]"))
      chip.replaceWith(chip.dataset.alias!);
    return copy
      .textContent!.replace(/\u200b/gu, "")
      .replace(/\n{2,}/gu, "\n")
      .trim();
  });
export const expectWords = (page: Page, text: string | RegExp) =>
  typeof text === "string"
    ? expect.poll(() => wordsIn(page)).toBe(text.replace(/\n{2,}/gu, "\n"))
    : expect.poll(() => wordsIn(page)).toMatch(text);

/** 展开“站位和镜头”里平时收起的专业设置。 */
export async function openPro(page: Page) {
  const pro = page.locator("summary", { hasText: "专业设置" });
  await expect(pro).toBeVisible();
  if (!(await pro.evaluate((item) => item.closest("details")?.open)))
    await pro.click();
}

/** 展开“怎么拍”或“这一段的拍摄记录”。 */
export const unfold = (page: Page, name: "怎么拍" | "这一段的拍摄记录") =>
  page.locator("summary", { hasText: name }).first().click();

export const saveChanges = (page: Page) =>
  page.getByRole("button", { name: "保存这些改动", exact: true }).click();

/** 等片段出来，打开“怎么拍”。刷新页面后要再打开一次。 */
export async function openClip(page: Page) {
  await expect(
    page.getByRole("textbox", { name: "这一段的文字" })
  ).toBeVisible();
  await unfold(page, "怎么拍");
}

/** 这一段现在能不能拍。 */
export const expectReady = (page: Page, ready: boolean) =>
  expect(page.getByText("这一段还不能拍")).toHaveCount(ready ? 0 : 1);
