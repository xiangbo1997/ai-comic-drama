import { resolveIdentity } from "./episode-identity";
import { museV2InputFromCard, museV2PilotScope } from "./muse-v2-card-adapter";
import { compileMuseV2 } from "./muse-v2-compiler";
import type { MuseV2DialogueLine, MuseV2Reference } from "./muse-v2-contract";
import { museShotAssessment } from "./muse-task-planner";
import {
  MUSE_MAX_SECONDS,
  MUSE_MIN_SECONDS,
  MUSE_VIDEO_MAX_REFERENCES,
} from "./muse2api-settings";
import type { VideoBoardCard } from "./video-board";
import type { VideoBoardShot } from "./video-board-direction";

// 只读派生计划。所有内部时码为毫秒，只有整段请求按通道要求向上取整。
function timing(
  shot: VideoBoardShot,
  lines: MuseV2DialogueLine[],
  directorMs: number,
  suggestedMs = 0
) {
  const p = shot.continuityPlan!;
  const assessment = museShotAssessment(shot);
  const question = lines.length === 1 && /[？?]$/u.test(lines[0].text);
  const reaction = Math.max(p.pauseMs ?? 0, question ? 900 : 350);
  let end = 0;
  const speech = lines.map((line) => {
    const units = line.text.match(/[\p{Script=Han}0-9]|[a-z]+/giu)?.length ?? 0;
    const pauses = line.text.match(/[，、,:：；;。！？!?…]/gu)?.length ?? 0;
    const rate = Math.min(p.speechRate ?? 3.8, 3.8);
    // 先给手部动作和起声留时间，导演原有的慢速窗口是下限。
    const lead = line.startMs ?? 0;
    const startMs = Math.max(
      end ? end + 180 : question ? 850 : 250,
      lead + (lead && p.action ? 400 : 0)
    );
    const length = Math.max(
      (line.endMs ?? 0) - lead,
      Math.ceil((units * 1000) / rate + pauses * 130),
      lines.length === 1
        ? Math.max(p.measuredSpeechMs ?? 0, suggestedMs - startMs - reaction)
        : 0
    );
    end = startMs + length;
    return { ...line, startMs, endMs: end };
  });
  const editMs = Math.max(
    directorMs,
    suggestedMs,
    end + reaction,
    assessment.requiredMs,
    (p.performanceMs ?? 0) + (p.pauseMs ?? 0)
  );
  const durationMs = Math.max(
    editMs,
    directorMs + (speech.length ? 450 : 500),
    end + reaction + (suggestedMs ? 0 : 350)
  );
  return { assessment, speech, editMs, durationMs };
}

function prepare(
  card: VideoBoardCard,
  scriptDialogueByShot: Record<string, MuseV2DialogueLine[]>,
  verifiedSheetMediaIds: ReadonlySet<string>
) {
  const input = museV2InputFromCard(card, {
    scriptDialogueByShot,
    verifiedSheetMediaIds,
  });
  if (!input || card.predecessorCardId || card.muse?.media.length)
    throw Error("请核对镜头来源和前后帧依赖");
  const adjusted = input.shots.map((s, i) => {
    const director = card.direction!.shots[i];
    const plan = director.continuityPlan;
    if (
      !scriptDialogueByShot[s.shotId] ||
      !plan ||
      plan.audioMode === "post_dub" ||
      !director.stateBefore ||
      !director.stateAfter
    )
      throw Error(s.shotId + " 缺少同期声原稿或导演状态");
    // 亲属称谓仅在动作主语唯一可解时展开，不碰剧本原话。
    for (const action of s.actions ?? []) {
      const text = action.text;
      if (!text) continue;
      const label = plan.cast
        .flatMap((c) => [c.name, ...c.aliases])
        .filter((x) => text.startsWith(x))
        .sort((a, b) => b.length - a.length)[0];
      const actor = label && resolveIdentity(label, plan.cast);
      if (actor && label) {
        action.actorId = actor.id;
        action.text = actor.name + text.slice(label.length);
      }
    }
    const t = timing(
      director,
      s.dialogue ?? [],
      s.directorDurationMs,
      s.requestedGenerationDurationMs
    );
    if (new Set(t.speech.map((l) => l.speakerId)).size > 1)
      throw Error(s.shotId + " 需要先确认多说话人拆分");
    // 摄影栏可能含旧导演时码和跨镜调度文。执行稿仅采纳独立机位、景别与运镜。
    if (s.camera) {
      s.camera.subject = undefined;
      if (
        /毫秒|开口|切至|承接|衔接|主轴|镜末/u.test(s.camera.composition ?? "")
      )
        s.camera.composition = undefined;
      if (director.composition?.includes("不切换到反打机位"))
        s.camera.movement = s.camera.movement?.replace("固定反打", "固定机位");
    }
    s.dialogue = t.speech;
    s.requestedGenerationDurationMs = t.durationMs;
    s.editDurationMs = t.editMs;
    return { director, ...t };
  });
  const result = compileMuseV2(input, { preview: true });
  if (!result.formalEligible || result.tasks.length !== adjusted.length) {
    const problem = result.checks.find((c) => c.status !== "PASS");
    throw Error(
      (problem?.shotId ?? card.title) +
        " " +
        (problem?.reason ?? "请先核对拆分方案")
    );
  }
  return result.tasks.map((task, i) => {
    const source = card.shotSources![i];
    const { director, ...t } = adjusted[i];
    const references = task.references.map((ref) => {
      const image = card.references.find(
        (r) =>
          director.referenceIds?.includes(r.id) &&
          r.mediaId === ref.mediaId &&
          r.assetId === ref.assetId &&
          r.contentHash === ref.contentHash &&
          r.revisionId === ref.revisionId
      );
      if (!image)
        throw Error(source.shotId + " 请核对" + ref.name + "的图片版本");
      return { ...ref, variantId: image.variantId };
    });
    if (
      !references.some((r) => r.purpose === "space") ||
      references.some((r) =>
        /主图待核|待补|待确认|待上传|内部审核|系统诊断|assetId|mediaId|@Image/iu.test(
          r.name
        )
      )
    )
      throw Error(source.shotId + " 请核对场景及素材名称");
    return { cardId: card.id, source, director, task, references, ...t };
  });
}

