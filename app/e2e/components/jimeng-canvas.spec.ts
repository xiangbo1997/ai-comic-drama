import { expect, test } from "@playwright/test";
import { openMore } from "./video-studio-page";

const endpoint = "/api/projects/board-project";
const card = {
  id: "first",
  title: "病房对峙",
  prompt: "周建国走进病房。",
  sourceSceneIds: [],
  references: [],
  duration: 10,
  aspectRatio: "9:16",
};
const check = {
  available: true,
  version: 1,
  ready: false,
  clips: [
    {
      cardId: "first",
      title: "病房对峙",
      key: "E01/S01",
      duration: 13,
      references: 1,
      issues: [
        {
          level: "block",
          message: "人物“周建国”没有绑定图片，请先选择人物图。",
        },
        {
          level: "notice",
          message: "镜头合计 13 秒，卡片写的是 10 秒，导入时设为 13 秒。",
        },
      ],
    },
  ],
};

for (const available of [true, false])
  test(`即梦画布导入核对 ${available ? "列出要处理的片段" : "对其他账号不显示"}`, async ({
    page,
  }) => {
    await page.route("**/api/**", (route) => {
      const { pathname } = new URL(route.request().url());
      if (pathname === `${endpoint}/jimeng-canvas`)
        return route.fulfill({
          json: available ? check : { available: false },
        });
      if (pathname === `${endpoint}/video-board`)
        return route.fulfill({
          json: {
            board: {
              id: "board",
              version: 1,
              document: {
                name: "测试",
                cards: [card],
                defaults: { duration: 8, aspectRatio: "9:16" },
              },
              history: [],
              assets: [],
            },
          },
        });
      return route.fulfill({ json: { configs: [], groups: [] } });
    });
    await page.goto("/video-board.html");
    const panel = page.getByRole("region", { name: "导入即梦画布" });
    if (!available) {
      const answered = page.waitForResponse(`**${endpoint}/jimeng-canvas`);
      await page.getByRole("button", { name: "更多", exact: true }).click();
      await answered;
      const more = page.getByRole("navigation", { name: "更多功能" });
      await expect(more).toContainText("声音样本");
      await expect(more).not.toContainText("即梦画布");
      return;
    }
    await openMore(page, "即梦画布");
    await expect(
      panel.getByRole("button", { name: "导入即梦画布" })
    ).toBeDisabled();
    await expect(panel.getByRole("status")).toHaveText(
      "1 段里有 1 段需要先处理。"
    );
    await expect(panel).toContainText("需处理：人物“周建国”没有绑定图片");
    await expect(panel).toContainText("提示：镜头合计 13 秒");
    await expect(
      panel.getByRole("button", { name: /E01\/S01 · 病房对峙 · 13 秒/ })
    ).toBeVisible();
    await panel.screenshot({ path: test.info().outputPath("panel.png") });
  });

