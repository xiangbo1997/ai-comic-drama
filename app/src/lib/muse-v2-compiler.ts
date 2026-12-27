import {
  museV2InputSchema,
  museV2StateSchema,
  type MuseV2Action,
  type MuseV2Asset,
  type MuseV2CheckStatus,
  type MuseV2DialogueLine,
  type MuseV2Input,
  type MuseV2MissingAsset,
  type MuseV2QualityCheck,
  type MuseV2Reference,
  type MuseV2Shot,
  type MuseV2State,
} from "./muse-v2-contract";
import { z } from "zod";

export type { MuseV2Input, MuseV2Shot } from "./muse-v2-contract";

export type MuseV2Mode = "A" | "B" | "C" | "D" | "E";
export type MuseV2ResolvedReference = MuseV2Reference;
type Check = MuseV2QualityCheck & { shotId?: string };

export type MuseV2Task = {
  taskId: string;
  shotIds: string[];
  mode: MuseV2Mode;
  riskTags: string[];
  prompt: string;
  layers: {
    environment: string;
    references: string;
    camera: string;
    performance: string;
    soundEnding: string;
  };
  references: MuseV2ResolvedReference[];
  initialState: MuseV2State;
  endingState: MuseV2State;
  actualState: null;
  directorDuration: number;
  generationDuration: number;
  editDuration: number;
  checks: Check[];
  status: MuseV2CheckStatus;
};

export type MuseV2CompileResult = {
  compilerVersion: "video-board-muse-v2";
  source: MuseV2Input["source"];
  tasks: MuseV2Task[];
  notes: string[];
  missingAssets: MuseV2MissingAsset[];
  checks: Check[];
  formalEligible: boolean;
  preview: boolean;
  submissionAuthorized: boolean;
  timeline: Array<{
    shotId: string;
    directorStartMs: number;
    directorEndMs: number;
    generationStartMs: number;
    generationEndMs: number;
    editStartMs: number;
    editEndMs: number;
  }>;
};

const banned =
  /主图待核|焦距待补|人物待确认|参考图待上传|内部审核|数据库|assetId|mediaId|未完成的制作任务|系统诊断/iu;
const fieldNoise =
  /(?:导演意图|表演\d*|停顿\d*|语速每秒\d+(?:\.\d+)?字|镜头说明|角色名)\s*[：:]?/gu;

function cleanText(value: string | undefined | null) {
  if (!value) return "";
  return value
    .replace(fieldNoise, "")
    .replace(banned, "")
    .replace(/^[，,。；;\s]+|[，,。；;\s]+$/gu, "")
    .trim();
}

function dialogueText(line: MuseV2DialogueLine) {
  // 对白属于原剧本事实，必须保留原文标点和空格语义。清理只适用于
  // 场景、动作和摄影字段，不能让执行提示词改写台词。
  return (
    line.text ?? line.museText ?? line.directorText ?? line.originalText ?? ""
  );
}

function actionText(action: MuseV2Action) {
  return cleanText(action.text ?? action.action ?? "");
}

function normalizeLine(line: MuseV2DialogueLine): MuseV2DialogueLine {
  return { ...line, text: dialogueText(line) };
}

function normalizeAction(action: MuseV2Action): MuseV2Action {
  return {
    ...action,
    text: actionText(action),
    propInstanceId: action.propInstanceId ?? action.propId,
    durationMs:
      action.durationMs ??
      (action.spanMs
        ? Math.max(0, action.spanMs[1] - action.spanMs[0])
        : undefined),
  };
}

