// 只读回放。仅加载纯函数和仓库测试样本，不读环境配置，不访问订单、数据库或模型。
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
const require = createRequire(import.meta.url);
const { pilot } = require("../tests/fixtures/muse-performance.ts");
const { compileMusePerformance } = require("../src/lib/muse-performance.ts");
const {
  reviewVideoBoardContinuity,
  continuityBlockers,
} = require("../src/lib/video-board-continuity.ts");
const { timedDocumentSchema } = require("../src/lib/timed-storyboard.ts");
const { emptyVideoBoardDocument } = require("../src/lib/video-board.ts");
const { storyboardVideoCards } = require("../src/lib/video-board-file.ts");

function preview() {
  const { cards, lines, sheet } = pilot();
  const original = structuredClone(cards);
  const plan = compileMusePerformance(cards, lines, sheet);
  assert.deepEqual(cards, original);
  assert.equal(plan.submissionAuthorized, false);
  const shots = plan.segments.flatMap((segment) => segment.shots);
  assert.deepEqual(
    shots.map((s) => s.shotId),
    Object.keys(lines)
  );
  assert(shots.every((s) => s.actualState == null));
  return {
    version: plan.version,
    directorMs: plan.directorMs,
    generationMs: plan.generationMs,
    editMs: plan.editMs,
    submissionAuthorized: plan.submissionAuthorized,
    segments: plan.segments.map((s) => ({
      shots: s.shots.map((shot) => shot.shotId),
      seconds: s.seconds,
      characters: [...s.prompt].length,
      references: s.references.length,
    })),
  };
}

// 构造四组只相差视线、前镜来源的输入，观察两项同时缺失能否误过预检。
function probe(missingGaze, missingPrevious) {
  const card = pilot().cards[0];
  const shot = card.direction.shots[0];
  shot.continuityPlan.props = [];
  shot.cues.audio.delivery = "onscreen";
  for (const state of [shot.stateBefore, shot.stateAfter]) {
    state.props = [];
    Object.assign(state.characters[0], {
      anchorId: "bed",
      pose: "站立",
      facing: "门口",
    });
  }
  if (missingGaze) delete shot.stateBefore.characters[0].gaze;
  if (missingPrevious) shot.continuityPlan.previousShotId = "missing";
  const original = structuredClone(card);
  const [review] = reviewVideoBoardContinuity([card]);
  const blocked = continuityBlockers([card]).has(card.id);
  assert.deepEqual(card, original);
  return {
    missingGaze,
    missingPrevious,
    fields: review.issues.map((issue) => issue.field),
    blocked,
  };
}

function archive(path) {
  const document = timedDocumentSchema.safeParse(
    JSON.parse(readFileSync(path, "utf8"))
  );
  assert(document.success, "请指定完整的分镜文档 JSON");
  const cards = storyboardVideoCards(
    document.data,
    emptyVideoBoardDocument().defaults
  );
  const shots = reviewVideoBoardContinuity(cards);
  const lengths = cards.flatMap((c) =>
    c.shotSources.map((s) => s.endMs - s.startMs)
  );
  assert.equal(lengths.length, shots.length);
  return {
    cards: cards.length,
    shots: shots.length,
    durationMs: lengths.reduce((a, b) => a + b, 0),
    under4s: lengths.filter((ms) => ms < 4000).length,
    pass: shots.filter((s) => s.status === "PASS").length,
    pending: shots.filter((s) => s.status === "PENDING").length,
    fail: shots.filter((s) => s.status === "FAIL").length,
    blockedCards: continuityBlockers(cards).size,
  };
}

const args = process.argv.slice(2);
const files = args.filter((arg) => arg !== "--strict");
assert(
  files.length <= 1 && !files[0]?.startsWith("-"),
  "用法：[--strict] [分镜.json]"
);
const cases = [false, true].flatMap((previous) =>
  [false, true].map((gaze) => probe(gaze, previous))
);
const safe = cases.every((c) =>
  c.missingPrevious ? c.blocked : c.missingGaze || !c.blocked
);
console.log(
  JSON.stringify(
    {
      preview: preview(),
      continuity: { cases, predecessorGuardPassed: safe },
      ...(files.length && { archive: archive(files[0]) }),
    },
    null,
    2
  )
);
if (!safe) {
  console.error("前镜来源检查异常。请对照正常镜、仅缺前镜和同时缺视线的结果。");
  if (args.includes("--strict")) process.exitCode = 1;
}
