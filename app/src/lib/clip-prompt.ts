import type { VideoBoardCard, VideoBoardReference } from "./video-board";
import { videoBoardShotLine } from "./video-board-direction";
import {
  allocateVideoBoardReference,
  parseVideoBoardMentions,
  type VideoBoardReferenceCandidate,
} from "./video-board-references";
import { assetLine, syncAssetLines } from "./video-board-shot-mentions";

/** 给程序核对用的资产行，按参考图重算，作者不用看。 */
const assetRow = /^本[镜段]资产：/u;
/** 自动加在最前面的整片要求：画风、声音、参考图用法。作者能在下面单独改。 */
const ruleRow = /^(?:全片沿用|全片统一|声音与画面同步生成|参考图只作)/u;
/** 每镜末尾自动写的衔接说明。 */
const tailRow = /^(?:承接上一动作|保留与可见动作匹配)/u;

type Shot = { head: string; asset?: string; body: string[]; tail: string[] };

function parse(prompt: string) {
  const intro: string[] = [];
  const rules: string[] = [];
  const shots: Shot[] = [];
  let segmentAsset = false;
  for (const line of prompt.split(/\r?\n/u)) {
    const shot = shots.at(-1);
    if (videoBoardShotLine(line))
      shots.push({ head: line, body: [], tail: [] });
    else if (assetRow.test(line)) {
      if (shot) shot.asset = line;
      else segmentAsset = true;
    } else if (shot) (tailRow.test(line) ? shot.tail : shot.body).push(line);
    else (ruleRow.test(line) ? rules : intro).push(line);
  }
  return { intro, rules, shots, segmentAsset };
}
const block = (lines: string[]) =>
  lines
    .join("\n")
    .replace(/\n{3,}/gu, "\n\n")
    .replace(/^\n+|\s+$/gu, "");

/** 作者看到和改的文字，不含给程序核对的行。 */
export function clipText(prompt: string) {
  const { intro, rules, shots } = parse(prompt);
  return {
    rules: block(rules),
    text: [
      // 开头几行短句之间不留空行，看着更紧凑。
      block(intro).replace(/\n{2,}/gu, "\n"),
      ...shots.map(({ head, body }) => `${head}\n${block(body)}`.trimEnd()),
    ]
      .filter(Boolean)
      .join("\n\n"),
  };
}

const shotText = (shot?: Shot) =>
  shot ? [shot.head, ...shot.body].join("\n") : "";

/** 句子里提到谁，那一镜就参考谁的图。 */
export function syncShots(card: VideoBoardCard): VideoBoardCard["direction"] {
  const shots = card.direction?.shots;
  // 没有逐镜勾过图的，整段的图本来就一起发。
  if (
    !shots ||
    (!card.generationPlan && !shots.some(({ referenceIds }) => referenceIds))
  )
    return card.direction;
  const mentioned = (text: string) =>
    parseVideoBoardMentions(text, card.references).occurrences.flatMap(
      ({ type, referenceId }) =>
        type === "image" && referenceId ? [referenceId] : []
    );
  const parsed = parse(card.prompt);
  // 开头的场景说明管整段，放进第一镜就会一起发给模型。
  const before = mentioned(parsed.intro.join("\n")).filter(
    (id) => !shots.some(({ referenceIds }) => referenceIds?.includes(id))
  );
  return {
    shots: shots.map((shot, index) => {
      const now = [
        ...(index ? [] : before),
        // 一次拍几镜时，镜头标题和内容写在同一行。
        ...mentioned(shotText(parsed.shots[index])),
      ].filter((id) => !shot.referenceIds?.includes(id));
      return now.length
        ? {
            ...shot,
            referenceIds: [...new Set([...(shot.referenceIds ?? []), ...now])],
          }
        : shot;
    }),
  };
}

