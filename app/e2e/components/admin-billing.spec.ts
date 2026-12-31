import { expect, test } from "@playwright/test";
import type { BillingAction, BillingEntry } from "../../src/lib/billing";

const entry: BillingEntry = {
  kind: "video",
  executionId: "0f3c1b7e-8a55-4a0c-9c1e-5c7d6c0f1a2b:attempt:1",
  userId: "user-1",
  userEmail: "a-very-long-author-address-for-wrapping@example.com",
  projectId: "project-1",
  operationId: "operation-1",
  providerOperationId: "provider-task-1",
  model: "kling-v2-6-master",
  status: "UNKNOWN",
  cost: 20,
  creditTransactionId: "charge-1",
  refundTransactionId: null,
  creditState: "HELD",
  providerBill: "UNVERIFIED",
  providerCost: null,
  note: null,
  issue: "UNKNOWN_OVERDUE",
  canRequery: true,
  createdAt: "2026-12-31T08:00:00.000Z",
  updatedAt: "2026-12-31T09:00:00.000Z",
};

for (const width of [375, 1366]) {
  test(`${width}px 核对结果不明的账单，失败保留填写内容，成功后移出待办`, async ({
    page,
  }) => {
    await page.setViewportSize({ width, height: 812 });
    let items = [entry];
    let reject = true;
    const actions: BillingAction[] = [];
    await page.route("**/api/admin/billing**", async (route) => {
      if (route.request().method() === "POST") {
        const action = route.request().postDataJSON() as BillingAction;
        if (reject) {
          reject = false;
          return route.fulfill({
            status: 409,
            json: { error: "任务状态刚刚变化，请刷新后再看" },
          });
        }
        actions.push(action);
        if (action.action === "close") items = [];
        return route.fulfill({ json: entry });
      }
      return route.request().url().includes("view=count")
        ? route.fulfill({ json: { count: items.length } })
        : route.fulfill({
            json: { items, nextOffset: null, balanceMismatches: [] },
          });
    });
    await page.goto("/admin-billing.html");
    await expect(page.getByLabel("1 条待核对")).toBeVisible();
    await expect(
      page.getByText("结果不明超过 2 小时", { exact: true })
    ).toBeVisible();
    expect(
      await page.evaluate(
        () => document.documentElement.scrollWidth <= window.innerWidth
      )
    ).toBe(true);
    await page.screenshot({ path: `test-results/admin-billing-${width}.png` });

    await page.getByRole("button", { name: "核对结果" }).click();
    const dialog = page.getByRole("dialog");
    const submit = dialog.getByRole("button", { name: "确认没有生成" });
    await expect(submit).toBeDisabled();
    await expect(
      dialog.getByRole("radio", { name: /退回给用户/ })
    ).toBeChecked();
    await dialog.getByLabel("供应商账单").selectOption("CHARGED");
    await dialog.getByLabel("理由").fill("供应商后台没有成片");
    await submit.click();
    await expect(dialog.getByRole("alert")).toContainText("状态刚刚变化");
    await expect(dialog.getByLabel("理由")).toHaveValue("供应商后台没有成片");
    await page.screenshot({
      path: `test-results/admin-billing-dialog-${width}.png`,
    });
    await submit.click();
    await expect(page.getByRole("status")).toContainText("积分已退还");
    await expect(page.getByText("没有需要核对的账单。")).toBeVisible();
    await expect(page.getByLabel("1 条待核对")).toHaveCount(0);
    expect(actions).toEqual([
      {
        action: "close",
        kind: "video",
        executionId: entry.executionId,
        providerBill: "CHARGED",
        credits: "REFUND",
        note: "供应商后台没有成片",
      },
    ]);
  });
}
