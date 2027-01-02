import { resolveStyleId } from "@/lib/prompts/style-packs";
import { stableHash } from "@/lib/stable-hash";
import type { TimedDocument } from "@/lib/timed-storyboard";
import type { VideoBoardCard, VideoBoardDocument } from "@/lib/video-board";
import { storyboardVideoCards } from "@/lib/video-board-file";
import { parseVideoBoardMentions } from "@/lib/video-board-references";
import { CREATION_PICTURE_ONLY } from "./creation-picture-only";

// 早期工作区继承了通用模板的 anime。只在创作任务明确要求实拍时纠正该默认值。
export function episodeStyle(brief: string, saved?: string) {
  const explicit = /写实|真人|实拍|photoreal|live[- ]?action/i.test(brief);
  return !saved || (saved === "anime" && explicit) ? brief : saved;
}

const graphicStyle =
  /(?:动画|动漫|卡通|漫画|二次元|日漫|手绘|插画|赛璐璐)(?:式|化)?(?:画风|风格|风|渲染|质感|效果)|(?:画风|风格|渲染方式)[为是：: ]*(?:动画|动漫|卡通|漫画|二次元|日漫|手绘|插画)|\banime\s+style\b/iu;
export function conflictsWithLiveAction(text: string) {
  return text
    .split(/[，。；,;\n]/u)
    .some(
      (part) =>
        graphicStyle.test(part) &&
        !/(?:禁止|避免|不要|不得|拒绝|严禁|杜绝|不可)/u.test(part)
    );
}
export const nativeDialogue = "声音与画面同步生成，成片须带原生音轨。";
export function screenStyle(style: string) {
  return resolveStyleId(style) === "realistic"
    ? "全片统一真人实拍，真实演员、自然皮肤纹理、真实布料、实景光影，人物外貌与参考照片一致，换场及闪回均保持同一摄影质感。"
    : "全片沿用同一画风：" + style + "。";
}

/** 音效里抄了台词时，成片会把同一句说两遍。 */
function repeatsDialogue(sfx: string, dialogue: string) {
  const plain = (text: string) => text.replace(/[^\p{L}\p{N}]/gu, "");
  const sound = plain(sfx);
  return dialogue
    .split(/[，。！？；、,.!?;…\n]/u)
    .map(plain)
    .some((part) => part.length > 1 && sound.includes(part));
}

