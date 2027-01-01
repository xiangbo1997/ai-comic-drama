import { expect, test } from "@playwright/test";
import type {
  VideoBoardCard,
  VideoBoardDocument,
} from "../../src/lib/video-board";
import { museTaskCards } from "../../src/lib/muse-task-planner";

const line = "哥，妈手术费三万，你去交吧。";
function talkingCard(id: string, name: string, assetId: string) {
  const card = {
    id,
    title: id,
    prompt: "",
    duration: 5,
    aspectRatio: "9:16",
    sourceSceneIds: [],
    references: [
      {
        id: id + "-face",
        alias: "@" + name + "-1",
        name,
        type: "image",
        kind: "character",
        assetId,
        mediaId: assetId,
      },
    ],
    shotSources: [
      {
        episodeId: "2",
        sceneId: "2-1",
        shotId: id,
        startMs: 0,
        endMs: 5000,
      },
    ],
    direction: {
      shots: [
        {
          seconds: 5,
          size: "近景",
          position: "平视",
          lens: "50mm",
          composition: "居中",
          referenceIds: [id + "-face"],
          continuityPlan: {
            version: 1,
            cast: [{ id: assetId, name, aliases: [] }],
            visible: [name],
            props: [],
            speaker: name,
            speakerId: assetId,
            sourceLine: 1,
            dialogue: line,
            action: name + "看向门口",
          },
        },
      ],
    },
  } as unknown as VideoBoardCard;
  return museTaskCards(card, false, true)[0];
}

for (const width of [375, 1440])
  test(`角色声音样本 ${width} 先报价，确认后只合成一次并挂到本人卡片`, async ({
    page,
  }) => {
    await page.setViewportSize({ width, height: 900 });
    let saved = {
      name: "声音样本",
      defaults: { duration: 5, aspectRatio: "9:16" },
      cards: [
        talkingCard("秀兰一", "王秀兰", "lan"),
        talkingCard("秀兰二", "王秀兰", "lan"),
        talkingCard("孙丽一", "孙丽", "li"),
      ],
    } as VideoBoardDocument;
    const before = saved.cards.map((c) => c.prompt);
    const created: unknown[] = [];
    await page.route("**/api/**", (route) => {
      const request = route.request();
      const path = new URL(request.url()).pathname;
      if (path.endsWith("/voice-samples")) {
        const body = request.postDataJSON();
        if (body.action === "quote")
          return route.fulfill({
            json: {
              total: 2,
              voices: [
                {
                  assetId: "lan",
                  name: "王秀兰",
                  voiceName: "温和阿姨",
                  cost: 2,
                },
                { assetId: "li", name: "孙丽", cost: 0, issue: "还没有选音色" },
              ],
            },
          });
        created.push(body);
        return route.fulfill({
          json: {
            assetId: "lan",
            cost: 2,
            media: {
              id: "00000000-0000-4000-8000-000000000001",
              kind: "audio",
              name: "温和阿姨 声音样本",
              contentHash: "a".repeat(64),
            },
          },
        });
      }
      if (path.endsWith("/video-board")) {
        if (request.method() === "POST")
          saved = request.postDataJSON().document;
        return route.fulfill({
          json: {
            board: {
              id: "board",
              version: request.method() === "POST" ? 2 : 1,
              document: saved,
              history: [],
              assets: [],
            },
          },
        });
      }
      if (path.endsWith("/generate"))
        return route.fulfill({ json: { groups: [] } });
      if (path.endsWith("/configs"))
        return route.fulfill({
          json: {
            configs: [
              {
                id: "muse",
                selectedModel: "muse-video-2.0",
                isDefault: true,
                testStatus: "SUCCESS",
                provider: {
                  category: "VIDEO",
                  name: "Muse",
                  apiProtocol: "muse2api",
                  models: [],
                },
              },
            ],
          },
        });
      return route.fulfill({ json: {} });
    });
    await page.goto("/video-board.html");
    const panel = page.getByRole("region", { name: "角色声音样本" });
    await expect(panel).toContainText(
      "2 个说话的角色还没有声音样本：王秀兰、孙丽"
    );
    await panel.getByRole("button", { name: "给说话的角色配声音样本" }).click();
    await expect(panel).toContainText("王秀兰，温和阿姨，2 张卡，2 积分");
    await expect(panel).toContainText("还没有选音色");
    expect(created).toEqual([]);
    await panel.getByRole("button", { name: "合成并挂上，2 积分" }).click();
    await expect(panel).toContainText("已挂上 2 处，请保存画板。");
    await expect(panel).toContainText("1 个说话的角色还没有声音样本：孙丽");
    expect(created).toEqual([
      { action: "create", assetId: "lan", expectedCost: 2 },
    ]);
    expect(
      await page.evaluate(
        () => document.documentElement.scrollWidth <= window.innerWidth
      )
    ).toBe(true);
    await page.screenshot({ path: `/tmp/voice-${width}.png` });
    await page
      .getByRole("button", { name: /^保存画板/ })
      .first()
      .click();
    await expect
      .poll(() => saved.cards.map((c) => c.muse?.media.map((m) => m.role)))
      .toEqual([["王秀兰"], ["王秀兰"], undefined]);
    expect(saved.cards.map((c) => c.prompt)).toEqual(before);
  });