test("即梦登录失效时给出授权链接，过期能换新，授权后接着导入", async ({
  page,
}) => {
  const clips = [{ ...check.clips[0], issues: [] }];
  let progress: Record<string, unknown> | undefined;
  let auth: Record<string, unknown> = { state: "waiting" };
  const actions: string[] = [];
  const restarts: boolean[] = [];
  await page.route("**/api/**", (route) => {
    const request = route.request();
    const { pathname } = new URL(request.url());
    if (pathname === "/api/jimeng-auth") {
      if (request.method() === "POST") {
        restarts.push(request.postDataJSON().restart);
        auth = { state: "waiting" };
        return route.fulfill({
          json: {
            state: "waiting",
            url: `https://jimeng.jianying.com/auth?n=${restarts.length}`,
            expiresAt: new Date(Date.now() + 600_000).toISOString(),
          },
        });
      }
      return route.fulfill({ json: auth });
    }
    if (pathname === `${endpoint}/jimeng-canvas`) {
      if (request.method() === "POST") {
        const { action } = request.postDataJSON();
        actions.push(action);
        const base = { total: 4, notes: [], next: "素材图 病房" };
        if (action === "start")
          progress = { ...base, status: "running", done: 2 };
        else if (auth.state !== "ok")
          progress = {
            ...base,
            status: "needs_login",
            done: 2,
            message: "即梦登录已失效，重新授权后会从这一步继续。",
          };
        else
          progress = {
            ...base,
            status: "done",
            done: 4,
            url: "https://jimeng.jianying.com/novel/1",
          };
      }
      return route.fulfill({
        json: { available: true, version: 1, ready: true, clips, progress },
      });
    }
    if (pathname === `${endpoint}/video-board`)
      return route.fulfill({
        json: {
          board: {
            id: "board",
            version: 1,
            document: {
              name: "测试",
              cards: [card],
              defaults: { duration: 8, aspectRatio: "9:16" },
            },
            history: [],
            assets: [],
          },
        },
      });
    return route.fulfill({ json: { configs: [], groups: [] } });
  });
  await page.goto("/video-board.html");
  await openMore(page, "即梦画布");
  const panel = page.getByRole("region", { name: "导入即梦画布" });
  await panel.getByRole("button", { name: "导入即梦画布" }).click();
  await expect(panel).toContainText("等待即梦授权");
  await panel.getByRole("button", { name: "重新授权" }).click();
  const link = panel.getByRole("link", { name: "去即梦授权" });
  await expect(link).toHaveAttribute("href", /n=1$/);
  await panel.screenshot({ path: test.info().outputPath("login.png") });

  auth = { state: "expired" };
  await expect(panel).toContainText("授权链接已过期");
  await panel.getByRole("button", { name: "换一条新链接" }).click();
  await expect(link).toHaveAttribute("href", /n=2$/);
  expect(restarts).toEqual([false, true]);

  auth = { state: "ok" };
  await expect(panel).toContainText("已导入即梦画布");
  await expect(panel).toContainText("4/4");
  await expect(
    panel.getByRole("link", { name: "打开即梦画布" })
  ).toHaveAttribute("href", "https://jimeng.jianying.com/novel/1");
  expect(actions).toEqual(["start", "step", "start", "step"]);
  await panel.screenshot({ path: test.info().outputPath("done.png") });
});

test("逐段取回，登录失效后从停下的那一段继续", async ({ page }) => {
  const clip = (key: string, cardId: string, video: string) => ({
    ...check.clips[0],
    issues: [],
    key,
    cardId,
    video,
  });
  const clips = [
    clip("E01/S01", "card-a", "unchecked"),
    clip("E01/S02", "card-b", "unchecked"),
  ];
  let loggedIn = false;
  let reads = 0;
  const collected: string[] = [];
  const body = () => ({
    available: true,
    version: 1,
    ready: true,
    clips,
    progress: {
      status: "done",
      done: 4,
      total: 4,
      notes: [],
      url: "https://jimeng.jianying.com/novel/1",
    },
  });
  await page.route("**/api/**", (route) => {
    const request = route.request();
    const { pathname } = new URL(request.url());
    if (pathname === "/api/jimeng-auth") {
      loggedIn = true;
      return route.fulfill({ json: { state: "ok" } });
    }
    if (pathname === `${endpoint}/jimeng-canvas`) {
      if (request.method() !== "POST") return route.fulfill({ json: body() });
      const { cardId } = request.postDataJSON();
      collected.push(cardId);
      if (cardId === "card-b" && !loggedIn)
        return route.fulfill({
          json: {
            ...body(),
            collectIssue: { login: true, message: "即梦登录已失效" },
          },
        });
      clips.find((item) => item.cardId === cardId)!.video =
        cardId === "card-a" ? "done" : "generating";
      return route.fulfill({ json: body() });
    }
    if (pathname === `${endpoint}/video-board/generate`) reads++;
    if (pathname === `${endpoint}/video-board`)
      return route.fulfill({
        json: {
          board: {
            id: "board",
            version: 1,
            document: {
              name: "测试",
              cards: [card],
              defaults: { duration: 8, aspectRatio: "9:16" },
            },
            history: [],
            assets: [],
          },
        },
      });
    return route.fulfill({ json: { configs: [], groups: [] } });
  });
  await page.goto("/video-board.html");
  await openMore(page, "即梦画布");
  const panel = page.getByRole("region", { name: "导入即梦画布" });
  await panel.getByRole("button", { name: "取回视频" }).click();
  await panel.getByRole("button", { name: "重新授权" }).click();
  const list = panel.getByRole("list", { name: "各段取回情况" });
  await expect(list).toContainText("E01/S02 · 排队或生成中");
  await expect(list).toContainText("E01/S01 · 已取回");
  expect(collected).toEqual(["card-a", "card-b", "card-b"]);
  expect(reads).toBeGreaterThan(1);
  await expect(panel.getByRole("button", { name: "取回视频" })).toBeEnabled();
  await panel.screenshot({ path: test.info().outputPath("collect.png") });
});
