import type { VideoBoardCard } from "./video-board";
import type { VideoBoardShot } from "./video-board-direction";
import type { TimedDirectionState } from "./timed-storyboard-direction";
import { resolveIdentity } from "./episode-identity";
import { museShotAssessment, museShotLines } from "./muse-task-planner";
import {
  reviewVideoBoardContinuity,
  type ContinuityReview,
} from "./video-board-continuity";

type Issue = (
  field: string,
  reason: string,
  status?: "PENDING" | "FAIL"
) => void;
type Edge = {
  from: string;
  to: string;
  inherit: string[];
  tail_required: boolean;
  allowed_changes: string[];
};

function unique(ids: (string | null | undefined)[]) {
  return [...new Set(ids.filter((id): id is string => !!id?.trim()))];
}

function imageIds(
  card: VideoBoardCard,
  shot: VideoBoardShot,
  location: string | null,
  visible: string[],
  issue: Issue
) {
  const plan = shot.continuityPlan;
  const matched = new Set<string>();
  const ids: string[] = [];
  // 引用是卡片局部编号。仅向下游交付能在本镜绑定表里反查到的真实图片媒体编号。
  for (const id of unique(shot.referenceIds ?? [])) {
    const ref = card.references.find((entry) => entry.id === id);
    if (ref?.type !== "image" || !ref.mediaId) {
      issue(
        "reference_image_ids",
        "本镜图片引用缺失或未绑定图片媒体，请在画板重新选图。"
      );
      continue;
    }
    if (ref.kind === "character") {
      const person = resolveIdentity(ref.name, plan?.cast ?? []);
      if (!person || !ref.assetId || !visible.includes(person.id)) {
        issue("reference_image_ids", ref.name + " 需核对出镜名单和人物档案。");
        continue;
      }
      if (person.id !== ref.assetId) {
        issue(
          "reference_image_ids",
          ref.name + " 的身份参考与档案不符。",
          "FAIL"
        );
        continue;
      }
    }
    if (ref.kind === "location" && location && ref.assetId !== location) {
      issue(
        "reference_image_ids",
        "场景图片与本镜地点不符，请核对版本。",
        ref.assetId ? "FAIL" : "PENDING"
      );
      continue;
    }
    if (ref.assetId && ref.kind) matched.add(ref.kind + ":" + ref.assetId);
    ids.push(ref.mediaId);
  }
  for (const id of visible)
    if (!matched.has("character:" + id))
      issue(
        "reference_image_ids",
        (plan?.cast.find((actor) => actor.id === id)?.name ?? id) +
          " 缺身份参考图，请从本剧人物档案补齐。"
      );
  if (location && !matched.has("location:" + location))
    issue("reference_image_ids", "请绑定本镜地点的空间参考图。");
  return unique(ids);
}

function dialogueFor(shot: VideoBoardShot, id: string | null, issue: Issue) {
  const plan = shot.continuityPlan;
  const lines = museShotLines(shot, id ?? "");
  const audio = shot.cues?.audio;
  const legacy = !plan?.dialogueLines?.length;
  // 旧稿的时间窗只认导演原始声画标记。编排器给出的估时不能充当原稿行号和时间证据。
  if (legacy && plan?.dialogue) {
    if (!plan.sourceLine || !id)
      issue("dialogue", "旧对白缺原稿行号或镜号，请回查剧本。");
    if (!plan.speakerId)
      issue("speaker_id", "旧对白缺唯一说话人人物编号，请回查人物档案。");
    if (
      !audio ||
      audio.delivery === "silent" ||
      audio.speechStartMs == null ||
      audio.speechEndMs == null
    )
      issue("dialogue", "旧对白缺少声源或完整发声窗口，请在导演稿逐句核对。");
  }
  return lines.map((line) => {
    const start = legacy ? audio?.speechStartMs : line.startMs;
    const end = legacy ? audio?.speechEndMs : line.endMs;
    const delivery = legacy
      ? audio?.delivery === "silent"
        ? null
        : audio?.delivery
      : line.delivery;
    return {
      line_id: legacy && (!id || !plan?.sourceLine) ? null : line.id,
      source_line: legacy ? (plan?.sourceLine ?? null) : line.sourceLine,
      original_label: legacy ? (plan?.speaker ?? null) : line.originalLabel,
      text: line.text,
      speaker_id: line.speakerId ?? null,
      delivery: delivery ?? null,
      lip_sync: !delivery ? null : line.lipSync,
      listener_ids: legacy && !line.speakerId ? [] : [...line.listenerIds],
      voice_ref_id: line.voiceRefId ?? null,
      span:
        start == null || end == null ? null : { start_ms: start, end_ms: end },
    };
  });
}

