import { museDirections } from "./video-board-muse";
import type { VideoBoardCard } from "./video-board";
import { compileVideoBoardPrompt } from "./video-board-references";
import {
  compileMuseTaskPrompt,
  museUnitPromptLimit,
  planMuseGeneration,
  withoutSampledVoices,
} from "./muse-task-planner";
import { directedPrompt, videoPromptProfile } from "./video-prompt-profiles";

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

/** 参考图变了以后，重写正文里的资产行。别的字不动。 */
export function syncAssetLines(card: VideoBoardCard) {
  if (!hasEpisodeMentions(card.prompt)) return card.prompt;
  const shots = card.direction?.shots;
  let index = -1;
  return card.prompt
    .split("\n")
    .map((line) => {
      if (line.startsWith(segmentLabel)) return assetLine(card);
      if (/^镜头 \d+：\r?$/u.test(line)) index++;
      if (line.startsWith(shotLabel) && shots?.[index])
        return assetLine(card, shots[index].referenceIds ?? []);
      return line;
    })
    .join("\n");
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
  // 整段共用参考图的正文，补了站位和镜头以后还是整段核对。
  const whole =
    lines[0].startsWith(segmentLabel) &&
    !lines.some((line) => line.startsWith(shotLabel)) &&
    !shots?.some(({ referenceIds }) => referenceIds);
  if (!shots || whole) {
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
  protocol?: string | null,
  concise = false
) {
  if (card.generationPlan && protocol === "muse2api") {
    // 不信任客户端的分组或时长。已保存计划只有完整对应同一份原镜，才能作为一次供应商请求。
    const actual = planMuseGeneration(card);
    const task = actual?.tasks[0];
    if (!actual || !task || actual.tasks.length !== 1)
      throw Error("复杂镜头需先按方案拆为独立生成卡，不能合并提交。");
    const prompt = card.promptEdited
      ? card.prompt
      : compileMuseTaskPrompt(card, task, concise);
    // 早期 Muse 编排曾把第一张图片别名误写在总提示词开头，例如
    // “@王秀兰-1真人实拍…”。别名必须属于本卡已绑定的图片，且去掉后其余
    // 文本必须逐字等于当前编译结果，才允许兼容读取。任何其他改动仍阻断。
    const legacyPrefix = card.references
      .filter((reference) => reference.type === "image")
      .map((reference) => reference.alias)
      .sort((a, b) => b.length - a.length)
      .find((alias) => card.prompt === alias + prompt);
    if (card.prompt !== prompt && !legacyPrefix)
      throw Error("导演状态或参考图已变化，请重新应用 Muse 编排后核对。");
    const used = new Set([
      card.startImageReferenceId,
      card.muse?.endImageId,
      ...card.direction!.shots.flatMap((s) => s.referenceIds ?? []),
    ]);
    const refs = card.references.filter(
      (r) => r.type === "image" && used.has(r.id)
    );
    const generatedFrame =
      card.generationPlan.shootingUnit &&
      !card.startImageReferenceId &&
      !card.predecessorCardId;
    const compiled = compileVideoBoardPrompt(prompt, refs, {
      compilerVersion: "video-board-muse-v6",
      startImageReferenceId: card.startImageReferenceId,
      endImageId: card.muse?.endImageId,
      slotOffset: card.predecessorCardId || generatedFrame ? 1 : 0,
    });
    const notes = museDirections(card, compiled.attachments, protocol);
    compiled.submissionPrompt = [
      generatedFrame && "从 @Image1 的画面开始。",
      withoutSampledVoices(card, compiled.compiledPrompt),
      card.predecessorCardId && "@Image1 为已核对前卡尾帧，按此起画。",
      card.startImageReferenceId &&
        !card.muse?.endImageId &&
        "按 @Image1 起画。",
      compiled.attachments.some((x) => x.imageLayout) &&
        ((card.generationPlan.promptVersion ?? 0) >= 3
          ? "设定图里的几个角度是同一个人，画面只拍现场。"
          : "人物设定图的多视图是同一人，不复刻分栏或拼图。"),
      notes,
    ]
      .filter(Boolean)
      .join("\n");
    return compiled;
  }
  const profile = videoPromptProfile(protocol);
  const directed = profile && directedPrompt(card, profile);
  if (profile && directed) {
    const used = new Set(
      card.direction!.shots.flatMap((s) => s.referenceIds ?? [])
    );
    const images = card.references.filter(
      (r) =>
        r.type === "image" &&
        (r.id === card.startImageReferenceId || used.has(r.id))
    );
    const start = images.filter((r) => r.id === card.startImageReferenceId);
    // 只收起画图的通道没有指定起画图时留一张，由提交前核对提示作者去选。
    const frames = card.predecessorCardId
      ? []
      : start.length
        ? start
        : images.slice(0, 1);
    return compileVideoBoardPrompt(
      directed,
      profile === "seedance" ? images : frames,
      {
        compilerVersion: `video-board-${profile}-v1`,
        startImageReferenceId: card.startImageReferenceId,
        slotOffset: card.predecessorCardId ? 1 : 0,
      }
    );
  }
  const conflict = episodeMentionIssue(card);
  if (conflict) throw Error(conflict);
  const compiled = compileVideoBoardPrompt(card.prompt, card.references, {
    endImageId: card.muse?.endImageId,
    compilerVersion: card.muse
      ? "video-board-muse-v5"
      : protocol === "muse2api" && hasEpisodeMentions(card.prompt)
        ? "video-board-muse-v4"
        : profile && (`video-board-${profile}-v1` as const),
    direction: card.direction,
    startImageReferenceId: card.startImageReferenceId,
    slotOffset: card.predecessorCardId ? 1 : 0,
  });
  const notes = museDirections(card, compiled.attachments, protocol);
  if (notes) compiled.submissionPrompt += "\n\n" + notes;
  return compiled;
}

// 返工意见优先于补充的画面细节。放不下时退回精简写法，下单和冻结复核共用此结果。
export function museRepairSubmission(
  card: VideoBoardCard,
  protocol: string | null | undefined,
  submissionPrompt: string,
  guidance: string
) {
  const full = submissionPrompt + "\n" + guidance;
  const plan = card.generationPlan;
  if (
    card.promptEdited ||
    full.length <= museUnitPromptLimit(card) ||
    !plan?.shootingUnit ||
    !plan.promptVersion
  )
    return full;
  const concise: VideoBoardCard = {
    ...card,
    // 第二版沿用无版本写法，已冻结的返工任务才能复算。第三版有自己的精简写法。
    generationPlan: {
      ...plan,
      promptVersion: plan.promptVersion === 2 ? undefined : plan.promptVersion,
    },
  };
  concise.prompt = compileMuseTaskPrompt(concise, plan.tasks[0], true);
  return (
    compileVideoBoardCardPrompt(concise, protocol, true).submissionPrompt +
    "\n" +
    guidance
  );
}
