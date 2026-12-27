// 仅离线复核第一集 P0.5 副本。只读取明确指定的归档和批注，不接数据库及视频服务。
import { createRequire } from "node:module";
import { readFileSync, writeFileSync } from "node:fs";
import { createHash } from "node:crypto";
import assert from "node:assert/strict";
const require = createRequire(import.meta.url);
const { videoBoardCardSchema } = require("../src/lib/video-board.ts");
const {
  reviewVideoBoardContinuity,
} = require("../src/lib/video-board-continuity.ts");
const { resolveIdentity } = require("../src/lib/episode-identity.ts");
const { timedSpeechDelivery } = require("../src/lib/timed-storyboard.ts");

const [file, notes, out] = process.argv.slice(2);
assert(file && notes && out, "请指定冻结 JSONL、独立修订 JSON、新报告路径");
const bytes = readFileSync(file);
const draft = JSON.parse(readFileSync(notes, "utf8"));
assert.equal(
  createHash("sha256").update(bytes).digest("hex"),
  draft.source.frozen_sha256
);
const { shots, cast, editorial_checks: manual } = draft;
assert.equal(draft.kind, "independent_director_revision");
assert.equal(shots.length, 77);
assert.equal(new Set(shots.map((x) => x.shot_id)).size, 77);
assert.equal(cast.length, 4);
assert.equal(new Set(cast.map((x) => x.id)).size, 4);
const keys = new Set(shots.map((x) => x.shot_id));
for (const item of manual) {
  assert(keys.has(item.shot_id) && ["PENDING", "FAIL"].includes(item.status));
  assert(item.evidence.length && item.evidence.every((id) => keys.has(id)));
}
const binding = new Map();
const records = new Map();
for (const line of bytes.toString().trim().split(/\r?\n/u)) {
  const { snapshot } = JSON.parse(line);
  assert.equal(snapshot.boardVersion, draft.source.board_version);
  const card = videoBoardCardSchema.parse(snapshot.card);
  if (records.has(card.id)) assert.deepEqual(records.get(card.id), card);
  records.set(card.id, card);
  for (const ref of card.references) {
    if (ref.kind !== "character" && ref.kind !== "location") continue;
    assert(ref.assetId);
    if (binding.has(ref.name)) assert.equal(binding.get(ref.name), ref.assetId);
    binding.set(ref.name, ref.assetId);
  }
}
assert.equal(records.size, 12);
for (const actor of cast) assert.equal(binding.get(actor.name), actor.id);
const resolve = (label) => resolveIdentity(label, cast);
assert.equal(resolve("嫂子").name, "孙丽");
const ordered = [...records.values()].sort(
  (a, b) => a.shotSources[0].startMs - b.shotSources[0].startMs
);
const codes = new Set(draft.props.map((p) => p.instanceId));
assert.equal(codes.size, draft.props.length);
function stateForApp(state, kind) {
  assert.equal(state.kind, "director_expected");
  assert.equal(state.boundary, kind);
  assert.equal(binding.get(state.background), state.locationId);
  assert.equal(
    new Set(state.props.map((p) => p.instanceId)).size,
    state.props.length
  );
  const characters = state.characters.map((c) => {
    assert.equal(resolve(c.name).id, c.characterId);
    return {
      ...c,
      gaze: c.gaze === "未入画" ? "待确认" : (c.gaze ?? "待确认"),
      pose: c.pose ?? "待确认",
      screenSide: c.screenSide ?? undefined,
      position: c.position ?? "待确认",
      facing: c.facing ?? "待确认",
    };
  });
  const props = state.props.map((p) => {
    assert(codes.has(p.instanceId));
    assert.equal(
      draft.props.find((d) => d.instanceId === p.instanceId).name,
      p.name
    );
    assert.equal(p.quantity, 1);
    for (const owner of [...(p.holders ?? []), ...p.contacts])
      assert.equal(resolve(owner.name).id, owner.characterId);
    const one = p.holders?.length === 1 ? p.holders[0] : undefined;
    if (p.holders?.length > 1) assert(p.holders.every((g) => g.hand));
    return {
      instanceId: p.instanceId,
      name: p.name,
      holder: one?.name ?? null,
      hand: one?.hand ?? (p.holders?.length === 0 ? "none" : "unknown"),
      holders: p.holders?.length > 1 ? p.holders : undefined,
      position: p.position ?? "待确认",
      state: p.state ?? "待确认",
      isOpen: p.isOpen ?? undefined,
    };
  });
  return { ...state, characters, props };
}
let index = 0,
  lines = 0,
  aliases = 0;