function stateText(state: MuseV2State) {
  const value = state.state;
  const characters = Array.isArray(value.characters) ? value.characters : [];
  const props = Array.isArray(value.props) ? value.props : [];
  const people = characters.flatMap((person) => {
    if (!person || typeof person !== "object") return [];
    const item = person as Record<string, unknown>;
    const name = typeof item.name === "string" ? item.name : "人物";
    const position = typeof item.position === "string" ? item.position : "";
    const side = item.screen ?? item.screenSide;
    const screen =
      side === "left"
        ? "画左"
        : side === "right"
          ? "画右"
          : side === "center"
            ? "画中"
            : side === "out"
              ? "画外"
              : typeof side === "string"
                ? side
                : "";
    const gaze =
      typeof item.gazeTarget === "string"
        ? `视线看向${item.gazeTarget}`
        : typeof item.gaze === "string"
          ? `视线${item.gaze}`
          : "";
    return [[name, screen, position, gaze].filter(Boolean).join("，")];
  });
  const objects = props.flatMap((prop) => {
    if (!prop || typeof prop !== "object") return [];
    const item = prop as Record<string, unknown>;
    const name = typeof item.name === "string" ? item.name : "道具";
    const holder =
      typeof item.holderName === "string"
        ? item.holderName
        : typeof item.holderId === "string"
          ? item.holderId
          : typeof item.holder === "string"
            ? item.holder
            : "";
    const hand =
      typeof item.hand === "string" && item.hand !== "unknown"
        ? item.hand === "left"
          ? "左手"
          : item.hand === "right"
            ? "右手"
            : item.hand === "both"
              ? "双手"
              : item.hand
        : "";
    const position = typeof item.position === "string" ? item.position : "";
    const status = typeof item.state === "string" ? item.state : "";
    return [
      [name, holder && `${holder}${hand}持有`, position, status]
        .filter(Boolean)
        .join("，"),
    ];
  });
  return [...people, ...objects]
    .filter(Boolean)
    .map(cleanText)
    .filter(Boolean)
    .join("；");
}

function stateDeltaText(before: MuseV2State, after: MuseV2State) {
  const describe = (state: MuseV2State) => {
    const value = state.state;
    const characters = Array.isArray(value.characters) ? value.characters : [];
    const props = Array.isArray(value.props) ? value.props : [];
    const entries = new Map<string, string>();
    for (const character of characters) {
      if (!character || typeof character !== "object") continue;
      const item = character as Record<string, unknown>;
      const key =
        (typeof item.id === "string" && item.id) ||
        (typeof item.characterId === "string" && item.characterId) ||
        (typeof item.name === "string" && item.name) ||
        `character-${entries.size}`;
      entries.set(key, stateText({ ...state, state: { characters: [item] } }));
    }
    for (const prop of props) {
      if (!prop || typeof prop !== "object") continue;
      const item = prop as Record<string, unknown>;
      const key =
        (typeof item.instanceId === "string" && item.instanceId) ||
        (typeof item.name === "string" && item.name) ||
        `prop-${entries.size}`;
      entries.set(
        `prop:${key}`,
        stateText({ ...state, state: { props: [item] } })
      );
    }
    return entries;
  };
  const start = describe(before);
  const end = describe(after);
  return [...end.entries()]
    .filter(([key, value]) => start.get(key) !== value)
    .map(([, value]) => value)
    .filter(Boolean)
    .join("；");
}

function displayCharacterName(
  person: string | { id?: string; name: string },
  shot: MuseV2Shot
) {
  if (typeof person !== "string") return person.name;
  for (const state of [shot.stateBefore, shot.stateAfter]) {
    const characters = Array.isArray(state?.state.characters)
      ? state.state.characters
      : [];
    const match = characters.find((candidate) => {
      if (!candidate || typeof candidate !== "object") return false;
      const item = candidate as Record<string, unknown>;
      return item.id === person || item.characterId === person;
    });
    if (match && typeof (match as Record<string, unknown>).name === "string")
      return (match as Record<string, unknown>).name as string;
  }
  return person;
}

function uniqueActions(actions: MuseV2Action[]) {
  const selected: MuseV2Action[] = [];
  for (const raw of actions) {
    const action = normalizeAction(raw);
    if (!action.text) continue;
    const compact = action.text.replace(/[，。；、\s]/gu, "");
    if (
      selected.some((item) => {
        const previous = actionText(item).replace(/[，。；、\s]/gu, "");
        return (
          previous === compact ||
          previous.includes(compact) ||
          compact.includes(previous)
        );
      })
    )
      continue;
    selected.push(action);
  }
  return selected;
}

function lineKey(line: MuseV2DialogueLine) {
  return [
    line.speakerId,
    line.sourceLine,
    dialogueText(line),
    line.delivery,
    line.lipSync ? "1" : "0",
  ].join("|");
}

function compareDialogue(
  script: MuseV2DialogueLine[] | undefined,
  director: MuseV2DialogueLine[] | undefined,
  muse: MuseV2DialogueLine[]
): MuseV2QualityCheck {
  if (!muse.length && !script?.length && !director?.length)
    return { field: "dialogue_exact", status: "PASS", reason: "本镜无对白" };
  if (!script || !director)
    return {
      field: "dialogue_exact",
      status: "PENDING",
      reason: "缺少原剧本对白或导演分镜对白，无法完成三层逐字核对",
    };
  const expected = script.map(lineKey);
  const actualDirector = director.map(lineKey);
  const actualMuse = muse.map(lineKey);
  const same =
    expected.length === actualDirector.length &&
    expected.length === actualMuse.length &&
    expected.every(
      (value, index) =>
        value === actualDirector[index] && value === actualMuse[index]
    );
  return same
    ? {
        field: "dialogue_exact",
        status: "PASS",
        reason: "原剧本、导演分镜和 Muse 台词逐句一致",
      }
    : {
        field: "dialogue_exact",
        status: "FAIL",
        reason:
          "原剧本、导演分镜和 Muse 台词存在漏字、重复、说话人或画内外声差异",
      };
}

