import type { VideoBoardCard, VideoBoardReference } from "./video-board";

/** 白模图当构图参考时的用途名，提示词按它写清“只照位置”。 */
export const STAGE_IMAGE_PURPOSE = "站位白模";
export const STAGE_IMAGE_DUTY =
  "只照人物的位置、大小、朝向和镜头角度，灰色房间和彩色假人不出现在成片里，人物长相、衣服和场景照其他参考图";
/** 白模视频的文件名里带着它，提示词按它写清“只照运镜”。 */
export const STAGE_VIDEO_NAME = "白模预演";
export const STAGE_VIDEO_DUTY =
  " 是灰模预演，只照运镜、走位和时间，不出现圆柱和灰色房间。";
export const STAGE_FRAME_PURPOSE = "站位首帧";
export const PREVIS_FPS = 15;
export const PREVIS_MAX_SECONDS = 60;

export type StageFrameQuote = {
  cost: number;
  model: string;
  /** 会一起发给图片模型的素材，白模图不算在里面。 */
  used: string[];
  /** 图片模型放不下的素材，只写进文字。 */
  skipped: string[];
  hash: string;
};

/** 真实首帧要带的素材：画面里的人在前，场景在后，再是道具。一个人只带一张。 */
export function stageFrameReferences(
  card: VideoBoardCard,
  visible: string[],
  capacity: number
) {
  const seen = new Set<string>();
  const pictures = card.references.filter((ref) => {
    const key = `${ref.kind}:${ref.name}`;
    if (
      ref.type !== "image" ||
      !ref.kind ||
      !ref.mediaId ||
      !ref.contentHash ||
      // 以前画的首帧、白模图不再当素材。
      ref.id === card.startImageReferenceId ||
      ref.purpose === STAGE_IMAGE_PURPOSE ||
      ref.purpose?.startsWith(STAGE_FRAME_PURPOSE) ||
      (ref.kind === "character" && !visible.includes(ref.name)) ||
      seen.has(key)
    )
      return false;
    seen.add(key);
    return true;
  });
  const rank = { character: 0, location: 1, prop: 2 };
  const wanted = pictures.sort((a, b) => rank[a.kind!] - rank[b.kind!]);
  // 人再多也给场景留一张，不然背景会自己编。
  const place = wanted.find(({ kind }) => kind === "location");
  const room = Math.max(0, capacity);
  let used = wanted.slice(0, room);
  if (place && room > 1 && !used.includes(place))
    used = [...used.slice(0, room - 1), place];
  return { used, skipped: wanted.filter((ref) => !used.includes(ref)) };
}

/** 把新画的首帧或白模图放进这一段。同一个用途只留最新一张。 */
export function attachStageImage(
  card: VideoBoardCard,
  reference: VideoBoardReference,
  { start, shot }: { start: boolean; shot: number }
): VideoBoardCard {
  const gone = new Set(
    card.references
      .filter(
        ({ id, purpose }) =>
          (purpose && purpose === reference.purpose) ||
          // 换上新的开场画面，以前在这里画的那张就不留了。
          (start &&
            id === card.startImageReferenceId &&
            purpose?.startsWith(STAGE_FRAME_PURPOSE)) ||
          id === reference.id
      )
      .map(({ id }) => id)
  );
  const references = card.references.filter(({ id }) => !gone.has(id));
  const names = new Set(references.map(({ alias }) => alias.slice(1)));
  const base = reference.name.slice(0, 120);
  let n = 1;
  while (names.has(`${base}-${n}`)) n++;
  // 换回旧图时名字不变，文字里的引用才对得上。
  const added = names.has(reference.alias.slice(1))
    ? { ...reference, alias: `@${base}-${n}` }
    : reference;
  const shots = card.direction?.shots;
  // 逐镜勾过参考图的片段，要放进这一镜才会发出去。起始画面单独发，不用勾。
  const picked = shots?.some(({ referenceIds }) => referenceIds);
  const next: VideoBoardCard = {
    ...card,
    references: [...references, added],
    ...(picked && {
      direction: {
        shots: shots!.map((item, i) => {
          const ids = item.referenceIds?.filter((id) => !gone.has(id));
          if (!start && i === shot)
            return { ...item, referenceIds: [...(ids ?? []), added.id] };
          return ids ? { ...item, referenceIds: ids } : item;
        }),
      },
    }),
  };
  if (start) {
    // 开场画面和“接着上一段拍”只能选一个。
    next.startImageReferenceId = added.id;
    delete next.predecessorCardId;
  } else if (gone.has(card.startImageReferenceId ?? ""))
    delete next.startImageReferenceId;
  return next;
}