type Beat = ReturnType<typeof prepare>[number];
type ImageRef = MuseV2Reference & { variantId?: string };
function imageKey(r: ImageRef) {
  return JSON.stringify([
    r.assetId,
    r.revisionId,
    r.variantId,
    r.mediaId,
    r.contentHash,
  ]);
}
function manifest(beats: Beat[]) {
  const slots = new Map<
    string,
    { slot: number; purposes: ImageRef["purpose"][]; image: ImageRef }
  >();
  for (const beat of beats)
    for (const r of beat.references) {
      const key = imageKey(r);
      const found = slots.get(key);
      if (!found)
        slots.set(key, {
          slot: slots.size + 1,
          purposes: [r.purpose],
          image: r,
        });
      else if (!found.purposes.includes(r.purpose))
        found.purposes.push(r.purpose);
    }
  return [...slots.values()].map(({ image, ...slot }) => ({
    ...image,
    ...slot,
  }));
}
function continuous(left: Beat, right: Beat) {
  const a = left.director.stateAfter!,
    b = right.director.stateBefore!;
  if (
    !a.locationId ||
    a.locationId !== b.locationId ||
    !a.continuityGroupId ||
    a.continuityGroupId !== b.continuityGroupId ||
    !left.director.axis ||
    left.director.axis !== right.director.axis ||
    b.resetReason ||
    b.axisChangeReason ||
    left.source.endMs !== right.source.startMs ||
    left.source.revisionId !== right.source.revisionId ||
    left.source.sourceBasis !== right.source.sourceBasis ||
    left.assessment.camera === "high" ||
    right.assessment.camera === "high"
  )
    return false;
  // 机位切换会改变投影和视线。只比较真实空间锚点及同一实例的落点。
  for (const person of b.characters) {
    const before = a.characters.find((c) => c.name === person.name);
    if (
      before &&
      ((before.anchorId ?? before.position) !==
        (person.anchorId ?? person.position) ||
        before.characterId !== person.characterId)
    )
      return false;
  }
  return b.props.every((p) => {
    const prev = a.props.find(
      (x) => x.instanceId === p.instanceId || x.name === p.name
    );
    return (
      !prev ||
      (!!p.instanceId &&
        p.instanceId === prev.instanceId &&
        p.holder === prev.holder &&
        p.hand === prev.hand &&
        p.position === prev.position &&
        p.state === prev.state &&
        JSON.stringify(p.holders) === JSON.stringify(prev.holders))
    );
  });
}