function visiblePersonKeys(
  shot: MuseV2Shot,
  person: string | { id?: string; name: string }
) {
  const keys = new Set(
    [
      typeof person === "string" ? person : person.id,
      typeof person === "string" ? person : person.name,
    ].filter((value): value is string => Boolean(value))
  );
  const names = new Set(
    [typeof person === "string" ? person : person.name].filter(Boolean)
  );
  for (const state of [shot.stateBefore, shot.stateAfter]) {
    const characters = Array.isArray(state?.state.characters)
      ? state.state.characters
      : [];
    for (const character of characters) {
      if (!character || typeof character !== "object") continue;
      const item = character as Record<string, unknown>;
      const id = typeof item.id === "string" ? item.id : undefined;
      const characterId =
        typeof item.characterId === "string" ? item.characterId : undefined;
      const name = typeof item.name === "string" ? item.name : undefined;
      if (
        (id && keys.has(id)) ||
        (characterId && keys.has(characterId)) ||
        (name && names.has(name))
      ) {
        for (const value of [id, characterId, name]) if (value) keys.add(value);
      }
    }
  }
  return keys;
}

function resolveAssets(shot: MuseV2Shot, assets: MuseV2Asset[]) {
  const visible = shot.visible.map((person) => visiblePersonKeys(shot, person));
  // 没有显式绑定时，只带入本镜实际出镜人物、场景和道具。不能把整张卡
  // 的素材目录全部塞进提示词，否则会把未出镜人物误当成参考素材。
  const used = new Set(shot.referenceAssetIds ?? []);
  for (const person of visible)
    for (const asset of assets)
      if (
        asset.kind === "character" &&
        [...person].some(
          (key) =>
            asset.id === key || asset.assetId === key || asset.name === key
        )
      )
        used.add(asset.id);
  for (const prop of shot.props ?? [])
    for (const asset of assets)
      if (
        asset.kind === "prop" &&
        (asset.id === prop.instanceId ||
          asset.assetId === prop.instanceId ||
          asset.name === prop.name)
      )
        used.add(asset.id);
  const location = shot.environment?.location ?? shot.environment?.locationId;
  for (const asset of assets)
    if (
      asset.kind === "location" &&
      (!location || asset.name === location || asset.assetId === location)
    )
      used.add(asset.id);
  const refs: MuseV2Reference[] = [];
  const missing: MuseV2MissingAsset[] = [];
  for (const asset of assets.filter((candidate) => used.has(candidate.id))) {
    const valid =
      asset.requirement !== "text_only" &&
      asset.available !== false &&
      asset.availability !== "missing" &&
      !!asset.mediaId &&
      !!asset.contentHash;
    if (!valid) {
      if (
        asset.requirement === "text_only" ||
        asset.requirement === "recommended" ||
        asset.requirement === "required"
      ) {
        missing.push({
          assetId: asset.assetId ?? asset.id,
          name: asset.name,
          requirement:
            asset.requirement === "text_only"
              ? "recommended"
              : asset.requirement,
          severity:
            asset.requirement === "required" ? "blocking" : "recommended",
          reason:
            asset.requirement === "text_only"
              ? "允许以文字描述，未绑定图片仅记录风险"
              : asset.requirement === "required"
                ? "缺少可读取的真实参考图片媒体或内容哈希"
                : "推荐参考图片尚未绑定真实媒体",
        });
      }
      continue;
    }
    refs.push({
      assetId: asset.assetId ?? asset.id,
      mediaId: asset.mediaId!,
      revisionId: asset.revisionId,
      purpose: asset.purpose,
      name: asset.name,
      contentHash: asset.contentHash!,
    });
  }
  // 推荐或文字描述素材即使未绑定到本镜，也要出现在缺失素材清单中，供
  // 制作人员决定是否补图。它们不会进入最终提示词，也不会阻断必需素材。
  for (const asset of assets.filter(
    (candidate) =>
      !used.has(candidate.id) &&
      (candidate.requirement === "recommended" ||
        candidate.requirement === "text_only")
  )) {
    if (
      asset.requirement === "recommended" ||
      asset.requirement === "text_only"
    ) {
      missing.push({
        assetId: asset.assetId ?? asset.id,
        name: asset.name,
        requirement: "recommended",
        severity: "recommended",
        reason:
          asset.requirement === "text_only"
            ? "允许以文字描述，未绑定图片仅记录风险"
            : "推荐参考图片尚未绑定真实媒体",
      });
    }
  }
  return { refs, missing };
}

