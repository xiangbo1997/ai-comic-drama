import { expect, test } from "@playwright/test";

const report = {
  id: "takes:1",
  role: "director",
  message: "",
  status: "ready",
  receipt: {
    text: "第 1 集拍好了，我看过了：\n第 1 段：建议改了再拍。第 2 秒，碗没端起来。改法：先拍手端起碗，再转身。\n\n重拍第 1 段一共 20 积分，还没有提交。",
    suggestions: [
      {
        label: "按建议改第 1 段，先报价",
        message: "按看片建议改第 1 集第 1 段，先报价",
      },
    ],
  },
};

for (const width of [375, 1440]) {
  test(`导演拍完主动说的结论 ${width}：能直接点，也能让它看这一段`, async ({
    page,
  }, info) => {
    await page.setViewportSize({ width, height: 900 });
    const sent: string[] = [];
    const turns: unknown[] = [
      {
        id: "a",
        message: "同意花 20 积分拍第 1 集第 1 段",
        status: "ready",
        receipt: {
          text: "开拍了，1 段，一共 20 积分。",
          suggestions: [{ label: "看拍到哪了", href: "#" }],
        },
      },
      report,
    ];
    await page.route("**/api/**", async (route) => {
      const request = route.request();
      const path = new URL(request.url()).pathname;
      if (path === "/api/creation-agent/conversation") {
        if (request.method() === "POST") {
          const { message, requestId } = request.postDataJSON();
          sent.push(message);
          turns.push({
            id: requestId,
            message,
            status: "ready",
            receipt: { text: "好了。" },
          });
        }
        return route.fulfill({
          json: { thread: "t", conversation: { turns } },
        });
      }
      if (path.endsWith("/video-board"))
        return route.fulfill({
          json: {
            board: {
              id: "board",
              version: 1,
              history: [],
              assets: [],
              episodeSource: {
                warnings: [],
                evidence: { workspaceId: "w", episode: 1 },
              },
              document: {
                name: "面馆",
                defaults: { duration: 5, aspectRatio: "9:16" },
                cards: [
                  {
                    id: "card",
                    version: 1,
                    title: "端碗",
                    prompt: "母亲端着碗转身。",
                    sourceSceneIds: [],
                    references: [],
                    duration: 5,
                    aspectRatio: "9:16",
                  },
                ],
              },
            },
          },
        });
      if (path.endsWith("/generate"))
        return route.fulfill({
          json: {
            groups: [
              {
                id: "group",
                cardId: "card",
                cardVersion: 1,
                operationId: "op",
                status: "COMPLETED",
                createdAt: "2027-01-02T00:00:00.000Z",
                references: [],
                attachments: [],
                results: [
                  {
                    id: "take",
                    candidateId: "take",
                    status: "COMPLETED",
                    duration: 5,
                    cost: 20,
                    videoUrl: "/api/video-board-results/take/content",
                  },
                ],
              },
            ],
          },
        });
      if (path.endsWith("/configs"))
        return route.fulfill({ json: { configs: [] } });
      if (path.endsWith("/quality"))
        return route.fulfill({
          json: { reviews: [], clips: [], timelineVersion: 0 },
        });
      return route.fulfill({ json: {} });
    });
    await page.goto("/video-board.html");
    if (width < 1024)
      await page.getByRole("button", { name: "导演", exact: true }).click();
    const panel = page.getByRole("complementary", { name: "视频导演" });
    await expect(panel).toContainText("碗没端起来");
    await page.screenshot({ path: info.outputPath("panel.png") });
    await panel
      .getByRole("button", { name: "按建议改第 1 段，先报价" })
      .click();
    await expect
      .poll(() => sent)
      .toEqual([report.receipt.suggestions[0].message]);
    // 作者说过话以后，旧结论的按钮收起来。
    await expect(
      panel.getByRole("button", { name: "按建议改第 1 段，先报价" })
    ).toHaveCount(0);
    await panel.getByRole("button", { name: "看看第 1 段拍得怎么样" }).click();
    await expect.poll(() => sent.at(-1)).toBe("看看第 1 集第 1 段拍得怎么样");
  });
}
