import type { AssetSetMember } from "./assets/sets";
import { assetSetVoice } from "./assets/sets";
import type { VideoBoardCard } from "./video-board";
import type { MuseBoard, MuseMedia } from "./video-board-muse";
import { MUSE_VIDEO_MAX_REFERENCES } from "./muse2api-settings";
import { compileMuseTaskPrompt, museShotLines } from "./muse-task-planner";
import { compileVideoBoardCardPrompt } from "./video-board-shot-mentions";

/** 约 11 秒的中性口语，含陈述和问句，不带情绪，供 Muse 参考嗓音。 */
export const VOICE_SAMPLE_TEXT =
  "今天早上我出门买菜，路上碰见了老邻居，就站着聊了一会儿。你吃过饭没有？要是还没吃，就一起坐下来，慢慢吃，慢慢说。";
/** 换样本文字时一并改动，旧样本继续可用。 */
export const VOICE_SAMPLE_VERSION = 1;

export type MuseVoiceSpeaker = {
  assetId: string;
  name: string;
  cards: number;
  voiceName?: string;
};
export type MuseVoiceSample = { assetId: string; media: MuseMedia };

/** 本卡用原声说话的角色。后期配音、编辑和续拍的卡片不需要样本。 */
export function museCardSpeakers(card: VideoBoardCard) {
  const found = new Map<string, string>();
  if (!card.generationPlan || card.muse?.mode) return found;
  const shots = card.direction?.shots ?? [];
  if (shots.some((s) => s.continuityPlan?.audioMode === "post_dub"))
    return found;
  for (const shot of shots)
    for (const line of museShotLines(shot, "")) {
      const actor = shot.continuityPlan?.cast.find(
        (c) => c.id === line.speakerId
      );
      if (actor) found.set(actor.id, actor.name);
    }
  return found;
}

const hasVoice = (card: VideoBoardCard, name: string) =>
  !!card.muse?.media.some(
    (m) => m.kind === "audio" && (!m.role || m.role === name)
  );

/** 还缺声音样本的说话角色，按出现顺序。 */
export function missingVoiceSpeakers(
  cards: readonly VideoBoardCard[],
  assets: readonly AssetSetMember[]
): MuseVoiceSpeaker[] {
  const speakers = new Map<string, MuseVoiceSpeaker>();
  for (const card of cards)
    for (const [assetId, name] of museCardSpeakers(card)) {
      if (hasVoice(card, name)) continue;
      const known = speakers.get(assetId);
      if (known) {
        known.cards++;
        continue;
      }
      const member = assets.find((a) => a.assetId === assetId);
      const voice = member && assetSetVoice(member);
      speakers.set(assetId, {
        assetId,
        name,
        cards: 1,
        ...(voice && { voiceName: voice.name }),
      });
    }
  return [...speakers.values()];
}

/** 附件改变会影响旧版正文能写多少细节。正文未经作者改动时一并重写，否则原样保留。 */
export function withMuseMedia(
  card: VideoBoardCard,
  muse: MuseBoard | undefined
): VideoBoardCard {
  const next = { ...card, muse };
  const task = card.generationPlan?.tasks[0];
  if (!task || !card.direction) return next;
  try {
    if (compileMuseTaskPrompt(card, task) === card.prompt)
      next.prompt = compileMuseTaskPrompt(next, task);
  } catch {
    // 正文无法复算时保留原文，由提交前核对给出原因。
  }
  return next;
}

/** 把样本挂到对应角色说话的卡片。已有声音不替换，放不下或音色撞车时写明原因。 */
export function attachVoiceSamples(
  cards: readonly VideoBoardCard[],
  samples: readonly MuseVoiceSample[],
  locked: (card: VideoBoardCard) => boolean = () => false,
  eligible: (card: VideoBoardCard) => boolean = () => true
) {
  const byAsset = new Map(samples.map((s) => [s.assetId, s.media]));
  const skipped: string[] = [];
  let attached = 0;
  const next = cards.map((card) => {
    if (!eligible(card)) return card;
    let current = card;
    for (const [assetId, name] of museCardSpeakers(card)) {
      const media = byAsset.get(assetId);
      if (!media || hasVoice(current, name)) continue;
      const where = "「" + card.title + "」";
      if (locked(card)) {
        skipped.push(where + "正在生成，未改动");
        break;
      }
      const list = current.muse?.media ?? [];
      const same = list.find((m) => m.id === media.id);
      if (same) {
        skipped.push(
          where + name + "和" + (same.role ?? "另一人") + "用同一音色，只挂一份"
        );
        continue;
      }
      let images: number;
      try {
        images =
          compileVideoBoardCardPrompt(current, "muse2api").attachments.length +
          Number(!current.startImageReferenceId);
      } catch {
        skipped.push(where + "提示词或参考图需先核对");
        break;
      }
      if (images + list.length >= MUSE_VIDEO_MAX_REFERENCES) {
        skipped.push(where + "附件已满 10 个，" + name + "没有挂上");
        continue;
      }
      current = withMuseMedia(current, {
        ...current.muse,
        media: [...list, { ...media, role: name }],
      });
      attached++;
    }
    return current;
  });
  return { cards: next, attached, skipped };
}