function visiblePersonMatches(keys: Set<string>, asset: MuseV2Asset) {
  return [...keys].some(
    (key) => asset.id === key || asset.assetId === key || asset.name === key
  );
}

function strictCharacterReferenceChecks(
  shot: MuseV2Shot,
  assets: MuseV2Asset[],
  refs: MuseV2Reference[],
  missing: MuseV2MissingAsset[]
) {
  const checks: Array<{
    purpose: "identity" | "costume";
    status: MuseV2CheckStatus;
    reason: string;
  }> = [];
  for (const person of shot.visible) {
    const name = typeof person === "string" ? person : person.name;
    const personKeys = visiblePersonKeys(shot, person);
    for (const purpose of ["identity", "costume"] as const) {
      const candidates = assets.filter(
        (asset) =>
          asset.kind === "character" &&
          asset.purpose === purpose &&
          visiblePersonMatches(personKeys, asset)
      );
      const bound = refs.some(
        (ref) =>
          ref.purpose === purpose &&
          candidates.some(
            (asset) => (asset.assetId ?? asset.id) === ref.assetId
          )
      );
      const validCandidate = candidates.some(
        (asset) =>
          asset.available !== false &&
          asset.availability !== "missing" &&
          !!asset.mediaId &&
          !!asset.contentHash
      );
      if (bound && validCandidate) {
        checks.push({
          purpose,
          status: "PASS",
          reason: `${name} 已绑定${purpose === "identity" ? "身份" : "固定服装"}参考图`,
        });
        continue;
      }
      const candidate = candidates[0];
      const assetId =
        candidate?.assetId ?? candidate?.id ?? `${name}:${purpose}`;
      if (
        !missing.some(
          (item) => item.assetId === assetId && item.requirement === "required"
        )
      )
        missing.push({
          assetId,
          name:
            candidate?.name ??
            `${name}${purpose === "identity" ? "身份参考" : "固定服装参考"}`,
          requirement: "required",
          severity: "blocking",
          reason: bound
            ? `${name} 的${purpose === "identity" ? "身份" : "固定服装"}参考图缺少真实媒体或内容哈希`
            : `${name} 未绑定${purpose === "identity" ? "身份" : "固定服装"}参考图`,
        });
      checks.push({
        purpose,
        status: "PENDING",
        reason: bound
          ? `${name} 的${purpose === "identity" ? "身份" : "固定服装"}参考图缺少真实媒体或内容哈希`
          : `${name} 未绑定${purpose === "identity" ? "身份" : "固定服装"}参考图`,
      });
    }
  }
  return checks;
}

function speechMs(lines: MuseV2DialogueLine[]) {
  const timed = lines
    .filter((line) => line.startMs != null && line.endMs != null)
    .map((line) => line.endMs!);
  if (timed.length) return Math.max(...timed);
  return lines.reduce(
    (sum, line) => sum + Math.max(500, [...dialogueText(line)].length * 250),
    0
  );
}

function requiredDurationMs(
  shot: MuseV2Shot,
  lines: MuseV2DialogueLine[],
  actions: MuseV2Action[]
) {
  const speech = speechMs(lines);
  const action = actions.reduce(
    (sum, item) => sum + (item.durationMs ?? 550),
    0
  );
  return (
    Math.max(speech, shot.performanceMs ?? action) +
    (shot.pauseMs ?? 0) +
    (shot.reactionMs ?? 0)
  );
}

