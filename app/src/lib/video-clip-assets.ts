import {
  compileMuseTaskPrompt,
  planMuseGeneration,
} from "@/lib/muse-task-planner";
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
  if (!card.generationPlan) return false;
  try {
    return musePrompt(card).prompt === card.prompt;
  } catch {
    return false;
  }
}

/** 正文、逐镜勾选和 Muse 编排跟着参考图一起更新，三处保持一致。 */
function settle(next: VideoBoardCard, recompute: boolean): VideoBoardCard {
  if (recompute) {
    const { plan, prompt } = musePrompt(next);
    return { ...next, generationPlan: plan, prompt };
  }
  return { ...next, prompt: syncAssetLines(next) };
}

/** 导演台改好站位和镜头后写回。Muse 编排的文字跟着重算，作者亲手改过的字不盖掉。 */
export function directClip(
  card: VideoBoardCard,
  change: Pick<VideoBoardCard, "direction" | "stage">,
  overwrite = false
): { card: VideoBoardCard; kept: boolean } {
  const own = !!card.generationPlan && !planned(card);
  const next = { ...card, ...change };
  if (!card.generationPlan || (own && !overwrite))
    return { card: next, kept: own };
  return { card: settle(next, true), kept: false };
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
    return addClipAsset(removed, candidate);
  }
  const recompute = planned(card);
  const next: VideoBoardReference = {
    ...old,
    mediaId: candidate.mediaId,
    contentHash: candidate.contentHash,
    variantId: candidate.variantId,
    revisionId: candidate.revisionId,
    purpose: candidate.purpose,
    imageLayout: candidate.imageLayout,
    manual: true,
  };
  // 四个角度的拼图不能当开场画面。
  const start =
    card.startImageReferenceId === referenceId && candidate.imageLayout
      ? undefined
      : card.startImageReferenceId;
  return settle(
    {
      ...card,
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
  let prompt = card.prompt;
  if (!recompute)
    for (const item of parseVideoBoardMentions(prompt, card.references)
      .occurrences.filter((found) => found.referenceId === referenceId)
      .sort((a, b) => b.start - a.start))
      prompt = prompt.slice(0, item.start) + prompt.slice(item.end);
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

/** 一张图在页面和对话里叫什么。 */
export const lookLabel = (purpose?: string, sheet?: boolean) =>
  sheet
    ? "四个角度拼一张"
    : !purpose || purpose === "主参考"
      ? "主图"
      : purpose;