function packet(card: VideoBoardCard, review: ContinuityReview) {
  const index = review.shotIndex;
  const shot = card.direction?.shots[index] ?? {};
  const plan = shot.continuityPlan;
  const source = card.shotSources?.[index];
  const id = source?.shotId ?? null;
  const evidence = (field: string) => [
    {
      source: "director" as const,
      ref: id ?? card.id,
      field,
      card_id: card.id,
      card_version: card.version ?? null,
      segment_id: source?.segmentId ?? null,
      script_revision_id: source?.revisionId ?? null,
      source_hash: source?.sourceBasis ?? null,
    },
  ];
  const checks = review.issues.map(
    ({ status, field, message, previousShotId }) => ({
      shot_id: id,
      previous_shot_id: previousShotId,
      field,
      status,
      reason: message,
      evidence: evidence(field),
    })
  );
  const issue: Issue = (field, reason, status = "PENDING") => {
    if (!checks.some((item) => item.field === field && item.reason === reason))
      checks.push({
        shot_id: id,
        previous_shot_id: undefined,
        field,
        status,
        reason,
        evidence: evidence(field),
      });
  };
  const identity = (name: string) =>
    resolveIdentity(name, plan?.cast ?? [])?.id ?? null;
  const expected = (
    boundary: "start" | "end",
    frame?: TimedDirectionState,
    outside?: TimedDirectionState
  ) => {
    const state = frame ?? outside;
    if (!state) return null;
    const field = boundary === "start" ? "stateBefore" : "stateAfter";
    const characters = [frame, outside]
      .flatMap((s) => s?.characters ?? [])
      .map((person) => {
        const actor = person.characterId ?? identity(person.name);
        const appearance = plan?.characterReferences?.find(
          (ref) => ref.characterId === actor
        );
        const costume = person.costumeId ?? appearance?.costumeId ?? null;
        if (!costume || !person.lookRevisionId)
          issue(field, person.name + " 需补造型版本与同场服装。");
        if (person.leftHand == null || person.rightHand == null)
          issue(field, person.name + " 需分别注明双手状态，未记录不等于空手。");
        return {
          character_id: actor,
          name: person.name,
          look_revision_id: person.lookRevisionId ?? null,
          costume_id: costume,
          anchor_id: person.anchorId ?? null,
          position: person.position,
          screen: person.screenSide ?? null,
          facing: person.facing,
          gaze: person.gaze,
          gaze_target: person.gazeTarget ?? null,
          pose: person.pose,
          left_hand: Array.isArray(person.leftHand)
            ? [...person.leftHand]
            : (person.leftHand ?? null),
          right_hand: Array.isArray(person.rightHand)
            ? [...person.rightHand]
            : (person.rightHand ?? null),
        };
      });
    const props = [frame, outside]
      .flatMap((s) => s?.props ?? [])
      .map((prop) => {
        const grips =
          prop.holders ??
          (prop.hand === "none"
            ? []
            : prop.holder
              ? [{ name: prop.holder, hand: prop.hand }]
              : null);
        const holders =
          grips?.map(({ name, hand }) => ({
            character_id: identity(name),
            hand: hand === "unknown" ? null : (hand ?? null),
          })) ?? null;
        return {
          instance_id: prop.instanceId ?? null,
          name: prop.name,
          holders,
          contacts: null,
          phase: !holders
            ? null
            : holders.length > 1
              ? "shared"
              : holders.length
                ? "held"
                : "placed",
          position: prop.position,
          orientation: prop.orientation ?? null,
          open: prop.isOpen ?? null,
          state: prop.state,
          in_use: prop.inUse ?? null,
          handover: prop.handover ?? null,
        };
      });
    return {
      kind: "director_expected" as const,
      boundary,
      state: {
        location_id: state.locationId ?? null,
        continuity_group_id: state.continuityGroupId ?? null,
        layout_revision_id: null,
        characters,
        props,
        background: state.background,
        light: state.light,
      },
      evidence: evidence(field),
    };
  };
  const before = expected("start", shot.stateBefore, plan?.offscreenBefore);
  const after = expected("end", shot.stateAfter, plan?.offscreenAfter);
  const location =
    plan?.locationId ??
    before?.state.location_id ??
    after?.state.location_id ??
    null;
  const visible = unique(
    (plan?.visible ?? []).map((name) => {
      const id = identity(name);
      if (!id)
        issue("character_ids", name + " 没有唯一人物编号，请回查人物档案。");
      return id;
    })
  );
  const images = imageIds(card, shot, location, visible, issue);
  const dialogue = dialogueFor(shot, id, issue);
  const speakers = unique(dialogue.map((line) => line.speaker_id));
  if (plan?.speaker && !speakers.length && dialogue.length)
    issue("speaker_id", "说话人称谓没有唯一人物编号，请回查人物档案。");
  const propIds = unique(
    [before, after].flatMap(
      (s) => s?.state.props.map((prop) => prop.instance_id) ?? []
    )
  );
  for (const name of plan?.props ?? []) {
    const prop = [before, after]
      .flatMap((state) => state?.state.props ?? [])
      .find((entry) => entry.name === name);
    if (!prop?.instance_id)
      issue("prop_ids", name + " 缺少唯一实物编号，请回查道具资产。");
  }
  const declared =
    shot.seconds == null ? null : Math.round(shot.seconds * 1000);
  const duration = source ? source.endMs - source.startMs : declared;
  const assessment = museShotAssessment(
    duration ? { ...shot, seconds: duration / 1000 } : shot
  );
  for (const line of dialogue) {
    if (
      line.span &&
      (line.span.end_ms <= line.span.start_ms ||
        (duration && line.span.end_ms > duration))
    )
      issue("dialogue", "对白时间窗超出原镜时长，请核对发声切点。", "FAIL");
    const voice = line.voice_ref_id;
    if (!voice) continue;
    const ref = card.references.find(
      (entry) =>
        entry.type === "voice" &&
        (entry.id === voice || entry.voiceId === voice)
    );
    const audio = card.muse?.media.find(
      (entry) => entry.kind === "audio" && entry.id === voice
    );
    const owner = ref?.assetId ?? (audio?.role ? identity(audio.role) : null);
    if (!owner || !line.speaker_id)
      issue("voice_ref_id", "请确认本镜声音参考与发言人的绑定。");
    else if (owner !== line.speaker_id)
      issue("voice_ref_id", "声音参考与发言人不一致，禁止混用。", "FAIL");
  }
  if (!duration || duration < 0) issue("duration", "请补充有效的原镜时长。");
  else {
    if (declared != null && duration !== declared)
      issue("duration", "画板镜长与原镜时码不符，请回导演稿确认。", "FAIL");
    if (assessment.requiredMs > duration)
      issue("duration", "原镜不足以完成对白和动作，请确认延长或拆镜。");
  }
  if (!source?.revisionId) issue("source", "请补充原稿修订编号。");
  if (!shot.size?.trim()) issue("shot_type", "请补充导演景别。");
  if (
    !shot.position?.trim() ||
    !shot.axis ||
    !shot.composition ||
    !shot.movement
  )
    issue("camera_position", "请补充机位、轴侧、构图和运镜。");
  const action = plan?.action || shot.performance;
  if (
    action &&
    (!plan?.performanceMs ||
      !plan.sourceLine ||
      dialogue.length ||
      visible.length !== 1)
  )
    issue("action_sequence", "请核对动作来源、执行人和动作时段。");
  const audioMode = plan?.audioMode ?? "native";
  const failed = checks.some((check) => check.status === "FAIL");
  const level = failed
    ? "high"
    : assessment.risk === "low" && checks.length
      ? "medium"
      : assessment.risk;
  return {
    episode_id: source?.episodeId ?? null,
    scene_id: source?.sceneId ?? null,
    shot_id: id,
    character_ids: unique([...visible, ...speakers]),
    location_id: location,
    prop_ids: propIds,
    reference_image_ids: images,
    duration,
    shot_type: shot.size ?? null,
    camera_position: {
      anchor_id: null,
      direction: shot.position ?? null,
      axis_id: null,
      side: shot.axis ?? null,
      projection: shot.composition ?? null,
      movement: shot.movement ?? null,
      lens: shot.lens ?? null,
      axis_change_reason: shot.stateBefore?.axisChangeReason,
    },
    initial_state: before,
    // 仅有整镜文字时保留原动作顺序，不凭同时出镜推断谁接物，也不把对白行号套给动作。
    action_sequence: action
      ? [
          {
            id: id ? id + "/action" : null,
            lines:
              plan?.sourceLine && !dialogue.length ? [plan.sourceLine] : [],
            actor_ids: visible.length === 1 ? visible : [],
            prop_ids: propIds.filter((id) =>
              [before, after].some((s) =>
                s?.state.props.some(
                  (p) => p.instance_id === id && plan?.props.includes(p.name)
                )
              )
            ),
            hand: null,
            span: null,
            before: shot.blocking ?? null,
            action,
            after: shot.cut ?? null,
            safe_cuts_ms: [],
          },
        ]
      : [],
    dialogue,
    speaker_id:
      speakers.length === 1 && dialogue.every((line) => line.speaker_id)
        ? speakers[0]
        : null,
    audio_mode: audioMode,
    ending_state: after,
    previous_shot_dependency: [] as Edge[],
    next_shot_dependency: [] as Edge[],
    generation_risk: {
      level,
      people: unique([...visible, ...speakers]).length || assessment.people,
      speakers: speakers.length || assessment.speakers,
      actions: assessment.actions,
      props: assessment.props,
      motion: assessment.motion,
      lip_sync: assessment.lipSync,
      camera: assessment.camera,
      continuity: assessment.continuity,
      required_ms: assessment.requiredMs,
      reasons: [...assessment.reasons],
      separate: level === "high" || speakers.length > 1,
      post_dub: audioMode === "post_dub",
      post_text: !!plan?.postText?.length,
      post_text_layers: [...(plan?.postText ?? [])],
      checks,
    },
  };
}

