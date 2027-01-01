import { describe, expect, it } from "vitest";
import type { AssetSetMember } from "@/lib/assets/sets";
import {
  buildTimedEpisode,
  emptyTimedDocument,
  parseBoardTable,
  parseTraditionalScript,
  timedDefaults,
} from "@/lib/timed-storyboard";
import {
  storyboardSubtitle,
  storyboardVideoCards,
} from "@/lib/video-board-file";
import {
  linkMissingAssets,
  linkStoryboardFileAssets,
  speakersIn,
  videoBoardAssetRequests,
} from "@/lib/video-board-import-assets";
import { compileVideoBoardPrompt } from "@/lib/video-board-references";

function asset(
  kind: AssetSetMember["kind"],
  name: string,
  autoBind = true
): AssetSetMember {
  return {
    name,
    kind,
    assetId: "asset-" + name,
    revisionId: "r-" + name,
    definition: {},
    images: [
      {
        variantId: "v-" + name,
        variantName: "主图",
        mediaId: "m-" + name,
        contentHash: "hash-" + name,
        autoBind,
      },
    ],
  };
}
function fixture() {
  const boards = parseBoardTable(
    [
      "集,场次,场景,开始,结束,画面",
      "1,1,旧戏院,0,5,叶禾在门口停步。特写怀表，背景有纸杯。",
      "1,1,旧戏院,5,10,叶禾推开门。路人甲路过。",
    ].join("\n")
  );
  const scene = boards[0].scenes[0];
  scene.characters = ["叶禾", "路人甲", "陈叔"];
  scene.props = ["纸杯", "怀表"];
  scene.assetIds = ["恶意指定的另一个项目的图片"];
  scene.propAssets = [{ name: "怀表", assetId: "另一个资产" }];
  const cards = storyboardVideoCards(
    { ...emptyTimedDocument, boards },
    { duration: 5, aspectRatio: "9:16" }
  );
  const catalog = [
    asset("character", "叶禾"),
    asset("location", "旧戏院"),
    asset("prop", "怀表"),
    asset("prop", "纸杯"),
    asset("character", "路人甲"),
    asset("character", "陈叔"),
    asset("character", "怀表"),
  ];
  return { boards, cards, catalog };
}