// 跨镜延续且有交接或状态变化的道具需要实图。普通陈设只给文字说明。
function propNeeds(beats: Beat[]) {
  const needs = new Map<
    string,
    { name: string; shots: Set<string>; states: Set<string>; handover: boolean }
  >();
  for (const b of beats)
    for (const state of [b.director.stateBefore!, b.director.stateAfter!]) {
      for (const p of state.props) {
        const key = p.instanceId ?? p.name;
        const item = needs.get(key) ?? {
          name: p.name,
          shots: new Set<string>(),
          states: new Set<string>(),
          handover: false,
        };
        item.shots.add(b.source.shotId);
        item.states.add(
          JSON.stringify([p.holder, p.hand, p.position, p.state])
        );
        item.handover ||= !!p.handover;
        needs.set(key, item);
      }
    }
  return [...needs.entries()].flatMap(([instanceId, p]) => {
    const shots = beats
      .filter(
        (b) =>
          p.shots.has(b.source.shotId) &&
          !b.references.some((r) => r.purpose === "prop" && r.name === p.name)
      )
      .map((b) => b.source.shotId);
    const required = p.handover || (p.shots.size > 1 && p.states.size > 1);
    return shots.length ? [{ instanceId, name: p.name, shots, required }] : [];
  });
}

function seconds(beats: Beat[]) {
  return Math.max(
    MUSE_MIN_SECONDS,
    Math.ceil(beats.reduce((n, b) => n + b.durationMs, 0) / 1000)
  );
}
function score(beats: Beat[]) {
  if (
    seconds(beats) > MUSE_MAX_SECONDS ||
    manifest(beats).length > MUSE_VIDEO_MAX_REFERENCES
  )
    return -Infinity;
  if (beats.length === 1) return 0;
  const voice = beats.findIndex((b) => b.speech.length);
  if (
    beats.filter((b) => b.speech.length).length > 1 ||
    beats.filter((b) => b.task.mode === "D").length > 1
  )
    return -Infinity;
  const refs = new Map<string, string>();
  let value = 0;
  for (const [i, b] of beats.entries()) {
    for (const ref of b.references) {
      const role = ref.assetId + "/" + ref.purpose;
      if (refs.has(role) && refs.get(role) !== imageKey(ref)) return -Infinity;
      refs.set(role, imageKey(ref));
    }
    if (!i) continue;
    const prev = beats[i - 1];
    if (!continuous(prev, b)) return -Infinity;
    // 保留已设计的连续切点。发话前优先自己的道具动作，发话后优先听者的反应。
    if (prev.cardId === b.cardId) value += 5;
    if (i === voice) {
      const ownAction =
        prev.task.mode === "D" &&
        prev.director.continuityPlan?.visible[0] === b.speech[0].speakerName;
      value += ownAction ? 6 : 1;
    } else if (i === voice + 1 && voice >= 0)
      value += b.task.mode === "D" ? 0 : 3;
    else value += voice < 0 ? 1 : -2;
  }
  return value;
}

// 全场选择最自然的接点，防止贪心把下一位说话人的起手动作留给上一段。
function group(beats: Beat[]) {
  const best = [{ value: 0, groups: [] as Beat[][] }];
  for (let end = 1; end <= beats.length; end++) {
    let next = { value: -Infinity, groups: [] as Beat[][] };
    for (let i = end - 1; i >= 0; i--) {
      const trial = beats.slice(i, end);
      const value = best[i].value + score(trial);
      if (value > next.value)
        next = { value, groups: [...best[i].groups, trial] };
    }
    if (!Number.isFinite(next.value))
      throw Error(
        beats[end - 1].source.shotId + " 超过 Muse 时长或素材上限，请先拆分"
      );
    best.push(next);
  }
  return best[beats.length].groups;
}

