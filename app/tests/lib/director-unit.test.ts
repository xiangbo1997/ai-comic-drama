import { expect, it } from "vitest";
import { pilot } from "../fixtures/muse-performance";
import { museTaskCards } from "@/lib/muse-task-planner";
import { prepareDirectorCard } from "@/lib/director-preparation";

it("新拍摄单元不混入镜号和毫秒，不改对白和来源", () => {
  const { cards } = pilot();
  const original = structuredClone(cards[0]);
  const [unit] = museTaskCards(prepareDirectorCard(cards[0]).card, false, true);
  expect(unit.generationPlan?.shootingUnit).toBe(true);
  expect(unit.prompt).not.toMatch(/968|毫秒|承接S|切镜|拼接/);
  expect(unit.prompt).toContain("哥，妈手术费三万，你去交吧。");
  expect(unit.shotSources).toEqual(cards[0].shotSources);
  expect(cards[0]).toEqual(original);
  expect(unit.duration).toBeGreaterThanOrEqual(4);
  expect(unit.duration).toBeLessThanOrEqual(10);
  expect(unit.prompt.length).toBeLessThanOrEqual(400);
});
it("不同机位连着拍成一条，换地点就分开，超长镜不静默截短", () => {
  const { cards } = pilot();
  const card = cards[0];
  card.title = "病房";
  card.direction!.shots.push({
    ...cards[1].direction!.shots[0],
    position: "另一侧",
  });
  card.shotSources!.push(cards[1].shotSources![0]);
  expect(museTaskCards(card, false, true)).toHaveLength(1);
  expect(museTaskCards(card, true, true)).toHaveLength(2);
  const moved = structuredClone(card);
  moved.direction!.shots[1].stateBefore!.resetReason = "换到走廊";
  expect(museTaskCards(moved, false, true)).toHaveLength(2);
  card.direction!.shots[0].seconds = 13;
  expect(() => museTaskCards(card, false, true)).toThrow(/拆分/);
});
it("为起画图保留首槽，普通图片顺序、对白与冻结复算一致", async () => {
  const { compileVideoBoardCardPrompt } =
    await import("@/lib/video-board-shot-mentions");
  const card = pilot().cards[0];
  card.references.forEach((r, i) => (r.alias = "@参考-" + i));
  const [unit] = museTaskCards(prepareDirectorCard(card).card, false, true);
  const compiled = compileVideoBoardCardPrompt(unit, "muse2api");
  expect(compiled.referenceManifest.map((r) => r.slot)).toEqual([2, 3]);
  expect(compiled.submissionPrompt).toMatch(/^从 @Image1/);
  expect(compiled.submissionPrompt).toContain("@Image2");
  expect(
    compileVideoBoardCardPrompt(JSON.parse(JSON.stringify(unit)), "muse2api")
  ).toEqual(compiled);
});
it("超长单人台词沿自然停顿拆分，保留原句、原镜和接续", () => {
  const card = pilot().cards[0];
  const source = card.shotSources![0];
  source.shotId = "2-1/S1";
  source.sceneId = "2-1";
  source.endMs = 14000;
  const shot = card.direction!.shots[0];
  shot.seconds = 14;
  shot.cues!.audio!.speechEndMs = 13600;
  const original =
    "路这么远，你一个人过来的吗？我在车站等了你半天，还是没看到你。";
  shot.continuityPlan!.dialogue = original;
  const units = museTaskCards(card, false, true);
  expect(units.length).toBeGreaterThan(1);
  expect(
    units.map((u) => u.direction!.shots[0].continuityPlan!.dialogue).join("")
  ).toBe(original);
  expect(
    units.every(
      (u) =>
        u.duration >= 4 &&
        u.duration <= 10 &&
        u.shotSources![0].originalShotId === source.shotId
    )
  ).toBe(true);
  expect(units[1].predecessorCardId).toBe(units[0].id);
  expect(units.at(-1)!.shotSources![0].endMs).toBe(14000);
});
it("首场九镜在真实执行编译器核对原句、定妆、时长与起画槽位", async () => {
  const { compileVideoBoardCardPrompt } =
    await import("@/lib/video-board-shot-mentions");
  const { compilePilotExecution } = await import("@/lib/muse-v2-execution");
  const { museV2PilotScope } = await import("@/lib/muse-v2-card-adapter");
  const { cards, lines, sheet } = pilot();
  const units = cards.flatMap((c, i) => {
    c.id = "unit-" + i;
    c.references.forEach((ref, j) => (ref.alias = "@参考-" + j));
    return museTaskCards(prepareDirectorCard(c).card, false, true);
  });
  expect(museV2PilotScope(units)).toBe("complete");
  for (const c of units) {
    const compiled = compileVideoBoardCardPrompt(c, "muse2api");
    const run = compilePilotExecution(c, compiled, {
      scriptDialogueByShot: lines,
      sheetMediaIds: [...sheet],
    });
    expect(
      run.result?.formalEligible,
      JSON.stringify(run.result?.checks.filter((c) => c.status !== "PASS"))
    ).toBe(true);
    expect(run.seconds).toBeLessThanOrEqual(10);
    expect(run.submissionPrompt!.length).toBeLessThanOrEqual(400);
    expect(run.submissionPrompt).toContain("@Image1");
    for (const s of c.shotSources!)
      for (const l of lines[s.shotId])
        expect(run.submissionPrompt!.split(l.text)).toHaveLength(2);
  }
});
it("自动剪辑保留整句原声和字幕，只裁无交接的短反应镜", async () => {
  const { directorEdit } = await import("@/lib/director-edit");
  const { cards } = pilot();
  const talk = museTaskCards(cards[0], false, true)[0];
  expect(directorEdit(talk, 5200)).toEqual({
    endMs: 5200,
    dialogue: "哥，妈手术费三万，你去交吧。",
    narration: null,
  });
  const reaction = museTaskCards(cards[1], false, true)[0];
  expect(directorEdit(reaction, 4000).endMs).toBe(4000);
  reaction.direction!.shots[0].continuityPlan!.props = [];
  expect(directorEdit(reaction, 4000).endMs).toBe(1550);
  reaction.shotSources![0].locked = true;
  expect(directorEdit(reaction, 4000).endMs).toBe(4000);
});

