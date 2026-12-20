import { expect, test } from "@playwright/test";

for (const width of [375, 1280]) {
  test(`${width}px 从后台恢复任务，停止失败保留入口并可重试`, async ({
    page,
  }) => {
    await page.setViewportSize({ width, height: 812 });
    let stopped = false;
    let attempts = 0;
    let releaseFirst!: () => void;
    const firstResponse = new Promise<void>((resolve) => {
      releaseFirst = resolve;
    });
    const status = () => ({
      id: "fixture-run",
      projectId: "fixture-project",
      steps: [],
      progress: 30,
      status: stopped ? "FAILED" : "RUNNING",
      error: stopped ? "用户取消" : undefined,
    });
    await page.route("**/api/workflow?projectId=fixture-project", (route) =>
      route.fulfill({ json: [status()] })
    );
    await page.route("**/api/workflow/fixture-run/events", (route) =>
      route.fulfill({
        contentType: "text/event-stream",
        body: 'data: {"type":"connected","workflowRunId":"fixture-run"}\n\n',
      })
    );
    await page.route("**/api/workflow/fixture-run", async (route) => {
      if (route.request().method() !== "DELETE")
        return route.fulfill({ json: status() });
      attempts++;
      if (attempts === 1) {
        await firstResponse;
        return route.fulfill({
          status: 503,
          json: { error: "停止请求失败，请重试" },
        });
      }
      stopped = true;
      return route.fulfill({ json: { success: true } });
    });

    await page.goto("/workflow-cancel.html");
    const stop = page.getByRole("button", { name: "停止自动制作" });
    await stop.click();
    await expect(
      page.getByRole("button", { name: "正在停止自动制作…" })
    ).toBeDisabled();
    releaseFirst();
    await expect(page.getByRole("alert")).toHaveText("停止请求失败，请重试");
    await stop.click();
    await expect(
      page.getByText("自动制作已停止", { exact: true })
    ).toBeVisible();
    expect(attempts).toBe(2);
    await page.reload();
    await expect(
      page.getByText("自动制作已停止", { exact: true })
    ).toBeVisible();
  });
}