export function compileMusePerformance(
  cards: readonly VideoBoardCard[],
  scriptDialogueByShot: Record<string, MuseV2DialogueLine[]>,
  verifiedSheetMediaIds: ReadonlySet<string>
) {
  if (
    museV2PilotScope(cards) !== "complete" ||
    cards.some(
      (c) =>
        c.aspectRatio !== cards[0].aspectRatio ||
        !c.shotSources?.length ||
        c.shotSources.some((s) => s.sceneId !== "1-1" || s.episodeId !== "1")
    )
  )
    throw Error("仅支持第 1 集 1-1 同一画幅的连续九镜");
  const beats = cards.flatMap((card) =>
    prepare(card, scriptDialogueByShot, verifiedSheetMediaIds)
  );
  const missingProps = propNeeds(beats);
  let generationMs = 0,
    editMs = 0;
  const segments = group(beats).map((batch) => {
    const references = manifest(batch);
    const slots = references
      .map(
        (r) =>
          "@Image" +
          r.slot +
          " " +
          r.name +
          (r.purposes.includes("costume")
            ? r.purposes.includes("identity")
              ? "（身份与服装）"
              : "（服装）"
            : "")
      )
      .join("，");
    const duration = seconds(batch);
    let cursor = 0;
    const shots = batch.map((b) => {
      const { task, source, director } = b;
      const startMs = cursor,
        editStartMs = editMs;
      cursor += b.durationMs;
      editMs += b.editMs;
      const speech = b.speech.map((l) => ({
        ...l,
        startMs: l.startMs + startMs,
        endMs: l.endMs + startMs,
      }));
      const { camera, soundEnding } = task.layers;
      let performance = task.layers.performance;
      // 切到新机位后，投影变化不指挥演员换位，保留原稿中的入镜和落镜信息。
      for (const person of director.stateBefore!.characters) {
        const after = director.stateAfter!.characters.find(
          (p) => p.name === person.name
        );
        if (
          person.screenSide &&
          after &&
          person.screenSide !== after.screenSide &&
          person.anchorId &&
          person.anchorId === after.anchorId &&
          !after.movementReason
        ) {
          const side = {
            left: "画左",
            right: "画右",
            center: "画中",
            out: "画外",
          }[person.screenSide];
          const suffix = "。 动作：";
          const split = performance.indexOf(suffix);
          if (split > 0)
            performance =
              performance
                .slice(0, split)
                .replace(person.name + "，" + side + "，", person.name + "，") +
              performance.slice(split);
        }
      }
      const prompt = [
        (startMs ? "切镜 " : "开镜 ") +
          startMs / 1000 +
          "–" +
          cursor / 1000 +
          " 秒，" +
          camera,
        ...speech.map(
          (l) => "对白 " + l.startMs / 1000 + "–" + l.endMs / 1000 + " 秒"
        ),
        performance,
        soundEnding,
      ].join("\n");
      for (const l of speech)
        if (
          prompt.split("“" + l.text + "”").length !== 2 ||
          l.endMs > startMs + b.editMs
        )
          throw Error(source.shotId + " 请核对台词和剪辑时间");
      return {
        shotId: source.shotId,
        mode: task.mode,
        director,
        directorStartMs: source.startMs,
        directorMs: task.directorDuration,
        startMs,
        generationStartMs: generationMs + startMs,
        durationMs: b.durationMs,
        editStartMs,
        editMs: b.editMs,
        speech,
        initialState: task.initialState,
        endingState: task.endingState,
        actualState: task.actualState,
        checks: [
          ...task.checks,
          ...missingProps
            .filter((p) => p.required && p.shots.includes(source.shotId))
            .map((p) => ({
              field: "prop_reference",
              status: "PENDING" as const,
              reason: p.name + "缺少已核准的连续性参考图",
            })),
        ],
        riskTags: task.riskTags,
        referenceSlots: references
          .filter((r) =>
            b.references.some((ref) => imageKey(ref) === imageKey(r))
          )
          .map((r) => r.slot),
        prompt,
      };
    });
    const voice = batch.findIndex((b) => b.speech.length);
    const reason =
      batch.length === 1
        ? "保留独立表演与停顿"
        : voice < 0
          ? "连续无声反应"
          : voice === 0
            ? "台词接听者反应，保留动作落点"
            : voice === batch.length - 1
              ? "先完成动作，再接对白"
              : "起手、发话和听者反应连续";
    const prompt = [
      "真人实拍，" +
        batch[0].task.layers.environment +
        "。保持同一轴线和空间方位，遵循切点，每句只说一次，不加字幕，不复刻分栏。",
      slots,
      ...shots.map((s) => s.prompt),
      duration * 1000 > cursor ? "余时保持末镜落点，不重复动作和台词。" : "",
    ]
      .filter(Boolean)
      .join("\n");
    generationMs += duration * 1000;
    return {
      taskId: "muse-v2.1/" + shots.map((s) => s.shotId).join("+"),
      seconds: duration,
      reason,
      references,
      shots,
      prompt,
    };
  });
  return {
    version: "muse-v2.1" as const,
    submissionAuthorized: false as const,
    missingProps,
    segments,
    generationMs,
    editMs,
    directorMs: beats.reduce((n, b) => n + b.task.directorDuration, 0),
  };
}
export type MusePerformancePreview = ReturnType<typeof compileMusePerformance>;