it("单据照录原文，入时间线后按位置、裁剪和变速生成后期图层", async () => {
  const { directorEdit } = await import("@/lib/director-edit");
  const { evidenceEvents } =
    await import("@/services/video-synthesis/ass/evidence");
  const { cards } = pilot();
  const card = cards[0];
  const plan = card.direction!.shots[0].continuityPlan!;
  const text = "手术费 30000 元";
  const layer = {
    prop: "缴费单",
    assetId: "bill",
    sourceLine: 2,
    text,
    x: 0.1,
    y: 0.2,
    width: 0.4,
    height: 0.2,
    startMs: 500,
    endMs: 2500,
  };
  plan.postText = [text];
  plan.evidenceLayers = [layer];
  plan.visual = "缴费单上写着" + text;
  const unit = museTaskCards(card, false, true)[0];
  expect(unit.prompt).not.toContain(text);
  expect(unit.prompt).toContain("无字");
  const edit = directorEdit(unit, 5000);
  expect(edit.evidenceLayers).toEqual([layer]);
  const events = evidenceEvents(
    edit.evidenceLayers!,
    { startMs: 1000, endMs: 4000, speed: 2 },
    3,
    1.5,
    1000,
    1000
  );
  expect(events).toHaveLength(1);
  expect(events[0]).toContain("0:00:03.00,0:00:03.75");
  expect(events[0]).toContain("\\pos(300,300)");
  expect(events[0]).toContain(text);
  expect(
    evidenceEvents(
      [layer],
      { startMs: 3000, endMs: 4000, speed: 1 },
      0,
      1,
      1000,
      1000
    )
  ).toEqual([]);
  expect(() =>
    evidenceEvents(
      [{ ...layer, x: 0.8 }],
      { startMs: 0, endMs: 4000, speed: 1 },
      0,
      4,
      1000,
      1000
    )
  ).toThrow(/范围/);
  const raw = evidenceEvents(
    [{ ...layer, text: "{\\pos(0,0)}\rDialogue: 1" }],
    { startMs: 0, endMs: 4000, speed: 1 },
    0,
    4,
    1000,
    1000
  );
  expect(raw[0]).not.toContain("{\\pos(0,0)}");
  expect(raw[0]).not.toMatch(/[\r\n]/);
});