function continuityChecks(shot: MuseV2Shot) {
  const before = shot.stateBefore ?? shot.initialState!;
  const after = shot.stateAfter ?? shot.endingState!;
  const visible = new Set(
    shot.visible.flatMap((person) =>
      typeof person === "string"
        ? [person]
        : [person.id, person.name].filter(Boolean)
    )
  );
  const states = [before.state, after.state];
  const characters = states.flatMap((state) =>
    Array.isArray(state.characters) ? state.characters : []
  ) as Record<string, unknown>[];
  const props = states.flatMap((state) =>
    Array.isArray(state.props) ? state.props : []
  ) as Record<string, unknown>[];
  const missingPosition = characters.some(
    (person) => !person.position || !(person.screen || person.screenSide)
  );
  const duplicatePosition = states.some((state) => {
    const people = (
      Array.isArray(state.characters) ? state.characters : []
    ) as Record<string, unknown>[];
    return people.some((person, index) =>
      people
        .slice(index + 1)
        .some(
          (other) =>
            person.position &&
            other.position &&
            person.position === other.position &&
            (person.screen ?? person.screenSide) ===
              (other.screen ?? other.screenSide)
        )
    );
  });
  const unknownGaze = characters.some((person) => {
    const target = person.gazeTarget;
    const backgrounds = states
      .map((state) => state.background)
      .filter((value): value is string => typeof value === "string");
    const propNames = props
      .map((prop) => prop.name)
      .filter((value): value is string => typeof value === "string");
    return (
      typeof target === "string" &&
      target.trim() &&
      !visible.has(target) &&
      !characters.some(
        (other) => other.name === target || other.id === target
      ) &&
      !backgrounds.includes(target) &&
      !propNames.includes(target)
    );
  });
  const missingGaze = characters.some(
    (person) => !person.gaze && !person.gazeTarget
  );
  const duplicateProp = states.some((state) => {
    const stateProps = (
      Array.isArray(state.props) ? state.props : []
    ) as Record<string, unknown>[];
    const ids = stateProps.map((prop) => prop.instanceId).filter(Boolean);
    return new Set(ids).size !== ids.length;
  });
  const missingPropHolder = props.some(
    (prop) => prop.handover === true && !prop.holderId && !prop.holderName
  );
  return {
    position: duplicatePosition
      ? ("FAIL" as const)
      : missingPosition
        ? ("PENDING" as const)
        : ("PASS" as const),
    positionReason: duplicatePosition
      ? "人物占据同一空间位置且未提供遮挡依据"
      : missingPosition
        ? "人物缺少固定空间锚点或画面左右证据"
        : "人物位置与画面左右证据完整",
    gaze: unknownGaze
      ? ("FAIL" as const)
      : missingGaze
        ? ("PENDING" as const)
        : ("PASS" as const),
    gazeReason: unknownGaze
      ? "人物视线目标不在本镜出镜或空间证据中"
      : missingGaze
        ? "人物缺少视线目标"
        : "人物视线目标有据",
    prop: duplicateProp
      ? ("FAIL" as const)
      : missingPropHolder
        ? ("PENDING" as const)
        : ("PASS" as const),
    propReason: duplicateProp
      ? "道具实例 ID 重复"
      : missingPropHolder
        ? "关键道具交接缺少持有人证据"
        : "道具实例和持有状态完整",
  };
}

function chooseMode(
  shot: MuseV2Shot,
  actions: MuseV2Action[],
  lines: MuseV2DialogueLine[]
): { mode: MuseV2Mode; tags: string[] } {
  const people = shot.visible.length;
  const speakers = new Set(lines.map((line) => line.speakerId)).size;
  const propAction = actions.some(
    (action) =>
      !!action.propInstanceId ||
      /递出|递向|递给|推回|接过|交接|转交|松手|拿起|放下|揣进|收回|抽回|翻页/u.test(
        actionText(action).replace(/[^，。；]*后(?:的|保持)[^，。；]*/gu, "")
      )
  );
  const tags = [...(shot.riskTags ?? [])];
  if (people > 2 && !tags.includes("multi_person")) tags.push("多人同框");
  if (speakers === 1 && lines.length && !tags.includes("single_speaker"))
    tags.push("单人对白");
  if (
    lines.length &&
    shot.visible.some(
      (person) =>
        !lines.some(
          (line) =>
            line.speakerName ===
            (typeof person === "string" ? person : person.name)
        )
    ) &&
    !tags.includes("silent_listeners")
  )
    tags.push("其他人物闭口");
  if (propAction && !tags.includes("key_prop")) tags.push("关键道具动作");
  if (shot.modeHint) return { mode: shot.modeHint, tags };
  if (propAction) return { mode: "D", tags };
  if (new Set(lines.map((line) => line.speakerId)).size > 1)
    return { mode: "B", tags };
  if (lines.length) return { mode: "A", tags };
  return { mode: "C", tags };
}

