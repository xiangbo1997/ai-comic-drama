import {
  compileMuseTaskPrompt,
  planMuseGeneration,
} from "@/lib/muse-task-planner";
import { syncShots } from "@/lib/clip-prompt";
import { cleanImageName } from "@/lib/assets/image-name";
import type { AssetSetMember } from "@/lib/assets/sets";
import type { VideoBoardCard, VideoBoardReference } from "@/lib/video-board";
import { syncAssetLines } from "@/lib/video-board-shot-mentions";
import {
  assetNameKey,
  linkMissingAssets,
} from "@/lib/video-board-import-assets";
import {
  allocateVideoBoardReference,
  parseVideoBoardMentions,
  type VideoBoardReferenceCandidate,
} from "@/lib/video-board-references";

/** 只有原文还是编排算出来的样子，换图后才能重算。改过的字不覆盖。 */
function musePrompt(card: VideoBoardCard) {
  const plan = planMuseGeneration(card);
  if (!plan || plan.tasks.length !== 1)
    throw new Error("这一段的镜头要先拆开，再换素材。");
  return {
    plan,
    prompt: compileMuseTaskPrompt(card, plan.tasks[0]),
  };
}
function planned(card: VideoBoardCard) {
  if (!card.generationPlan || card.promptEdited) return false;
  try {
    return musePrompt(card).prompt === card.prompt;
  } catch {
    return false;
  }
}

/** 作者改过编排写的文字后，还能用回导演写的。 */
export function restoreDirectorText(card: VideoBoardCard): VideoBoardCard {
  const { promptEdited: _, ...rest } = card;
  const { plan, prompt } = musePrompt(rest);
  return { ...rest, generationPlan: plan, prompt };
}

/** 正文、逐镜勾选和 Muse 编排跟着参考图一起更新，三处保持一致。 */
function settle(next: VideoBoardCard, recompute: boolean): VideoBoardCard {
  if (recompute) {
    const { plan, prompt } = musePrompt(next);
    return { ...next, generationPlan: plan, prompt };
  }
  return { ...next, prompt: syncAssetLines(next) };
}

/** 把句子里提到这张图的地方都换掉。资产行由 settle 重算。 */
function replaceMentions(
  card: VideoBoardCard,
  referenceId: string,
  text: (before: string) => string,
  asset: string
) {
  let { prompt } = card;
  for (const { start, end } of parseVideoBoardMentions(prompt, card.references)
    .occurrences.filter((item) => item.referenceId === referenceId)
    .reverse()) {
    const line = prompt.slice(prompt.lastIndexOf("\n", start - 1) + 1, start);
    const inAssets = /^本[镜段]资产：/u.test(line);
    const wrapped = /[（(]\s*$/u.exec(line);
    const closing = /^\s*[）)]/u.exec(prompt.slice(end));
    const before = wrapped && closing ? line.slice(0, wrapped.index) : line;
    const value = inAssets ? asset : text(before);
    // “王秀莲（@王秀莲-常态）”去掉图时，括号一起去掉。
    const bare = !value && wrapped && closing;
    prompt =
      prompt.slice(0, bare ? start - wrapped[0].length : start) +
      value +
      prompt.slice(bare ? end + closing[0].length : end);
  }
  return prompt;
}

/** 新加的图放进提到它的镜头。哪一镜都没提到时，整段都参考。 */
function joinShots(card: VideoBoardCard, added: VideoBoardReference[]) {
  const shots = card.direction?.shots;
  const pictures = added.filter((ref) => ref.type === "image");
  // 没有逐镜勾选过的画板，整段参考图本来就会一起发。
  if (
    !shots ||
    !pictures.length ||
    (!card.generationPlan &&
      !/^本镜资产：/mu.test(card.prompt) &&
      !shots.some((shot) => shot.referenceIds))
  )
    return card.direction;
  const spoken = shots.map((shot) => {
    const { referenceIds: _, ...rest } = shot;
    return JSON.stringify(rest);
  });
  return {
    shots: shots.map((shot, index) => {
      const ids = pictures
        .filter(
          ({ name }) =>
            spoken[index].includes(name) ||
            !spoken.some((text) => text.includes(name))
        )
        .map(({ id }) => id);
      return ids.length
        ? {
            ...shot,
            referenceIds: [...new Set([...(shot.referenceIds ?? []), ...ids])],
          }
        : shot;
    }),
  };
}

