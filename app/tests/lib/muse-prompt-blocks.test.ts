import { describe, expect, it, vi } from "vitest";
vi.mock("@/lib/prisma", () => ({ prisma: {} }));
vi.mock("@/lib/auth", () => ({ auth: vi.fn() }));
import {
  dumplingEpisode,
  dumplingReferences,
} from "../fixtures/dumpling-scene";
import {
  compileMuseTaskPrompt,
  handsOnly,
  museTaskCards,
  museUnitMaxSeconds,
  museUnitPromptLimit,
  planMuseGeneration,
} from "@/lib/muse-task-planner";
import { clipText, mentionClipAsset, writeClipText } from "@/lib/clip-prompt";
import { takeSubtitleCues } from "@/lib/director-edit";
import { cueSubtitleWindows } from "@/lib/subtitle-segments";
import { emptyTimedDocument } from "@/lib/timed-storyboard";
import {
  emptyVideoBoardDocument,
  type VideoBoardCard,
} from "@/lib/video-board";
import {
  linkDirectedShots,
  videoBoardAssetRequests,
} from "@/lib/video-board-import-assets";
import { compileVideoBoardCardPrompt } from "@/lib/video-board-shot-mentions";
import { compileStartFrame } from "@/services/director-first-frame";
import { episodeVideoCards } from "@/services/creation-episode-direction";

/** 默认逐镜拆开看单镜写法，independent 为假时按一场戏连续拍。 */
function units(
  edit?: (card: VideoBoardCard) => void,
  staged = true,
  independent = true,
  episode = dumplingEpisode()
) {
  const [raw] = episodeVideoCards(
    { ...emptyTimedDocument, boards: [episode] },
    emptyVideoBoardDocument().defaults,
    "家庭真人实拍",
    new Map(),
    { staged }
  );
  const wanted = videoBoardAssetRequests([episode])[0];
  const [card] = linkDirectedShots(
    [episode],
    [
      {
        ...raw,
        references: dumplingReferences().filter((r) =>
          wanted.some((w) => w.kind === r.kind && w.name === r.name)
        ),
      },
    ]
  );
  edit?.(card);
  return museTaskCards(card, independent, true);
}