function buildLayers(
  input: MuseV2Input,
  shot: MuseV2Shot,
  refs: MuseV2Reference[],
  actions: MuseV2Action[],
  lines: MuseV2DialogueLine[]
) {
  const env = { ...input.environment, ...shot.environment };
  const environment = [
    env.location,
    env.time,
    env.weather,
    env.atmosphere,
    env.keyLight,
  ]
    .map((value) => cleanText(value))
    .filter(Boolean)
    .join("，");
  const references = refs
    .flatMap((ref) => {
      const paired = refs.some(
        (other) =>
          other.assetId === ref.assetId &&
          other.mediaId === ref.mediaId &&
          other.purpose ===
            (ref.purpose === "identity" ? "costume" : "identity")
      );
      if (ref.purpose === "costume" && paired) return [];
      const role =
        ref.purpose === "identity"
          ? paired
            ? "身份与服装"
            : "人物身份"
          : ref.purpose === "costume"
            ? "当前服装"
            : ref.purpose === "space"
              ? "空间"
              : "关键道具";
      return [ref.name + "的" + role + "参考图"];
    })
    .join("，");
  const camera = shot.camera
    ? [
        shot.camera.size,
        shot.camera.lens,
        shot.camera.position,
        shot.camera.height,
        shot.camera.composition,
        shot.camera.depthOfField,
        shot.camera.movement,
        shot.camera.subject ?? shot.camera.focus,
      ]
        .map((value) => cleanText(value))
        .filter(Boolean)
        .join("，")
    : "";
  const actionDescription = uniqueActions(actions).map(actionText).join("，");
  const before = shot.stateBefore ?? shot.initialState!;
  const after = shot.stateAfter ?? shot.endingState!;
  const initialState = stateText(before);
  const stateDelta = stateDeltaText(before, after);
  const performance = [
    initialState && `初始状态：${initialState}`,
    actionDescription && `动作：${actionDescription}`,
  ]
    .filter(Boolean)
    .join("。 ");
  const visibleNames = shot.visible.map((person) =>
    displayCharacterName(person, shot)
  );
  const silent = visibleNames.filter(
    (name, i) =>
      !lines.some(
        (line) =>
          line.delivery === "onscreen" &&
          (name === line.speakerName ||
            visiblePersonKeys(shot, shot.visible[i]).has(line.speakerId))
      )
  );
  const dialogue = lines.length
    ? lines
        .map(
          (line) =>
            `${line.speakerName}${line.delivery === "onscreen" ? "画内对白，口型同步" : line.delivery === "offscreen" ? "画外声，画内人物闭口" : "旁白，画内人物闭口"}：“${dialogueText(line)}”`
        )
        .join("；") + (silent.length ? `；${silent.join("、")}闭口` : "")
    : "所有出镜人物闭口，无对白";
  const sound = [
    shot.sound?.nativeTrack ?? "保留原生音轨",
    shot.sound?.speakerVoice,
    shot.sound?.ambient ?? env.ambientSound,
    shot.sound?.sfx,
    shot.sound?.music === "无" ? "无配乐" : shot.sound?.music,
  ]
    .map((value) => cleanText(value))
    .filter(Boolean)
    .join("，");
  const soundEnding = [
    sound,
    `镜头结束状态：${stateDelta ? stateDelta + "，其余沿用入镜状态" : stateText(after) || "保持入镜状态"}`,
  ]
    .filter(Boolean)
    .join("。 ");
  return {
    environment,
    references,
    camera,
    performance: [performance, dialogue].filter(Boolean).join("。 "),
    soundEnding,
  };
}

function aggregate(checks: Check[]): MuseV2CheckStatus {
  if (checks.some((check) => check.status === "FAIL")) return "FAIL";
  if (checks.some((check) => check.status === "PENDING")) return "PENDING";
  return "PASS";
}