export function addClipAsset(
  card: VideoBoardCard,
  candidate: VideoBoardReferenceCandidate
): VideoBoardCard {
  if (card.references.length >= 80)
    throw new Error("这一段的参考素材已满，先去掉不用的。");
  const reference = allocateVideoBoardReference(card.references, {
    ...candidate,
    manual: true,
  });
  if (card.references.some(({ id }) => id === reference.id)) return card;
  const next = {
    ...markUnused(card, reference, false),
    references: [...card.references, reference],
  };
  return settle(
    { ...next, direction: joinShots(next, [reference]) },
    planned(card)
  );
}

/** 换成同一样东西的另一张图，比如换一身衣服。名字、台词和动作不变。 */
export function swapClipAsset(
  card: VideoBoardCard,
  referenceId: string,
  candidate: VideoBoardReferenceCandidate
): VideoBoardCard {
  const old = card.references.find(({ id }) => id === referenceId);
  if (!old || old.type !== candidate.type)
    throw new Error("这样素材已经不在这一段里，请刷新后再换。");
  if (old.assetId !== candidate.assetId) {
    const removed = removeClipAsset(card, referenceId);
    const added = addClipAsset(removed, candidate);
    const ref = added.references.find(
      ({ type, mediaId }) =>
        type === candidate.type && mediaId === candidate.mediaId
    );
    if (!ref || ref.type !== "image" || planned(card)) return added;
    // 句子里原来写着它的地方，换成新的这一样。
    const prompt = replaceMentions(
      card,
      referenceId,
      () => ref.alias,
      ref.alias
    );
    const next = { ...added, prompt };
    return settle({ ...next, direction: syncShots(next) }, false);
  }
  const recompute = planned(card);
  // 句子里的名字跟着图一起换，“@王秀莲-常态”变成“@王秀莲-雨衣”。
  const others = card.references.filter(({ id }) => id !== referenceId);
  const { id, alias } = allocateVideoBoardReference(others, candidate);
  if (others.some((ref) => ref.id === id))
    throw new Error("这张图已经在这一段里了。");
  const next: VideoBoardReference = {
    ...old,
    alias,
    name: candidate.name,
    title: candidate.title,
    mediaId: candidate.mediaId,
    contentHash: candidate.contentHash,
    variantId: candidate.variantId,
    revisionId: candidate.revisionId,
    purpose: candidate.purpose,
    imageLayout: candidate.imageLayout,
    manual: old.manual || candidate.mediaId !== old.mediaId || undefined,
  };
  // 四个角度的拼图不能当开场画面。
  const start =
    card.startImageReferenceId === referenceId && candidate.imageLayout
      ? undefined
      : card.startImageReferenceId;
  return settle(
    {
      ...card,
      prompt: recompute
        ? card.prompt
        : replaceMentions(card, referenceId, () => alias, alias),
      startImageReferenceId: start,
      references: card.references.map((ref) =>
        ref.id === referenceId ? next : ref
      ),
    },
    recompute
  );
}

export function removeClipAsset(
  card: VideoBoardCard,
  referenceId: string
): VideoBoardCard {
  const recompute = planned(card);
  const gone = card.references.find(({ id }) => id === referenceId);
  // 去掉图以后句子还要读得通，留下人物或东西的名字。
  const prompt =
    recompute || !gone
      ? card.prompt
      : replaceMentions(
          card,
          referenceId,
          (before) =>
            gone.type === "voice" || before.endsWith(gone.name)
              ? ""
              : gone.name,
          ""
        );
  return settle(
    {
      ...(gone ? markUnused(card, gone, true) : card),
      prompt,
      references: card.references.filter(({ id }) => id !== referenceId),
      startImageReferenceId:
        card.startImageReferenceId === referenceId
          ? undefined
          : card.startImageReferenceId,
      ...(card.muse?.endImageId === referenceId && {
        muse: { ...card.muse, endImageId: undefined },
      }),
      ...(card.direction && {
        direction: {
          shots: card.direction.shots.map((shot) =>
            shot.referenceIds
              ? {
                  ...shot,
                  referenceIds: shot.referenceIds.filter(
                    (id) => id !== referenceId
                  ),
                }
              : shot
          ),
        },
      }),
    },
    recompute
  );
}