describe("Muse 提示词第五版", () => {
  it("分三块写，人物、场景和道具第一次出现时带上自己的图", () => {
    const cards = units();
    expect(cards).toHaveLength(5);
    for (const card of cards) {
      expect(card.generationPlan?.promptVersion).toBe(5);
      const text = card.prompt;
      const at = ["【场景与落位】", "【镜头序列】", "【声音要求】"].map((h) =>
        text.indexOf("\n" + h + "\n")
      );
      expect(at[0]).toBeGreaterThan(0);
      expect(at[1]).toBeGreaterThan(at[0]);
      expect(at[2]).toBeGreaterThan(at[1]);
      const used = card.references.filter((r) =>
        card.direction!.shots[0].referenceIds!.includes(r.id)
      );
      for (const ref of used)
        expect(text.split("（" + ref.alias + "）")).toHaveLength(2);
      const sent = compileVideoBoardCardPrompt(card, "muse2api");
      expect(sent.attachments).toHaveLength(used.length);
      expect(sent.unresolved).toEqual([]);
      expect(sent.submissionPrompt.length).toBeLessThanOrEqual(600);
    }
    expect(cards[0].prompt).toContain("周家堂屋（@周家堂屋-基础场景）");
    expect(cards[0].prompt).toContain("双耳黑铁铸铁锅（@双耳黑铁铸铁锅）");
    expect(cards[0].prompt).toContain("韭菜鸡蛋饺子（@韭菜鸡蛋饺子）");
  });

  it("只拍到手时写明是谁的手，不带脸、视线和闭口要求，起画图相同", () => {
    const [card, next] = units();
    expect(handsOnly(card.direction!.shots[0])).toBe("王秀莲的右手");
    expect(card.prompt).toContain("只拍到王秀莲（@王秀莲-常态）的右手，不拍脸");
    expect(card.prompt).not.toMatch(/看着|闭口|画面中只有/u);
    expect(next.prompt).toContain("画面中只有林春霞（@林春霞-常态）。");
    const frame = JSON.stringify(
      compileStartFrame(card, card.references.slice(0, 1), {
        provider: "test",
        model: "test",
        protocol: "openai",
        apiKey: "test",
        baseUrl: "https://example.com",
      } as never)
    );
    expect(frame).toContain("只拍到王秀莲的右手，不拍脸");
    expect(frame).not.toContain("仅以下人物入画");
  });

  it("表情、画面细节和导演写的现场声都带上，台词只出现一次且不插引用", () => {
    const [, wipe, , speak, listen] = units();
    expect(wipe.prompt).toContain("林春霞瞳孔收紧，嘴唇紧抿，呼吸一滞");
    expect(wipe.prompt).toContain("前景虚化的半碗热气");
    expect(speak.prompt).toContain("现场声有铁锅热气声");
    expect(speak.prompt).not.toContain("仅保留与动作同步");
    expect(speak.prompt.split("今儿这饺子，是我亲手包的。")).toHaveLength(2);
    expect(listen.prompt).toContain(
      "画外的王秀莲用普通话说：“咱们周家有规矩，桌上的饭，谁都不能挑。”，林春霞闭口"
    );
    const [, , , named] = units((card) => {
      const plan = card.direction!.shots[3].continuityPlan!;
      plan.dialogue = "王秀莲在此。";
      plan.dialogueLines![0].text = "王秀莲在此。";
    });
    expect(named.prompt).toContain("“王秀莲在此。”");
  });

  it("音效里抄了台词、或核对旧分镜时，仍用原来的现场声写法", () => {
    const episode = dumplingEpisode();
    episode.scenes[0].segments[0].shots[3].direction!.audio!.sfx =
      "王秀莲说今儿这饺子";
    const sfx = (staged: boolean, board = episode) =>
      episodeVideoCards(
        { ...emptyTimedDocument, boards: [board] },
        emptyVideoBoardDocument().defaults,
        "家庭真人实拍",
        new Map(),
        { staged }
      )[0].direction!.shots[3].cues!.audio!.sfx;
    expect(sfx(true)).toContain("仅保留");
    expect(sfx(false, dumplingEpisode())).toContain("仅保留");
    expect(sfx(true, dumplingEpisode())).toBe("铁锅热气声");
  });

  it("只出现一次的特写道具也要图，焦点在人身上时不算", () => {
    const props = (focus: string, size = "特写") => {
      const episode = dumplingEpisode();
      const shot = episode.scenes[0].segments[0].shots[0];
      shot.shotSize = size;
      shot.direction!.focus = focus;
      return videoBoardAssetRequests([episode])[0].flatMap((r) =>
        r.kind === "prop" ? [r.name] : []
      );
    };
    expect(props("锅口").sort()).toEqual(
      ["双耳黑铁铸铁锅", "韭菜鸡蛋饺子"].sort()
    );
    expect(props("韭菜鸡蛋饺子")).toEqual(["韭菜鸡蛋饺子"]);
    expect(props("王秀莲的脸")).toEqual([]);
    expect(props("锅口", "中景")).toEqual([]);
  });

  it("第四版的卡片重算后逐字不变", () => {
    const card = units()[3];
    const old = {
      ...card,
      generationPlan: { ...card.generationPlan!, promptVersion: 4 as const },
    };
    const plan = planMuseGeneration(old)!;
    expect(plan.promptVersion).toBe(4);
    expect(compileMuseTaskPrompt(old, plan.tasks[0])).toBe(
      [
        "真人实拍，一镜到底。画面中只有王秀莲。",
        "王秀莲是 @王秀莲-常态 里的人，场景是 @周家堂屋-基础场景 里的周家堂屋",
        "中近景，50mm，微仰拍，桌前仰视主位圈椅，缓推，焦点在王秀莲的脸，白天日光从敞开的大门照进来，侧逆光",
        "王秀莲在画中，面朝画外的林春霞，看着林春霞，不看镜头。",
        "王秀莲坐直，扫视桌边的人",
        "王秀莲用普通话说：“今儿这饺子，是我亲手包的。”，口型同步",
        "王秀莲嘴角牵起一丝笑。",
        "现场声有铁锅热气声。",
        "环境底声是堂屋里安静。",
        "人物造型、服装和房间布局前后一致。声音只有对白和现场声，没有配乐和字幕。动作做完后自然停住。",
      ].join("\n")
    );
  });

  it("同一场戏的五镜放进一条，布景写一次，每句台词只出现一次", () => {
    const cards = units(undefined, true, false);
    expect(cards).toHaveLength(1);
    const [card] = cards;
    const text = card.prompt;
    expect(card.direction!.shots).toHaveLength(5);
    expect(text).toContain("共 5 镜，是同一场戏");
    for (let i = 1; i <= 5; i++) expect(text).toContain("镜头 " + i + "（约 ");
    expect(text.split("深棕老木八仙桌")).toHaveLength(2);
    expect(text.split("今儿这饺子，是我亲手包的。")).toHaveLength(2);
    expect(text.split("（@王秀莲-常态）")).toHaveLength(2);
    expect(text).toContain("只拍到王秀莲的右手，不拍脸");
    expect(text).toContain("切镜后人物左右和位置不变");
    const sent = compileVideoBoardCardPrompt(card, "muse2api");
    expect(sent.unresolved).toEqual([]);
    expect(museUnitPromptLimit(card)).toBe(1800);
    expect(sent.submissionPrompt.length).toBeLessThanOrEqual(1800);
    expect(museUnitMaxSeconds(card)).toBe(30);
    // 保存后重新核对，仍是同一条、同一段文字。
    const saved = JSON.parse(JSON.stringify(card)) as VideoBoardCard;
    expect(planMuseGeneration(saved)).toEqual(card.generationPlan);
    expect(compileVideoBoardCardPrompt(saved, "muse2api")).toEqual(sent);
  });

  it("作者在第 2 镜那一行 @ 一样东西，只有第 2 镜多一张图，别的字不变", () => {
    const [card] = units(undefined, true, false);
    const { text } = clipText(card.prompt);
    expect(clipText(writeClipText(card, { text }).prompt).text).toBe(text);
    const added = mentionClipAsset(card, {
      type: "image",
      name: "铁锅",
      title: "铁锅",
      kind: "prop",
      assetId: "pot",
      revisionId: "r",
      variantId: "pot",
      mediaId: "pot",
      contentHash: "pot",
      purpose: "主参考",
    });
    const pot = added.card.references.at(-1)!.id;
    const written = writeClipText(added.card, {
      text: text.replace(
        /^(镜头 2（.*)$/mu,
        (line) => line + "旁边是" + added.alias + "。"
      ),
    });
    expect(
      written.direction!.shots.map((s) => !!s.referenceIds?.includes(pot))
    ).toEqual([false, true, false, false, false]);
  });
  it("换连戏段、第三个人开口时分开，旧计划仍按原来的分法", () => {
    const split = (edit: (card: VideoBoardCard) => void) =>
      units(edit, true, false).map((c) => c.direction!.shots.length);
    expect(
      split((card) => {
        card.direction!.shots[2].stateBefore!.resetReason = "换到院子";
      })
    ).toEqual([2, 3]);
    expect(
      split((card) => {
        const shots = card.direction!.shots;
        const line = shots[3].continuityPlan!.dialogueLines![0];
        ["c1", "c2"].forEach((speakerId, i) => {
          const plan = shots[i + 1].continuityPlan!;
          plan.dialogue = "嗯。";
          plan.dialogueLines = [
            { ...line, id: "x" + i, speakerId, text: "嗯。" },
          ];
        });
      }).length
    ).toBe(2);
    const [card] = units(undefined, true, false);
    const old = {
      ...card,
      generationPlan: { ...card.generationPlan!, promptVersion: 4 as const },
    };
    expect(planMuseGeneration(old)!.tasks.length).toBe(5);
  });

  it("导演台改的站位、走位和加的路人都写进那一镜", () => {
    const edit = (card: VideoBoardCard) => {
      const [, second, , , fifth] = card.direction!.shots;
      second.performance =
        "走位：林春霞从桌角走到门口。画面里还有：路人1在画面左侧，门边，站着。" +
        (second.performance ?? "");
      fifth.stateBefore!.characters[0].position = "大门门槛外";
    };
    const [card] = units(edit, true, false);
    const shot = (n: number) =>
      card.prompt.split("\n").find((line) => line.startsWith("镜头 " + n))!;
    expect(shot(2)).toContain("林春霞从桌角走到门口");
    expect(shot(2)).toMatch(/画面里只有林春霞.*，还有路人1在画面左侧/u);
    expect(shot(5)).toContain("大门门槛外");
    expect(shot(4)).not.toContain("主位圈椅，坐直");
    expect(card.prompt).not.toMatch(/走位：|画面里还有：/u);
    expect(
      planMuseGeneration(JSON.parse(JSON.stringify(card)) as VideoBoardCard)
    ).toEqual(card.generationPlan);
    const single = units(edit)[1].prompt;
    expect(single).toContain("林春霞从桌角走到门口");
    expect(single).toMatch(/画面中只有林春霞.*，还有路人1/u);
  });
  it("开场画面只用第一镜的参考图", () => {
    const [card] = units(undefined, true, false);
    const config = {
      provider: "test",
      model: "test",
      protocol: "openai",
      apiKey: "test",
      baseUrl: "https://example.com",
    } as never;
    const frame = compileStartFrame(card, card.references, config);
    const names = frame.references.map(
      (r) => card.references.find((x) => x.mediaId === r.mediaId)!.id
    );
    expect(names.sort()).toEqual(
      [...card.direction!.shots[0].referenceIds!].sort()
    );
    expect(names.length).toBeLessThan(card.references.length);
  });

  it("字幕按每句台词落在哪一镜出现，改过字幕就不再用", () => {
    const [card] = units(undefined, true, false);
    const subtitleCues = takeSubtitleCues(card)!;
    const shots = card.direction!.shots;
    const before = shots.slice(0, 3).reduce((t, s) => t + s.seconds! * 1000, 0);
    expect(subtitleCues).toHaveLength(2);
    expect(subtitleCues[0].startMs).toBeGreaterThanOrEqual(before);
    const clip = { subtitleCues, startMs: 1000, endMs: 18000, speed: 1 };
    const text = subtitleCues.map((c) => c.text).join("");
    const windows = cueSubtitleWindows(text, clip)!;
    expect(windows[0].start).toBeCloseTo(
      (subtitleCues[0].startMs - 1000) / 1000
    );
    expect(windows.every((w, i) => !i || w.start >= windows[i - 1].end)).toBe(
      true
    );
    expect(cueSubtitleWindows("改过的字幕", clip)).toBeUndefined();
    expect(
      cueSubtitleWindows(text, { ...clip, audioUrl: "/voice.mp3" })
    ).toBeUndefined();
    expect(takeSubtitleCues(units()[3])).toBeUndefined();
  });
});