function taskFor(
  input: MuseV2Input,
  shot: MuseV2Shot,
  taskIndex: number,
  actionSubset?: MuseV2Action[]
): { task: MuseV2Task; missing: MuseV2MissingAsset[] } {
  const lines = (shot.dialogue ?? []).map(normalizeLine);
  const actions = uniqueActions(actionSubset ?? shot.actions ?? []);
  const { refs, missing } = resolveAssets(shot, input.assets);
  const mode = chooseMode(shot, actions, lines);
  const layers = buildLayers(input, shot, refs, actions, lines);
  const prompt = [
    layers.environment && `场景与环境：${layers.environment}`,
    layers.references && `人物和参考素材：${layers.references}`,
    layers.camera && `摄影和构图：${layers.camera}`,
    layers.performance && `人物动作和对白：${layers.performance}`,
    layers.soundEnding && `声音和镜头结束状态：${layers.soundEnding}`,
  ]
    .filter(Boolean)
    .join("\n");
  const requiredMs = requiredDurationMs(shot, lines, actions);
  const minSeconds = input.channel?.minSeconds ?? 1;
  const maxSeconds = input.channel?.maxSeconds ?? 60;
  const requestedMs =
    shot.requestedGenerationDurationMs ??
    shot.generationDurationMsHint ??
    Math.max(shot.directorDurationMs, requiredMs, Math.ceil(minSeconds * 1000));
  const before = shot.stateBefore ?? shot.initialState!;
  const after = shot.stateAfter ?? shot.endingState!;
  const checks: Check[] = [];
  const add = (check: MuseV2QualityCheck) =>
    checks.push({ ...check, shotId: shot.shotId });
  const characterReferenceChecks = strictCharacterReferenceChecks(
    shot,
    input.assets,
    refs,
    missing
  );
  const requiredMissing = missing.some(
    (asset) => asset.severity === "blocking"
  );
  const identityChecks = characterReferenceChecks.filter(
    (check) => check.purpose === "identity"
  );
  const costumeChecks = characterReferenceChecks.filter(
    (check) => check.purpose === "costume"
  );
  add({
    field: "character_reference",
    status: identityChecks.some((check) => check.status === "PENDING")
      ? "PENDING"
      : "PASS",
    reason: identityChecks.some((check) => check.status === "PENDING")
      ? identityChecks.find((check) => check.status === "PENDING")!.reason
      : "每位出镜人物均有身份参考图",
  });
  add({
    field: "costume_reference",
    status: costumeChecks.some((check) => check.status === "PENDING")
      ? "PENDING"
      : "PASS",
    reason: costumeChecks.some((check) => check.status === "PENDING")
      ? costumeChecks.find((check) => check.status === "PENDING")!.reason
      : "每位出镜人物均有固定服装参考图",
  });
  add({
    field: "scene_reference",
    status: refs.some((ref) => ref.purpose === "space") ? "PASS" : "PENDING",
    reason: refs.some((ref) => ref.purpose === "space")
      ? "场景参考图已绑定"
      : "缺少场景空间参考图",
  });
  add({
    field: "reference_media",
    status: requiredMissing ? "PENDING" : "PASS",
    reason: requiredMissing ? "存在必需素材缺失" : "必需素材均有真实媒体引用",
  });
  add({ field: "action_duplicate", status: "PASS", reason: "动作已去重" });
  const visibleKeys = new Set(
    shot.visible.flatMap((person) => [...visiblePersonKeys(shot, person)])
  );
  const hiddenActor = actions.find(
    (action) => !visibleKeys.has(action.actorId)
  );
  add({
    field: "action_actor",
    status: hiddenActor ? "FAIL" : "PASS",
    reason: hiddenActor
      ? `动作执行人 ${hiddenActor.actorId} 未列入本镜出镜人物`
      : "每个动作执行人均在本镜出镜人物中",
  });
  const continuity = continuityChecks(shot);
  add({
    field: "position_conflict",
    status: continuity.position,
    reason: continuity.positionReason,
  });
  add({
    field: "gaze_conflict",
    status: continuity.gaze,
    reason: continuity.gazeReason,
  });
  add({
    field: "prop_state",
    status: continuity.prop,
    reason: continuity.propReason,
  });
  add({
    field: "speaker",
    status: lines.every((line) => !!line.speakerId) ? "PASS" : "PENDING",
    reason: lines.every((line) => !!line.speakerId)
      ? "每句对白均有唯一说话人"
      : "存在对白缺少说话人",
  });
  add({
    field: "delivery",
    status: lines.every((line) =>
      line.delivery === "onscreen" ? line.lipSync : !line.lipSync
    )
      ? "PASS"
      : "FAIL",
    reason: "逐句核对画内外声与口型要求",
  });
  add({
    field: "internal_notes",
    status: banned.test(prompt) ? "FAIL" : "PASS",
    reason: banned.test(prompt)
      ? "提示词包含内部备注或数据库字段"
      : "未发现内部备注或数据库字段",
  });
  add({
    field: "duration",
    status:
      requestedMs > maxSeconds * 1000
        ? "FAIL"
        : requestedMs < requiredMs
          ? "PENDING"
          : "PASS",
    reason:
      requestedMs > maxSeconds * 1000
        ? `生成时长超出通道上限 ${maxSeconds} 秒`
        : requestedMs < requiredMs
          ? `预计至少需要 ${Math.ceil(requiredMs / 100) / 10} 秒`
          : "生成时长覆盖对白、动作和停顿",
  });
  add(compareDialogue(shot.scriptDialogue, shot.directorDialogue, lines));
  add({
    field: "ending_state",
    status: before && after ? "PASS" : "PENDING",
    reason:
      before && after ? "导演预期初始和结束状态已保留" : "缺少导演预期状态",
  });
  const status = aggregate(checks);
  return {
    task: {
      taskId: `${input.source.cardId}:${shot.shotId}:task:${taskIndex}`,
      shotIds: [shot.shotId],
      mode: mode.mode,
      riskTags: mode.tags,
      prompt,
      layers,
      references: refs,
      initialState: before,
      endingState: after,
      actualState: null,
      directorDuration: shot.directorDurationMs,
      generationDuration: requestedMs,
      editDuration: shot.editDurationMs ?? shot.directorDurationMs,
      checks,
      status,
    },
    missing,
  };
}