const changes = [];
const corrected = ordered.map((card, cIndex) => {
  const dir = card.direction;
  assert.equal(dir.shots.length, card.shotSources.length);
  const amended = dir.shots.map((original, j) => {
    const shot = shots[index],
      src = card.shotSources[j],
      a = shot.audio,
      e = shot.source_evidence;
    assert.deepEqual(shot.source, src);
    assert.equal(shot.card_id, card.id);
    assert.equal(shot.card_no, cIndex + 1);
    assert.equal(shot.shot_id, src.shotId);
    assert.equal(shot.previous_shot_id, shots[index - 1]?.shot_id ?? null);
    assert.equal(shot.next_shot_id, shots[index + 1]?.shot_id ?? null);
    assert.equal(src.startMs, shots[index - 1]?.source.endMs ?? 0);
    assert.equal(shot.observed_start_state, null);
    assert.equal(shot.observed_end_state, null);
    assert.deepEqual(shot.reference_ids, original.referenceIds);
    assert.equal(original.cues.audio.delivery, a.original_delivery);
    assert.equal(original.axis, shot.axis);
    assert.equal(original.blocking, e.staging);
    assert.equal(original.cut, e.cut);
    assert.equal(original.position, e.camera);
    assert.equal(original.performance, e.perform);
    assert.deepEqual(
      original.cues.acting?.map((x) => x.name + " · " + x.eye_direction) ?? [],
      e.eyes
    );
    for (const state of [shot.initial_state, shot.ending_state]) {
      assert(state.evidence.includes(shot.shot_id));
      for (const name of e.visible)
        assert(
          state.characters.some((v) => v.characterId === resolve(name)?.id)
        );
      for (const prop of e.prop_list.split("、").filter(Boolean))
        assert(state.props.some((v) => v.aliases.includes(prop)));
    }
    const piece = card.prompt.split(/镜头\s*\d+：\s*\n本镜资产：/u)[j + 1];
    assert(
      piece?.includes(e.frame) && piece.includes(e.continuity),
      shot.shot_id
    );
    assert(
      card.prompt.includes(e.card_header) &&
        card.prompt.includes(e.axis_description)
    );
    const speaker = a.original_label ?? undefined;
    const actor = speaker ? resolve(speaker) : null;
    assert.equal(actor?.id ?? null, a.speaker_id);
    assert.equal(actor?.name ?? null, a.speaker_name);
    assert(e.visible.every((v) => resolve(v)));
    if (a.text) {
      lines++;
      assert(actor && piece.includes(speaker + "：" + a.text), shot.shot_id);
      assert.equal(a.start_ms, original.cues.audio.speechStartMs);
      assert.equal(a.end_ms, original.cues.audio.speechEndMs);
      if (speaker === "嫂子") aliases++;
    } else assert.equal(speaker, undefined);
    const delivery = timedSpeechDelivery(
      speaker,
      a.text ?? undefined,
      e.visible,
      cast
    );
    assert.equal(delivery, a.delivery);
    if (delivery !== a.original_delivery) changes.push(src.shotId);
    const plan = {
      version: 1,
      cast,
      visible: e.visible,
      speaker,
      speakerId: actor?.id,
      dialogue: a.text ?? undefined,
      props: [
        ...new Set(
          [...shot.initial_state.props, ...shot.ending_state.props].map(
            (x) => x.name
          )
        ),
      ],
      action: e.action || e.frame,
      sourceLine: e.line,
      previousShotId: shot.previous_shot_id ?? undefined,
      locationId: shot.initial_state.locationId,
      continuityGroupId: shot.initial_state.continuityGroupId,
    };
    index++;
    return {
      ...original,
      cues: { ...original.cues, audio: { ...original.cues.audio, delivery } },
      continuityPlan: plan,
      stateBefore: stateForApp(shot.initial_state, "start"),
      stateAfter: stateForApp(shot.ending_state, "end"),
    };
  });
  return videoBoardCardSchema.parse({
    ...card,
    direction: { ...dir, shots: amended },
  });
});
assert.equal(index, 77);
assert.equal(lines, 32);
assert.equal(aliases, 4);
assert.deepEqual(changes, ["1-1/S4"]);
assert.equal(shots.at(-1).source.endMs, 220342);
// 四类语义单列。回放样本只有画内与静默，不能据此声称有真实画外音样本。
for (const [speaker, text, visible, expected] of [
  ["嫂子", "收到。", ["孙丽"], "onscreen"],
  ["嫂子（画外音）", "收到。", ["孙丽"], "offscreen"],
  ["旁白", "同日稍后。", ["孙丽"], "narration"],
  [undefined, undefined, ["孙丽"], "silent"],
])
  assert.equal(timedSpeechDelivery(speaker, text, visible, cast), expected);
