import { chooseContinuityAssets, type AssetDecision } from "./importance";
import { propContinuity } from "./prop-continuity";
import {
  characterShotEvidence,
  locationIdentity,
  locationShotEvidence,
  type SubjectShot,
} from "./subject-evidence";

type AssetCandidate = {
  manual?: boolean;
  id?: string;
  kind: "character" | "location" | "prop";
  name: string;
};
const clean = (value: string) => value.normalize("NFKC").trim();
const keyOf = (kind: AssetCandidate["kind"], name: string) =>
  `${kind}:${clean(name).toLocaleLowerCase()}`;

// 该文件同时被浏览器端资产工作台导入，不能依赖 node:crypto。
function decisionId(parts: string[]) {
  const value = parts.join("\u0000");
  const seeds = [
    0x811c9dc5, 0x9e3779b9, 0x85ebca6b, 0xc2b2ae35, 0x27d4eb2f, 0x165667b1,
    0xd3a2646c, 0xfd7046c5,
  ];
  return seeds
    .map((seed, index) => {
      let hash = seed >>> 0;
      for (let offset = index; offset < value.length; offset += 4) {
        hash ^= value.charCodeAt(offset);
        hash = Math.imul(hash, 0x01000193) >>> 0;
      }
      return hash.toString(16).padStart(8, "0");
    })
    .join("");
}

function candidateEvidence(
  candidate: AssetCandidate,
  shots: readonly SubjectShot[]
) {
  const { kind, name } = candidate;
  if (kind === "prop") {
    const prop = propContinuity(name, shots);
    return {
      ids: prop.shots,
      focus: prop.focused,
      speaking: false,
      manual: false,
      eligible: prop.priority > 0,
    };
  }
  const ids = new Set<string>();
  let speaking = false;
  let focus = false;
  let manual = false;
  shots.forEach((shot, index) => {
    const evidence =
      kind === "location"
        ? {
            ...locationShotEvidence(name, shot),
            speaking: false,
            manual: false,
          }
        : characterShotEvidence(name, shot);
    if (!evidence.visible) return;
    ids.add(shot.id ?? `shot-${index + 1}`);
    speaking ||= evidence.speaking;
    focus ||= evidence.focus;
    manual ||= evidence.manual;
  });
  // 不把整镜正文交给身份判断，以免把其他人物或物品的特写误算给这个主体。
  const eligible =
    kind === "location"
      ? focus || ids.size >= 2
      : ids.size > 0 &&
        chooseContinuityAssets(
          [candidate],
          [
            {
              text: focus ? `特写${name}` : "",
              characters: [name],
              speaker: speaking ? name : undefined,
            },
          ]
        ).length > 0;
  return { ids: [...ids], focus, speaking, manual, eligible };
}

function reasonFor(
  kind: AssetCandidate["kind"],
  selected: boolean,
  occurrences: number,
  speaking: boolean,
  focus: boolean,
  manual: boolean
) {
  if (manual) return "保留手工选择的参考资产。";
  if (!occurrences)
    return "没有有效的出镜原文证据，保留在剧本中但不建立参考资产。";
  if (selected && speaking) return "角色在画面内发言，需要保持身份一致。";
  if (selected && focus)
    return kind === "location"
      ? "镜头明确展示场景本身，需要固定空间细节。"
      : "原文有特写、可辨文字或关键交互，需要固定视觉细节。";
  if (selected && occurrences >= 2)
    return `跨 ${occurrences} 个镜头或段落复用，需要保持连戏一致。`;
  if (selected)
    return kind === "prop"
      ? "道具具有关键状态或叙事作用，需要固定外观。"
      : "属于明确出镜主体，需要保持角色身份一致。";
  if (kind === "prop")
    return occurrences === 1
      ? "只出现一次且没有特写或关键状态，交给视频模型随镜生成。"
      : "未见需要固定外观、文字或状态的证据，交给视频模型随镜生成。";
  if (kind === "character")
    return "普通背景人物没有台词或连戏价值，交给视频模型处理。";
  return "只出现一次的普通背景空间，不建立可复用资产。";
}

/** 资产提取 Agent 的纯决策内核，不调用模型、不写库、不产生费用。 */
export function buildAssetDecisions(
  candidates: readonly AssetCandidate[],
  shots: readonly SubjectShot[]
): AssetDecision[] {
  const unique = new Map<string, AssetCandidate>();
  const ranks = new Map<string, number>();
  const aliases = new Map<string, AssetCandidate>();
  for (const candidate of candidates) {
    const place =
      candidate.kind === "location"
        ? locationIdentity(candidate.name)
        : undefined;
    const name = place?.name ?? clean(candidate.name);
    const key = keyOf(candidate.kind, name);
    if (place?.period)
      aliases.set(keyOf("location", candidate.name), candidate);
    // 优先复用无时段的原场景 ID；只有时段版时沿用已存在的参考图。
    const rank =
      (candidate.manual ? 4 : 0) +
      (candidate.id ? 2 : 0) +
      (place?.period ? 0 : 1);
    if (rank > (ranks.get(key) ?? -1)) {
      unique.set(key, { ...candidate, name });
      ranks.set(key, rank);
    }
  }
  const decisions = [...unique.values()].map((candidate) => {
    const { kind, name } = candidate;
    const evidence = candidateEvidence(candidate, shots);
    const { ids, focus, speaking } = evidence;
    const occurrences = ids.length;
    const manual = !!candidate.manual || evidence.manual;
    const selected =
      manual ||
      (evidence.eligible &&
        !/^(?:无|无道具|未定场景|地点待核对|未知|暂无|待定)$/u.test(name));
    return {
      id: decisionId([kind, clean(name).toLocaleLowerCase()]),
      ...(candidate.id ? { assetId: candidate.id } : {}),
      kind,
      name,
      selected,
      score: selected
        ? Math.min(
            100,
            (occurrences > 1 ? 70 : 45) + (focus ? 25 : 0) + (speaking ? 20 : 0)
          )
        : 0,
      occurrences,
      shots: ids,
      reason: reasonFor(kind, selected, occurrences, speaking, focus, manual),
    } satisfies AssetDecision;
  });
  // 镜头仍保留原始时段，决策列表也保留别名和来源，方便核对不重复建图的原因。
  for (const [key, alias] of aliases) {
    const place = locationIdentity(alias.name);
    const base = unique.get(keyOf("location", place.name))!;
    const ids = shots.flatMap((shot, i) =>
      keyOf("location", shot.location ?? "") === key
        ? [shot.id ?? `shot-${i + 1}`]
        : []
    );
    decisions.push({
      id: decisionId(["location", clean(alias.name).toLocaleLowerCase()]),
      ...(alias.id && alias.id !== base.id ? { assetId: alias.id } : {}),
      kind: "location",
      name: alias.name.trim(),
      selected: false,
      score: 0,
      occurrences: ids.length,
      shots: ids,
      reason: `与「${base.name}」为同一空间，镜头保留${place.period}的时段与光线，不重复建立场景参考。`,
    });
  }
  return decisions.sort(
    (a, b) =>
      Number(b.selected) - Number(a.selected) ||
      b.score - a.score ||
      a.name.localeCompare(b.name, "zh-Hans-CN")
  );
}