describe("分镜导入关联已审素材", () => {
  it("同一客厅按原场景绑定，保留时段正文，电话对象及门外空间不会借用本镜特写", () => {
    const boards = parseBoardTable(
      [
        "集,场次,场景,开始,结束,画面",
        "1,1,旧宅客厅,0,5,叶禾拨通许师傅。",
        "1,2,旧宅客厅（午后）,5,10,叶禾收起手机。",
        "1,3,旧宅门外,10,15,特写旧宅门外的钥匙。",
      ].join("\n")
    );
    for (const scene of boards[0].scenes) scene.characters = ["叶禾", "许师傅"];
    const cards = storyboardVideoCards(
      { ...emptyTimedDocument, boards },
      { duration: 5, aspectRatio: "9:16" }
    );
    const catalog = [
      asset("character", "叶禾"),
      asset("character", "许师傅"),
      asset("location", "旧宅客厅（午后）"),
      asset("location", "旧宅客厅"),
      asset("location", "旧宅门外"),
    ];
    const linked = linkStoryboardFileAssets(boards, cards, catalog);
    expect(
      linked.cards.map((card) => card.references.map((ref) => ref.name))
    ).toEqual([["叶禾", "旧宅客厅"], ["叶禾", "旧宅客厅"], []]);
    expect(linked.cards[1].prompt).toContain("午后");
    expect(linked.warnings).toEqual([]);
  });

  it("文件和素材库仅有时段场景时保留该名称及参考图", () => {
    const { boards, catalog } = fixture();
    const location = "旧戏院（午后）";
    boards[0].scenes[0].location = location;
    const cards = storyboardVideoCards(
      { ...emptyTimedDocument, boards },
      { duration: 5, aspectRatio: "9:16" }
    );
    const available = [
      ...catalog.filter((item) => item.kind !== "location"),
      asset("location", location),
    ];
    const linked = linkStoryboardFileAssets(boards, cards, available);
    expect(
      videoBoardAssetRequests(boards).every((items) =>
        items.some((item) => item.name === location)
      )
    ).toBe(true);
    expect(
      linked.cards.every((card) =>
        card.references.some((ref) => ref.name === location)
      )
    ).toBe(true);
    expect(linked.warnings).toEqual([]);
  });

  it("导演稿按镜头复用片段内场景、角色和关键道具图，并按实际图号进入生成提示词", () => {
    const { boards, catalog } = fixture();
    const scene = boards[0].scenes[0];
    const [first, second] = scene.segments;
    first.endMs = second.endMs;
    first.shots.push(...second.shots);
    scene.segments = [first];
    for (const [index, shot] of first.shots.entries()) {
      shot.direction = {
        intent: "交代线索",
        focus: index ? "叶禾" : "怀表",
        framingReason: "特写",
        cameraPosition: "过肩",
        axisSide: "A",
        performance: "停下",
        cut: "抬眼",
        role: "detail",
        performanceMs: 1200,
        pauseMs: 100,
        characters: [{ name: "叶禾", framing: "画面左侧" }],
        props: index ? [] : ["怀表"],
      };
    }
    const cards = storyboardVideoCards(
      { ...emptyTimedDocument, boards },
      { duration: 10, aspectRatio: "9:16" }
    );
    const linked = linkStoryboardFileAssets(boards, cards, catalog).cards[0];
    const names = linked.direction?.shots.map((shot) =>
      shot.referenceIds?.map(
        (id) => linked.references.find((ref) => ref.id === id)?.name
      )
    );
    expect(names).toEqual([
      ["旧戏院", "叶禾", "怀表"],
      ["旧戏院", "叶禾"],
    ]);
    const compiled = compileVideoBoardPrompt(
      linked.prompt,
      linked.references,
      linked
    );
    expect(compiled.attachments).toHaveLength(3);
    const prop = compiled.referenceManifest.find((ref) => ref.name === "怀表");
    const lines = compiled.submissionPrompt
      .split("\n")
      .filter((line) => line.includes("本镜参考"));
    expect(lines[0]).toContain(`[图${prop!.slot}]`);
    expect(lines[1]).not.toContain(`[图${prop!.slot}]`);
    expect(lines[1]).toContain("机位：过肩");
    expect(lines[1]).toContain("角色站位与视线：叶禾 画面左侧");
  });

  it("按片段分配出镜人物、重复场景与特写道具，忽略背景物和文件资产编号", () => {
    const { boards, cards, catalog } = fixture();
    const linked = linkStoryboardFileAssets(boards, cards, catalog);
    expect(linked.warnings).toEqual([]);
    expect(
      linked.cards.map((card) => card.references.map((r) => r.mediaId))
    ).toEqual([
      ["m-叶禾", "m-怀表", "m-旧戏院"],
      ["m-叶禾", "m-旧戏院"],
    ]);
    expect(cards[0].references).toEqual([]);
    expect(linked.cards[0].prompt).toBe(cards[0].prompt);
    expect(linked.cards[0].references[1]).toMatchObject({
      kind: "prop",
      manual: true,
      assetId: "asset-怀表",
    });
    const compiled = compileVideoBoardPrompt(
      linked.cards[0].prompt,
      linked.cards[0].references
    );
    expect(compiled.submissionPrompt).toContain('道具参考："怀表"');
    expect(compiled.submissionPrompt).toContain('场景参考："旧戏院"');
  });
  it("缺图、同名、无审核回执或多个推荐版本均留待手动关联", () => {
    const { boards, cards } = fixture();
    const person = asset("character", "叶禾");
    const prop = asset("prop", "怀表");
    prop.images.push({ ...prop.images[0], mediaId: "m-怀表2" });
    const linked = linkStoryboardFileAssets(boards, cards, [
      person,
      { ...person, assetId: "other" },
      prop,
      asset("location", "旧戏院", false),
    ]);
    expect(linked.cards.flatMap((c) => c.references)).toEqual([]);
    expect(linked.warnings).toHaveLength(5);
    expect(linked.warnings[0]).toMatchObject({
      cardId: cards[0].id,
      name: "叶禾",
      message: expect.stringContaining("多个匹配"),
    });
    expect(linked.warnings[2].message).toContain("审核");
    expect(
      linkStoryboardFileAssets(boards, cards, []).warnings[0].message
    ).toContain("没有同类同名");
  });
  it("为尾帧预留名额，并按当前模型限制优先保留重复人物", () => {
    const { boards, cards, catalog } = fixture();
    cards[1].predecessorCardId = cards[0].id;
    const linked = linkStoryboardFileAssets(boards, cards, catalog, 1);
    expect(linked.cards[0].references.map((r) => r.name)).toEqual(["叶禾"]);
    expect(linked.cards[1].references).toEqual([]);
    expect(linked.warnings).toHaveLength(4);
    expect(linked.warnings.every((w) => w.message.includes("上限"))).toBe(true);
  });
  it("文件重复导入已有的图片不会再占一个位置，片段错位时停止", () => {
    const { boards, cards, catalog } = fixture();
    const once = linkStoryboardFileAssets(boards, cards, catalog);
    const twice = linkStoryboardFileAssets(boards, once.cards, catalog);
    expect(twice.cards).toEqual(once.cards);
    expect(() =>
      linkStoryboardFileAssets(boards, cards.slice(1), catalog)
    ).toThrow("制作段与片段数量不一致");
  });
});

