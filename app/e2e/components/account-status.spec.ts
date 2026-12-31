import { expect, test } from "@playwright/test";

const metric = {
  category: "VIDEO",
  model: "a-very-long-video-model-name-for-wrapping-2026-12-31-preview",
  samples: 20,
  succeeded: 18,
  failed: 2,
  unknown: 1,
  enough: true,
  successRate: 0.9,
  medianMs: 95_000,
  p95Ms: 240_000,
  failures: [{ reason: "rate_limit", count: 2 }],
};
const membership = {
  state: "active",
  planId: "monthly",
  planName: "月度会员",
  startsAt: "2026-12-05T00:00:00.000Z",
  endsAt: "2027-01-05T00:00:00.000Z",
  remainingDays: 5,
  expiringSoon: true,
};

for (const width of [375, 1366]) {
  test(`${width}px 会员读取失败可重试，快到期时能去续费`, async ({ page }) => {
    await page.setViewportSize({ width, height: 812 });
    let failed = true;
    await page.route("**/api/ai-models/metrics**", (route) =>
      route.fulfill({ json: { days: 30, truncated: false, models: [metric] } })
    );
    await page.route("**/api/user/subscription", (route) =>
      failed
        ? route.fulfill({
            status: 500,
            json: { error: "暂时无法读取会员状态" },
          })
        : route.fulfill({ json: { membership } })
    );
    await page.goto("/account-status.html");
    const card = page.getByRole("region", { name: "会员状态" });
    await expect(card.getByRole("alert")).toHaveText("暂时无法读取会员状态");
    failed = false;
    await card.getByRole("button", { name: "重新读取" }).click();
    await expect(card).toContainText("剩余 5 天");
    await expect(card).toContainText("不会自动续费");
    await page.screenshot({ path: `test-results/account-${width}.png` });
    await card.getByRole("button", { name: "续费会员" }).click();
    await expect(
      page.getByRole("heading", { name: "会员订阅" })
    ).toBeInViewport();
    expect(
      await page.evaluate(
        () => document.documentElement.scrollWidth <= window.innerWidth
      )
    ).toBe(true);
  });
}

test("模型表现切换范围，样本不足不给成功率，失败后可重新读取", async ({
  page,
}) => {
  await page.route("**/api/user/subscription", (route) =>
    route.fulfill({ json: { membership: null } })
  );
  let failed = false;
  await page.route("**/api/ai-models/metrics**", (route) => {
    const days = Number(
      new URL(route.request().url()).searchParams.get("days")
    );
    if (days === 90 && failed)
      return route.fulfill({ status: 500, json: { error: "读取失败" } });
    const few = { ...metric, enough: false, successRate: null, succeeded: 3 };
    return route.fulfill({
      json: { days, truncated: false, models: [days === 7 ? few : metric] },
    });
  });
  await page.goto("/account-status.html");
  const section = page.getByRole("region", { name: "模型实际表现" });
  await expect(section).toContainText("成功率 90%（20 次）");
  await expect(section).toContainText("1 分 35 秒");
  await expect(section).toContainText("限流 2");
  await expect(page.getByRole("region", { name: "会员状态" })).toHaveCount(0);
  await section.getByRole("combobox").selectOption("7");
  await expect(section).toContainText("样本不足（成功 3，失败 2）");
  failed = true;
  await section.getByRole("combobox").selectOption("90");
  await expect(section.getByRole("alert")).toContainText("读取失败");
  failed = false;
  await section.getByRole("button", { name: "重新读取" }).click();
  await expect(section).toContainText("逐镜任务只保留最近 30 天");
});