/** 素材库里改了名，或者以前存的“@名字-1”，换成现在的图名。拍过的片段不动，免得要重拍。 */
export function syncImageNames(
  cards: VideoBoardCard[],
  catalog: VideoBoardReferenceCandidate[],
  shot: Set<string>
) {
  const named = new Map(catalog.map((item) => [item.mediaId, item]));
  return cards.map((card) => {
    if (shot.has(card.id)) return card;
    try {
      return card.references.reduce((value, ref) => {
        const now = ref.type === "image" && named.get(ref.mediaId);
        if (!now || !now.title || now.title === ref.title) return value;
        return swapClipAsset(value, ref.id, {
          ...ref,
          title: now.title,
        });
      }, card);
    } catch {
      return card;
    }
  });
}

/** 改站位、镜头和每一镜参考哪几张图。编排写的文字跟着重写，作者改过的字不动。 */
export function directClip(
  card: VideoBoardCard,
  direction: VideoBoardCard["direction"]
): VideoBoardCard {
  const next = { ...card, direction };
  try {
    return settle(next, planned(card));
  } catch {
    // 正在填、还没填完时先存下来，检查会说明缺什么。
    return next;
  }
}

/** 导演台改好站位和镜头后写回。作者亲手改过的字先留着，同意重排（overwrite）才换掉。 */
export function stageClip(
  card: VideoBoardCard,
  change: Pick<VideoBoardCard, "direction" | "stage">,
  overwrite = false
): { card: VideoBoardCard; kept: boolean } {
  const own = ownWords(card);
  const next = { ...card, ...change };
  if (!card.generationPlan || (own && !overwrite))
    return { card: next, kept: own };
  try {
    return { card: restoreDirectorText(next), kept: false };
  } catch {
    return { card: next, kept: false };
  }
}
/** 编排写的文字被作者改过。 */
export const ownWords = (card: VideoBoardCard) =>
  !!card.generationPlan && !planned(card);

/** 给这一段里自己传的图改名，句子里的名字一起变。 */
export function renameClipAsset(
  card: VideoBoardCard,
  referenceId: string,
  name: string
): VideoBoardCard {
  const ref = card.references.find(({ id }) => id === referenceId);
  const title = cleanImageName(name);
  if (!ref || !title) throw new Error("请写一个名字。");
  return swapClipAsset(card, referenceId, { ...ref, name: title, title });
}

/** 作者说过这一段不用它。 */
function skipped(
  cards: VideoBoardCard[],
  item: Parameters<typeof linkMissingAssets>[1][number]
) {
  return cards
    .find(({ id }) => id === item.cardId)
    ?.unusedAssets?.some(
      (unused) => assetNameKey(unused) === assetNameKey(item)
    );
}

/** 记下或取消“这一段不用它”，自动补图时照着来。 */
export function markUnused(
  card: VideoBoardCard,
  { kind, name }: Pick<VideoBoardReference, "kind" | "name">,
  unused: boolean
): VideoBoardCard {
  if (!kind) return card;
  const rest = (card.unusedAssets ?? []).filter(
    (item) => assetNameKey(item) !== assetNameKey({ kind, name })
  );
  const list = unused ? [...rest, { kind, name }].slice(-80) : rest;
  return { ...card, unusedAssets: list.length ? list : undefined };
}

/** 把后来做好的同名素材补进缺它的片段。 */
export function linkClipAssets(
  cards: VideoBoardCard[],
  missing: Parameters<typeof linkMissingAssets>[1],
  catalog: AssetSetMember[]
) {
  const { added, cards: linked } = linkMissingAssets(
    cards,
    missing.filter((item) => !skipped(cards, item)),
    catalog
  );
  if (!added) return { added, cards };
  return {
    added,
    cards: linked.map((next, index) => {
      const card = cards[index];
      if (next === card) return card;
      const fresh = next.references.filter(
        ({ id }) => !card.references.some((ref) => ref.id === id)
      );
      try {
        return settle(
          { ...next, direction: joinShots(next, fresh) },
          planned(card)
        );
      } catch {
        return card;
      }
    }),
  };
}

/** 图名，页面和对话里都这么叫。旧数据没有图名时写“名字，样子”。 */
export const imageLabel = (
  image: Pick<
    VideoBoardReferenceCandidate,
    "name" | "title" | "purpose" | "imageLayout"
  >
) =>
  image.title ??
  `${image.name}，${lookLabel(image.purpose, !!image.imageLayout)}`;

/** 一张图是哪个样子。 */
const lookLabel = (purpose?: string, sheet?: boolean) =>
  sheet
    ? "四个角度拼一张"
    : !purpose || purpose === "主参考"
      ? "主图"
      : purpose;
