import { museDirections } from "./video-board-muse";
import type { VideoBoardCard } from "./video-board";
import { compileVideoBoardPrompt } from "./video-board-references";

const shotLabel = "本镜资产：";
const segmentLabel = "本段资产：";
const noPicture = "无匹配图，仅按本镜描述拍摄，不带入其他镜头的场景和人物。";

function hasEpisodeMentions(prompt: string) {
  return /^(?:本镜|本段)资产：/mu.test(prompt);
}

export function assetLine(card: VideoBoardCard, ids?: string[]) {
  const images = card.references.filter((ref) => ref.type === "image");
  if (!ids) return segmentLabel + images.map((ref) => ref.alias).join(" ");
  const aliases = [...new Set(ids)].map((id) => {
    const image = images.find((ref) => ref.id === id);
    if (!image) throw new Error("本镜参考图已变化，请重新核对导演设置。");
    return image.alias;
  });
  return shotLabel + (aliases.join(" ") || noPicture);
}

// 取消勾选再选回时，选中顺序可能改变。图号只由附件顺序决定，别名中可以含空格。
function sameImages(actual: string | undefined, expected: string) {
  if (actual === expected) return true;
  if (!actual || (!expected.includes("@") && !expected.includes("＠")))
    return false;
  const tokens = (line: string) =>
    line
      .split(/(?=[@＠])/u)
      .map((token) => token.trim())
      .sort();
  return JSON.stringify(tokens(actual)) === JSON.stringify(tokens(expected));
}

// 导演设置和可编辑的正文都可改图。两处不一致时，不能默默按其中一份扣费。
export function episodeMentionIssue(card: VideoBoardCard) {
  if (!hasEpisodeMentions(card.prompt)) return;
  const lines = card.prompt.split(/\r?\n/u);
  const shots = card.direction?.shots;
  if (!shots) {
    if (!sameImages(lines[0], assetLine(card)))
      return "请核对本段资产行的 @ 引用与已选参考图。";
    return;
  }
  const headings = lines.flatMap((line, index) =>
    /^镜头 \d+：$/u.test(line) ? [index] : []
  );
  if (
    headings.length !== shots.length ||
    lines.filter((line) => line.startsWith(shotLabel)).length !== shots.length
  )
    return "请核对正文镜头数量，每镜标题下保留一行本镜资产。";
  for (const [i, shot] of shots.entries()) {
    const index = headings[i];
    if (
      lines[index] !== "镜头 " + (i + 1) + "：" ||
      !sameImages(lines[index + 1], assetLine(card, shot.referenceIds ?? []))
    )
      return (
        "镜头 " +
        (i + 1) +
        " 的 @ 引用和导演设置不一致，请核对本镜资产行与勾选的参考图。"
      );
  }
}

// 草稿预览、核价和下单使用同一份槽位和用途说明。历史任务仍按冻结的编译器版本复算。
export function compileVideoBoardCardPrompt(
  card: VideoBoardCard,
  protocol?: string | null
) {
  const conflict = episodeMentionIssue(card);
  if (conflict) throw new Error(conflict);
  const compiled = compileVideoBoardPrompt(card.prompt, card.references, {
    endImageId: card.muse?.endImageId,
    compilerVersion: card.muse
      ? "video-board-muse-v5"
      : protocol === "muse2api" && hasEpisodeMentions(card.prompt)
        ? "video-board-muse-v4"
        : undefined,
    direction: card.direction,
    startImageReferenceId: card.startImageReferenceId,
    slotOffset: card.predecessorCardId ? 1 : 0,
  });
  const notes = museDirections(card, compiled.attachments, protocol);
  if (notes) compiled.submissionPrompt += "\n\n" + notes;
  return compiled;
}
