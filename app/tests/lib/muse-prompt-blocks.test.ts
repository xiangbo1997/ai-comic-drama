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
  planMuseGeneration,
} from "@/lib/muse-task-planner";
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

function units(edit?: (card: VideoBoardCard) => void, staged = true) {
  const episode = dumplingEpisode();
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
  return museTaskCards(card, false, true);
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
});