const baseline = structuredClone(corrected);
for (const card of baseline) {
  card.direction.shots.forEach((shot, j) => {
    delete shot.stateBefore;
    delete shot.stateAfter;
    shot.cues.audio.delivery = records.get(card.id).direction.shots[
      j
    ].cues.audio.delivery;
  });
}
const mapped = reviewVideoBoardContinuity(baseline);
assert.deepEqual(
  mapped.filter((x) => x.status === "FAIL").map((x) => x.shotId),
  changes
);
const frozen = reviewVideoBoardContinuity(ordered);
assert(frozen.length === 77 && frozen.every((x) => x.status === "PENDING"));
const reports = reviewVideoBoardContinuity(corrected);
assert.equal(reports.length, 77);
assert(
  reports.some(
    (x) =>
      x.shotId === "1-5/S20" &&
      x.issues.some(
        (item) =>
          item.status === "FAIL" &&
          item.previousShotId === "1-5/S16" &&
          item.field === "props"
      )
  )
);
assert(
  !reports.some((x) =>
    x.issues.some((y) => ["speakerId", "speaker", "delivery"].includes(y.field))
  )
);
const rows = reports.map((review, i) => {
  const shot = shots[i];
  const missing = new Set();
  for (const state of [shot.initial_state, shot.ending_state]) {
    for (const actor of state.characters) {
      for (const [key, cn] of Object.entries({
        leftHand: "左手",
        rightHand: "右手",
        gaze: "视线",
        screenSide: "画面方位",
        pose: "姿势",
        position: "站位",
        facing: "朝向",
      })) {
        if (!actor[key] || actor[key] === "未入画")
          missing.add(actor.name + "·" + cn);
      }
    }
    for (const obj of state.props) {
      if (!obj.position) missing.add(obj.name + "·位置");
      if (!obj.state) missing.add(obj.name + "·状态");
      if (!obj.holders) missing.add(obj.name + "·持有人或放置状态");
      else if (obj.holders.some((h) => !h.hand))
        missing.add(obj.name + "·持物手");
      if (obj.isOpen === null) missing.add(obj.name + "·开合");
      if (obj.sheets === null) missing.add(obj.name + "·叠内张数");
    }
  }
  const notes = manual.filter((item) => item.shot_id === review.shotId);
  const app = corrected[shot.card_no - 1].direction.shots[review.shotIndex];
  return {
    shot_id: shot.shot_id,
    frozen: frozen[i].status,
    mapped: mapped[i].status,
    // 文本差异不自动判成穿帮。原检查的 FAIL 完整保留在门禁，任何缺项均不得放行。
    evidenceStatus: notes.some((n) => n.status === "FAIL")
      ? "FAIL"
      : review.status !== "PASS" || notes.length || missing.size
        ? "PENDING"
        : "PASS",
    blockingStatus:
      notes.some((n) => n.status === "FAIL") || review.status === "FAIL"
        ? "FAIL"
        : review.status === "PENDING" || notes.length || missing.size
          ? "PENDING"
          : "PASS",
    review,
    missing: [...missing],
    notes,
    projection: {
      continuityPlan: app.continuityPlan,
      stateBefore: app.stateBefore,
      stateAfter: app.stateAfter,
      audio: app.cues.audio,
    },
  };
});
// 复核绝不签发生成授权。新文件独占，不能写回原始冻结包或覆盖旧记录。
assert.equal(readFileSync(file).equals(bytes), true);
writeFileSync(
  out,
  JSON.stringify(
    { version: draft.version, lines, aliases, changes, rows },
    null,
    2
  ),
  { flag: "wx", mode: 0o600 }
);

