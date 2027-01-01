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

/** 展开“这一段拍什么”的改字区。 */
export const editWords = (page: Page) =>
  page.getByRole("button", { name: "改一改", exact: true }).click();

/** 展开“怎么拍”或“这一段的拍摄记录”。 */
export const unfold = (page: Page, name: "怎么拍" | "这一段的拍摄记录") =>
  page.locator("summary", { hasText: name }).first().click();

export const saveChanges = (page: Page) =>
  page.getByRole("button", { name: "保存这些改动", exact: true }).click();

/** 打开改字区和“怎么拍”。刷新页面后要再打开一次。 */
export async function openClip(page: Page) {
  await editWords(page);
  await unfold(page, "怎么拍");
}

/** 这一段现在能不能拍。 */
export const expectReady = (page: Page, ready: boolean) =>
  expect(page.getByText("这一段还不能拍")).toHaveCount(ready ? 0 : 1);