export function compileMuseV2(
  input: MuseV2Input,
  options: { preview?: boolean } = {}
): MuseV2CompileResult {
  const parsed = museV2InputSchema.parse(input);
  const tasks: MuseV2Task[] = [];
  const missingAssets: MuseV2MissingAsset[] = [];
  const notes: string[] = [];
  for (const shot of parsed.shots) {
    const actions = uniqueActions(shot.actions ?? []);
    const required = requiredDurationMs(shot, shot.dialogue ?? [], actions);
    const shouldSplit =
      !!shot.split?.length ||
      (actions.length > 1 &&
        (shot.directorDurationMs < required ||
          required > (parsed.channel?.maxSeconds ?? 60) * 1000));
    if (shouldSplit) {
      const segments = shot.split?.length
        ? shot.split
        : actions.map((action, segmentIndex) => ({
            id: `${shot.shotId}/segment-${segmentIndex + 1}`,
            actionIds: [action.id],
            durationMs: action.durationMs,
          }));
      notes.push(
        `${shot.shotId} 已拆为 ${segments.length} 个 Muse 预览任务，保留原始 shot_id`
      );
      for (const [segmentIndex, segment] of segments.entries()) {
        const result = taskFor(
          parsed,
          shot,
          segmentIndex + 1,
          actions.filter((action) => segment.actionIds.includes(action.id))
        );
        tasks.push(result.task);
        missingAssets.push(...result.missing);
      }
    } else {
      const result = taskFor(parsed, shot, 1);
      tasks.push(result.task);
      missingAssets.push(...result.missing);
    }
  }
  const uniqueMissing = [
    ...new Map(
      missingAssets.map((asset) => [
        asset.assetId + ":" + asset.requirement,
        asset,
      ])
    ).values(),
  ];
  const checks = tasks.flatMap((task) => task.checks);
  const formalEligible =
    tasks.every((task) => task.status === "PASS") &&
    !uniqueMissing.some((asset) => asset.severity === "blocking");
  const preview = options.preview ?? false;
  let directorCursor = 0;
  let generationCursor = 0;
  let editCursor = 0;
  const timeline = parsed.shots.flatMap((shot) => {
    const shotTasks = tasks.filter((task) =>
      task.shotIds.includes(shot.shotId)
    );
    const directorStartMs = directorCursor;
    const directorEndMs = directorStartMs + shot.directorDurationMs;
    const generationStartMs = generationCursor;
    const generationEndMs =
      generationStartMs +
      shotTasks.reduce((sum, task) => sum + task.generationDuration, 0);
    const editStartMs = editCursor;
    const editEndMs =
      editStartMs + (shot.editDurationMs ?? shot.directorDurationMs);
    directorCursor = directorEndMs;
    generationCursor = generationEndMs;
    editCursor = editEndMs;
    return [
      {
        shotId: shot.shotId,
        directorStartMs,
        directorEndMs,
        generationStartMs,
        generationEndMs,
        editStartMs,
        editEndMs,
      },
    ];
  });
  return {
    compilerVersion: "video-board-muse-v2",
    source: parsed.source,
    tasks,
    notes: [...new Set(notes)],
    missingAssets: uniqueMissing,
    checks,
    formalEligible,
    preview,
    submissionAuthorized: false,
    timeline,
  };
}

export const museV2TaskSchema = z.object({
  taskId: z.string(),
  shotIds: z.array(z.string()),
  mode: z.enum(["A", "B", "C", "D", "E"]),
  prompt: z.string(),
  directorDuration: z.number(),
  generationDuration: z.number(),
  editDuration: z.number(),
  initialState: museV2StateSchema,
  endingState: museV2StateSchema,
  actualState: z.null(),
});