// 可选输出项目可读的独立副本。原文、时序、锁定字段及屏幕文字均来自原分镜。
// 不在此处发布或保存到业务库，也不将候选视频状态混入分镜。
if (process.argv[5]) {
  const {
    timedDocumentSchema,
    validateStoryboardDocument,
  } = require("../src/lib/timed-storyboard.ts");
  const {
    reviewTimedContinuity,
  } = require("../src/lib/video-board-continuity.ts");
  const {
    portableTimedDocument,
    downloadableTimedDocument,
  } = require("../src/lib/timed-storyboard-file.ts");
  const original = JSON.parse(readFileSync(process.argv[5], "utf8"));
  const document = timedDocumentSchema.parse(original);
  assert.equal(document.boards.length, 1);
  assert.equal(document.screenplay?.revisionId, shots[0].source.revisionId);
  assert.equal(document.screenplay.revisionNumber, draft.source.script_draft);
  const board = document.boards[0];
  document.filename =
    board.title + " · " + draft.version + " 连戏复核（独立稿）";
  const sequence = board.scenes.flatMap((s) =>
    s.segments.flatMap((g) => g.shots)
  );
  assert.equal(sequence.length, shots.length);
  const warnings = [
    "独立复核稿，保留原分镜第2版。只记录导演预期，实拍结果未核。未处理的卡头及手部问题不得自动继承。",
  ];
  for (const [i, shot] of sequence.entries()) {
    const mark = shots[i],
      r = rows[i],
      patch = r.projection;
    assert.equal(shot.id, r.shot_id);
    assert.equal(shot.startMs, mark.source.startMs);
    assert.equal(shot.endMs, mark.source.endMs);
    assert.equal(shot.visual, mark.source_evidence.frame);
    assert.equal(shot.continuity, mark.source_evidence.continuity);
    assert.equal(shot.direction.audio.delivery, mark.audio.original_delivery);
    assert.equal(shot.dialogue || null, mark.audio.text);
    assert.equal(shot.speaker || null, mark.audio.original_label);
    assert.equal(shot.sourceLine, mark.source_evidence.line);
    assert(!shot.stateBefore && !shot.stateAfter);
    shot.castIdentities = cast;
    if (mark.audio.speaker_id) shot.speakerId = mark.audio.speaker_id;
    shot.direction.audio.delivery = mark.audio.delivery;
    shot.stateBefore = patch.stateBefore;
    shot.stateAfter = patch.stateAfter;
    // 原稿同一实物有多种称谓。只在新副本的道具清单统一用名，编号来自本集登记。
    for (const name of shot.direction.props) {
      const prop = draft.props.find((p) => p.aliases.includes(name));
      assert(prop);
      assert(
        !shot.evidenceLayers?.some((l) => l.prop === name && name !== prop.name)
      );
    }
    shot.direction.props = shot.direction.props.map(
      (name) => draft.props.find((p) => p.aliases.includes(name)).name
    );
    const hands = mark.initial_state.characters.map((actor, index) => {
      const end = mark.ending_state.characters[index];
      assert.equal(actor.characterId, end.characterId);
      const span = (a, b) =>
        a === b ? (a ?? "待核") : (a ?? "待核") + "→" + (b ?? "待核");
      return (
        actor.name +
        " 左手" +
        span(actor.leftHand, end.leftHand) +
        "，右手" +
        span(actor.rightHand, end.rightHand)
      );
    });
    warnings.push(
      [
        shot.id,
        ...r.notes.map((n) => n.status + " " + n.message),
        ...hands,
      ].join(" · ")
    );
  }
  board.warnings.push(...warnings);
  const parsed = timedDocumentSchema.parse(document);
  validateStoryboardDocument(parsed);
  const portable = portableTimedDocument(parsed);
  const review = reviewTimedContinuity(portable.boards[0]);
  assert.equal(review.length, 77);
  assert(
    !review.some((r) =>
      r.issues.some((d) =>
        ["speakerId", "delivery", "speaker"].includes(d.field)
      )
    )
  );
  assert(
    new Set(review.filter((r) => r.status !== "PASS").map((r) => r.cardId))
      .size === 12
  );
  assert.equal(parsed.source, original.source);
  assert.deepEqual(parsed.screenplay, original.screenplay);
  const exportData = downloadableTimedDocument(parsed);
  validateStoryboardDocument(exportData);
  for (const [suffix, content] of [
    [".workspace.json", parsed],
    [".document.json", exportData],
    [".check.json", review],
  ]) {
    writeFileSync(out + suffix, JSON.stringify(content), {
      flag: "wx",
      mode: 0o600,
    });
  }
}