describe("后补素材关联", () => {
  it("只补缺的素材，场景忽略时段，同名多份和已有图片都不动", () => {
    const { cards, catalog } = fixture();
    const missing = [
      { cardId: cards[0].id, kind: "character", name: "叶禾", message: "缺" },
      {
        cardId: cards[0].id,
        kind: "location",
        name: "夜 内 旧戏院",
        message: "缺",
      },
      { cardId: cards[1].id, kind: "character", name: "叶禾", message: "缺" },
      { cardId: cards[1].id, kind: "prop", name: "不存在", message: "缺" },
    ] as const;
    const first = linkMissingAssets(cards, [...missing], catalog);
    expect(first.added).toBe(3);
    expect(first.cards[0].references.map((ref) => ref.name)).toEqual([
      "叶禾",
      "旧戏院",
    ]);
    expect(first.cards[0].prompt).toBe(cards[0].prompt);
    const again = linkMissingAssets(first.cards, [...missing], catalog);
    expect(again.added).toBe(0);
    expect(again.cards[0]).toBe(first.cards[0]);
    const twice = [
      ...catalog,
      { ...asset("character", "叶禾"), assetId: "another" },
    ];
    expect(linkMissingAssets(cards, [missing[0]], twice).added).toBe(0);
  });
});

it("规则分镜的作者提醒和重复动作不进入视频提示词", () => {
  const board = buildTimedEpisode(
    parseTraditionalScript(
      "第1集\n1-1 夜 内 旧戏院\n出场人物：叶禾\n△叶禾推开门。\n叶禾：有人吗？"
    ).episodes[0],
    timedDefaults
  );
  const [card] = storyboardVideoCards(
    { ...emptyTimedDocument, boards: [board] },
    { duration: 5, aspectRatio: "9:16" }
  );
  expect(card.prompt.match(/叶禾推开门。/gu)?.length).toBeLessThanOrEqual(2);
  expect(card.prompt).toContain("固定机位");
  expect(card.prompt).not.toMatch(/待导演稿|变光须由|以本场起始状态|static/u);
});

it("采用视频时带入本卡原镜台词，正文删掉的不带", () => {
  const board = buildTimedEpisode(
    parseTraditionalScript(
      "第1集\n1-1 夜 内 旧戏院\n出场人物：叶禾、陈叔\n△叶禾推开门。\n叶禾：有人吗？\n陈叔（回头）：你来晚了。"
    ).episodes[0],
    timedDefaults
  );
  const document = { ...emptyTimedDocument, boards: [board] };
  const cards = storyboardVideoCards(document, {
    duration: 5,
    aspectRatio: "9:16",
  });
  const all = cards.map((card) => storyboardSubtitle(document, card));
  expect(all.join("\n")).toBe("有人吗？\n你来晚了。");
  expect(storyboardSubtitle(document, { ...cards[0], prompt: "只看门" })).toBe(
    ""
  );
});

it("找出一段里说话的人，没台词的路人不算", () => {
  const episode = buildTimedEpisode(
    parseTraditionalScript(
      "第一集\n1-1\n场景：店里\n△赵明推门进来，路人看了一眼。\n赵明：老板在吗？"
    ).episodes[0],
    timedDefaults
  );
  const scene = episode.scenes[0];
  const names = scene.segments.flatMap(({ id }) =>
    speakersIn(episode, scene.id, id).map(({ name }) => name)
  );
  expect([...new Set(names)]).toEqual(["赵明"]);
  expect(speakersIn(episode, scene.id, "没有这一段")).toEqual([]);
});