// 仅处理导演提供的场景说明。原稿、对白、表演和资产名称从不做全局替换。
export function episodeVideoCards(
  document: TimedDocument,
  defaults: VideoBoardDocument["defaults"],
  style: string,
  voiceAges: ReadonlyMap<string, string>,
  options?: { staged?: boolean }
) {
  const live = resolveStyleId(style) === "realistic";
  const boards = document.boards.map((board) => ({
    ...board,
    scenes: board.scenes.map((scene) => ({
      ...scene,
      anchor: live
        ? scene.anchor?.replace(/[^，。；,;\n]+/gu, (part) =>
            conflictsWithLiveAction(part) ? "真人实拍" : part
          )
        : scene.anchor,
      segments: scene.segments.map((segment) => ({
        ...segment,
        shots: segment.shots.map((shot) => {
          const d = shot.direction;
          const audio = d?.audio;
          // 旧版将同一句话复制到正文、同期声和音效。对白只从有署名的原文读取一次。
          return {
            ...shot,
            sound: audio || shot.dialogue ? "" : shot.sound,
            direction:
              d && audio
                ? {
                    ...d,
                    audio: {
                      ...audio,
                      music: "无",
                      sfx:
                        shot.dialogue &&
                        !(
                          options?.staged &&
                          !repeatsDialogue(audio.sfx, shot.dialogue)
                        )
                          ? "仅保留与动作同步的自然声，不重复台词"
                          : audio.sfx,
                    },
                  }
                : d,
          };
        }),
      })),
    })),
  }));
  const segments = boards.flatMap((b) => b.scenes.flatMap((s) => s.segments));
  return storyboardVideoCards({ ...document, boards }, defaults, options).map(
    (card, index) => {
      const shots = segments[index].shots;
      // 不改分镜时间码。极短场次只在视频请求端留足收尾，避免低于通道最短时长。
      if (card.duration < 4) card = { ...card, duration: 4 };
      if (
        live &&
        shots.some((s) =>
          conflictsWithLiveAction(
            [
              s.visual,
              s.lighting,
              s.camera,
              s.direction?.intent,
              s.direction?.performance,
            ].join("\n")
          )
        )
      )
        throw Error(
          "第 " + (index + 1) + " 段有与真人实拍冲突的画风要求，请先核对分镜。"
        );
      const speakers = [
        ...new Set(
          shots.flatMap(({ dialogue, speaker }) => {
            if (!dialogue || !speaker) return [];
            // 表演提示留在署名台词里。查声线先认完整角色名，再回退到已建档的姓名。
            const name = speaker.replace(/[（(【\[].*$/u, "").trim();
            return [
              !voiceAges.has(speaker) && voiceAges.has(name) ? name : speaker,
            ];
          })
        ),
      ];
      const voices = speakers.map((name) => {
        const age = voiceAges.get(name);
        return name + (age ? "（" + age + "）" : "");
      });
      const sound = shots.some((s) => s.dialogue)
        ? "按镜头顺序逐字说出普通话对白，每句仅说一次。画内只让发言人开口，口型同步；画外声和旁白不让画内人跟读。严禁串角、吞字或旁人抢念。" +
          (voices.length
            ? "声线按角色固定：" +
              voices.join("、") +
              "，依人物年龄和身份自然发声，同一人物跨镜保持音高、音色和口音。"
            : "")
        : "本段没有台词，只保留与场景同步的环境和动作声。";
      const prompt = [
        screenStyle(style),
        nativeDialogue +
          sound +
          (card.duration > 20 && shots.some((s) => s.dialogue)
            ? "用中文逐句说出对白，按换气或句间停顿分为 10–15 秒的小段，无缝拼接为完整一段。保持声线、音量、口型和动作连贯，不截断或重复尾句。"
            : "") +
          "现场声低于人声，不加配乐、字幕或解说。不朗读镜头说明、角色名和括号内的表演提示。",
        "参考图只作身份和空间对照，不拼图、不分屏。严格按" +
          card.duration +
          "秒完成本段，保证末句及收尾动作完整。",
        card.prompt,
      ].join("\n\n");
      if (prompt.length > 48000)
        throw Error("本段含声画要求的提示词过长，请拆分后再生成。");
      return { ...card, prompt };
    }
  );
}

// 只升级原导入文本，允许作者在开头点选本卡图片。其余手工改动留在画板，交由作者处理。
export function upgradeSilentCard(
  card: VideoBoardCard,
  original: VideoBoardCard,
  updated: VideoBoardCard
): VideoBoardCard | undefined {
  const tail = original.prompt + "\n" + CREATION_PICTURE_ONLY;
  if (
    !card.prompt.endsWith(tail) ||
    !card.version ||
    card.predecessorCardId ||
    card.startImageReferenceId ||
    card.duration !== original.duration ||
    card.aspectRatio !== original.aspectRatio ||
    stableHash(card.shotSources ?? []) !==
      stableHash(original.shotSources ?? [])
  )
    return;
  const prefix = card.prompt.slice(0, -tail.length);
  const { occurrences, unresolved } = parseVideoBoardMentions(
    prefix,
    card.references
  );
  if (unresolved.length || occurrences.map((o) => o.alias).join("") !== prefix)
    return;
  const strip = (value: VideoBoardCard) =>
    value.direction?.shots.map(({ referenceIds: _ids, ...shot }) => shot) ?? [];
  // 部分静音卡由已绑定人物的画板另存，交接依据仍为该次导入的原生声音版本。
  // 仅允许整套依据逐镜完全匹配，手改的声音、动作、来源或镜头均不覆盖。
  const saved = stableHash(strip(card));
  const bound = strip(original).map((shot, i) => ({
    ...shot,
    continuityPlan: updated.direction?.shots[i]?.continuityPlan,
  }));
  if (saved !== stableHash(strip(original)) && saved !== stableHash(bound))
    return;
  return {
    ...card,
    version: card.version + 1,
    prompt: prefix + updated.prompt,
    direction: updated.direction && {
      shots: updated.direction.shots.map((shot, i) => ({
        ...shot,
        referenceIds: card.direction?.shots[i].referenceIds,
      })),
    },
  };
}