/** 保存作者改的文字。资产行和逐镜参考图按句子里的 @ 重算。 */
export function writeClipText(
  card: VideoBoardCard,
  change: { text?: string; rules?: string }
): VideoBoardCard {
  const old = parse(card.prompt);
  const next = parse(change.text ?? clipText(card.prompt).text);
  const rules = (change.rules ?? old.rules.join("\n")).replace(/\s+$/u, "");
  const shots = card.direction?.shots;
  // 程序按“镜头 N：”逐镜核对图。镜头标题对不上时改用整段的图，不拦着作者。
  const byShot =
    old.shots.some(({ asset }) => asset) &&
    !card.generationPlan &&
    next.shots.length === shots?.length &&
    next.shots.every(({ head }, index) => head === `镜头 ${index + 1}：`);
  const prompt = [
    ...(old.segmentAsset ? [assetLine(card)] : []),
    ...(rules ? [rules, ""] : []),
    ...next.intro,
    ...next.shots.flatMap(({ head, body }, index) => {
      const before = old.shots[index];
      const asset = byShot
        ? assetLine(card, shots[index].referenceIds ?? [])
        : card.generationPlan && before?.asset;
      // 衔接说明写在空行前面，镜头之间的空行不会越改越多。
      const end = body.findLastIndex((line) => line.trim()) + 1;
      return [
        head,
        ...(asset ? [asset] : []),
        ...body.slice(0, end),
        ...(before?.tail ?? []),
        ...body.slice(end),
      ];
    }),
  ].join("\n");
  const written: VideoBoardCard = {
    ...card,
    prompt,
    ...(card.generationPlan && { promptEdited: true as const }),
  };
  const synced = { ...written, direction: syncShots(written) };
  return card.generationPlan
    ? synced
    : { ...synced, prompt: syncAssetLines(synced) };
}

/** 在句子里 @ 一样素材：放进这一段，返回写进文字的名字。哪一镜用它，保存文字时按句子算。 */
export function mentionClipAsset(
  card: VideoBoardCard,
  candidate: VideoBoardReferenceCandidate
) {
  const ref = allocateVideoBoardReference(card.references, {
    ...candidate,
    manual: true,
  });
  const held = card.references.some(({ id }) => id === ref.id);
  if (!held && card.references.length >= 80)
    throw new Error("这一段的参考素材已满，先去掉不用的。");
  return {
    alias: ref.alias,
    card: held ? card : { ...card, references: [...card.references, ref] },
  };
}

/** 把文字切成普通字和素材引用，用来画小图。 */
export function clipPieces(text: string, references: VideoBoardReference[]) {
  const pieces: ClipPiece[] = [];
  let at = 0;
  for (const { start, end, referenceId } of parseVideoBoardMentions(
    text,
    references
  ).occurrences) {
    if (start > at) pieces.push({ text: text.slice(at, start) });
    pieces.push({ text: text.slice(start, end), mention: true, referenceId });
    at = end;
  }
  if (at < text.length) pieces.push({ text: text.slice(at) });
  return pieces;
}

type ClipPiece = {
  text: string;
  mention?: boolean;
  referenceId?: string;
};
/**
 * 编辑框里画什么。除了 @ 的，每一镜里第一次写到人物、场景或道具的名字，而且这一镜
 * 真的会用它的图时，也画成小图。文字本身不变。
 */
export function clipView(
  text: string,
  { references, direction }: Pick<VideoBoardCard, "references" | "direction">
): ClipPiece[] {
  const shots = direction?.shots;
  const byShot = shots?.some(({ referenceIds }) => referenceIds);
  const images = references
    .filter(({ type, name }) => type === "image" && name.length > 1)
    .sort((a, b) => b.name.length - a.name.length);
  const result: ClipPiece[] = [];
  let shot = -1;
  let seen = new Set<string>();
  // 同名的两张图分不清是哪一张，不画。
  const usable = () =>
    images.filter(
      ({ id, name }) =>
        !seen.has(name) &&
        images.filter((item) => item.name === name).length === 1 &&
        (shot < 0 || !byShot || shots?.[shot]?.referenceIds?.includes(id))
    );
  for (const line of text.split(/(?<=\n)/u)) {
    const head = videoBoardShotLine(line);
    if (head) {
      shot++;
      seen = new Set();
    }
    const pieces: ClipPiece[] = clipPieces(line, references);
    // 这一行已经 @ 了它，名字就不再画一遍。
    for (const { referenceId } of pieces) {
      const ref = references.find(({ id }) => id === referenceId);
      if (ref) seen.add(ref.name);
    }
    for (const piece of pieces) {
      let rest = piece.text;
      while (!piece.mention && rest) {
        const next = usable()
          .map((ref) => ({ ref, at: rest.indexOf(ref.name) }))
          .filter(({ at }) => at >= 0)
          .sort((a, b) => a.at - b.at)[0];
        if (!next) break;
        seen.add(next.ref.name);
        if (next.at) result.push({ text: rest.slice(0, next.at) });
        result.push({
          text: next.ref.name,
          mention: true,
          referenceId: next.ref.id,
        });
        rest = rest.slice(next.at + next.ref.name.length);
      }
      if (rest) result.push({ ...piece, text: rest });
    }
  }
  return result;
}

/** 句子里的引用怎么显示：人、地方和东西用图名，声音写明是谁的。 */
export const mentionName = (reference: VideoBoardReference) =>
  reference.type === "voice"
    ? `${reference.name}的声音`
    : (reference.title ?? reference.name);