/** 从同一版画板推导交接草稿。缺证不填占位编号，不产生实测状态或生成授权。 */
export function directorShotPackets(cards: VideoBoardCard[]) {
  const byCard = new Map(cards.map((c) => [c.id, c]));
  const reviews = reviewVideoBoardContinuity(cards);
  const shots = reviews.map((review) =>
    packet(byCard.get(review.cardId)!, review)
  );
  for (let i = 1; i < shots.length; i++) {
    const previous = shots[i - 1],
      current = shots[i];
    const { cardId, shotIndex } = reviews[i];
    const card = byCard.get(cardId)!;
    const shot = card.direction?.shots[shotIndex];
    const before = shot?.stateBefore;
    const last = reviews[i - 1];
    const from = byCard.get(last.cardId)!.shotSources?.[last.shotIndex];
    const to = card.shotSources?.[shotIndex];
    const declared = shot?.continuityPlan?.previousShotId;
    const tail = !shotIndex && !!card.predecessorCardId;
    const sameGroup =
      !!previous.ending_state?.state.continuity_group_id &&
      !!current.initial_state?.state.continuity_group_id &&
      previous.ending_state.state.continuity_group_id ===
        current.initial_state.state.continuity_group_id;
    const reset =
      !!before?.resetReason &&
      before.continuityGroupId !==
        previous.ending_state?.state.continuity_group_id;
    if (
      !from ||
      !to ||
      from.episodeId !== to.episodeId ||
      from.sceneId !== to.sceneId ||
      from.shotId === to.shotId ||
      from.endMs !== to.startMs ||
      [last, reviews[i]].some((entry) =>
        entry.issues.some(
          (issue) => issue.field === "source" && issue.status === "FAIL"
        )
      ) ||
      from.revisionId !== to.revisionId ||
      from.sourceBasis !== to.sourceBasis ||
      (declared && declared !== from.shotId) ||
      (tail && card.predecessorCardId !== last.cardId) ||
      !sameGroup ||
      reset
    )
      continue;
    const edge: Edge = {
      from: from.shotId,
      to: to.shotId,
      inherit: ["characters", "props", "background", "light"],
      tail_required: tail,
      allowed_changes: before?.axisChangeReason
        ? [before.axisChangeReason]
        : [],
    };
    current.previous_shot_dependency.push(edge);
    previous.next_shot_dependency.push(edge);
  }
  return { schema_version: 1 as const, shots };
}
