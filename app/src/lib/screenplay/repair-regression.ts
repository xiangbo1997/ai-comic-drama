import { z } from "zod";
import { countTextWords, estimateSpeechSeconds } from "@/lib/shot-timing";
import {
  isProductionNote,
  parseTraditionalScript,
} from "@/lib/timed-storyboard";
import { screenplayBody } from "./continuity";
import {
  selectedWritingRepairIssues,
  WritingScriptZ,
  writingRevisionIssues,
} from "./contracts";
import type { WritingGenerationContext } from "./types";

export const skeletonEpisodeNumbers = (synopsis: string) =>
  Array.from(
    synopsis
      .normalize("NFKC")
      .matchAll(
        /^\s*(?:[#>*-]+\s*)?(?:\*\*)?【?(?:第\s*(\d+)\s*集|E(?:P(?:ISODE)?)?\s*0*(\d+)\b)/gim
      ),
    (match) => Number(match[1] ?? match[2])
  );

export function isScriptSpeech(line: { kind: string; speaker?: string }) {
  return (
    line.kind === "speech" &&
    !/^(?:制作注|拍摄注|时间|镜头\s*[\d一二三四五六七八九十]+)/.test(
      line.speaker ?? ""
    )
  );
}

export function scriptPerformanceText(text: string) {
  // 保留分隔，不能把跨过制作注的两个片段拼成一条连续证据。
  return screenplayBody(text)
    .split(/\r\n?|\n/)
    .map((line) => (isProductionNote(line) ? "" : line))
    .join("\n");
}

function scriptMetrics(text: string) {
  const body = scriptPerformanceText(text).normalize("NFKC");
  const { cjkCount, enWords } = countTextWords(body);
  const { episodes } = parseTraditionalScript(body);
  const speech = episodes
    .flatMap((episode) => episode.scenes)
    .flatMap((scene) => scene.lines)
    .filter(isScriptSpeech)
    .map((line) => line.text);
  const spoken = speech.join("\n");
  const speechWords = countTextWords(spoken);
  const sceneEpisodes = Array.from(
    body.matchAll(
      /^\s*(\d+)[-–—]\d+\s+(?:内|外)[\s\/外·，,]*(?:日|夜|晨|昏|黄昏|清晨|傍晚)/gm
    ),
    (match) => Number(match[1])
  );
  return {
    words: cjkCount + enWords,
    speechSeconds: estimateSpeechSeconds(spoken),
    spokenWords: speechWords.cjkCount + speechWords.enWords,
    sceneEpisodes,
    parsedEpisodes: episodes.map(({ id }) => Number(id)),
  };
}

function estimate(value: unknown) {
  return typeof value === "number" && Number.isFinite(value) && value > 0
    ? value
    : undefined;
}

function hasCompleteSkeletonEpisodes(value: unknown, count: number) {
  if (typeof value !== "string") return false;
  const episodes = skeletonEpisodeNumbers(value);
  return (
    episodes.length === count &&
    episodes.every((number, index) => number === index + 1)
  );
}

function repairWordLimit(
  ctx: WritingGenerationContext,
  target: NonNullable<WritingGenerationContext["target"]>,
  words: number
) {
  const { settings } = ctx;
  const issuesForRepair = ctx.repairSelection
    ? selectedWritingRepairIssues(target, ctx.review, ctx.repairSelection)
    : writingRevisionIssues(target, ctx.review, ctx.revisionIssueNumbers);
  const repairsRhythm = issuesForRepair.some(
    (issue) =>
      issue.actionable &&
      (issue.dimensionKey === "rhythm" || issue.location === "时长")
  );
  const configuredWords =
    settings.wordsPerUnit +
    Math.max(30, Math.ceil(settings.wordsPerUnit * 0.1));
  const localGrowth = repairsRhythm
    ? Math.max(12, Math.ceil(words * 0.05))
    : Math.max(30, Math.ceil(words * 0.15));
  const wordLimit = Math.min(
    Math.max(configuredWords, words),
    words + localGrowth
  );
  return wordLimit;
}

function repairDurationLimit(seconds: number) {
  return seconds + Math.max(2, Math.ceil(seconds * 0.1));
}

// 整稿修订只让模型估算没有对白覆盖的动作和停顿，口播由 Agent 按交付文本计时。
export const TimedScriptRepairZ = WritingScriptZ.omit({
  estimatedSeconds: true,
}).extend({
  nonSpeechSeconds: z.number().min(0).max(14400),
});

export function timedScriptRepairContent(
  data: z.infer<typeof TimedScriptRepairZ>
) {
  const { nonSpeechSeconds, ...script } = data;
  const { speechSeconds } = scriptMetrics(script.text);
  return {
    ...script,
    estimatedSeconds: Math.max(1, Math.ceil(speechSeconds + nonSpeechSeconds)),
  };
}

// automaticRevisionFailed 由快照按当前稿和审核 ID 核对。只回传程序复算的数字，不能把被拒正文或错误串当作指令。
function rejectedScriptFeedback(ctx: WritingGenerationContext) {
  const { target, review } = ctx;
  const previous = target?.candidate;
  if (
    !target?.automaticRevisionFailed ||
    target.stale ||
    !review?.id ||
    review.id !== target.review?.id ||
    !previous ||
    previous.content.rejectedDraft !== true ||
    (previous.revisionNumber ?? 0) <= (target.revisionNumber ?? 0)
  )
    return "";
  let decoded: unknown;
  try {
    decoded = JSON.parse(previous.text);
  } catch {
    return "";
  }
  const timed = TimedScriptRepairZ.safeParse(decoded);
  const result = WritingScriptZ.safeParse(
    timed.success ? timedScriptRepairContent(timed.data) : decoded
  );
  if (!result.success || result.data.unitKey !== ctx.unitKey) return "";
  const { text, estimatedSeconds, events } = result.data;
  const performance = scriptPerformanceText(text);
  const metrics = scriptMetrics(text);
  const details = [`正文${metrics.words}字词`];
  if (
    ctx.settings.specification.medium === "short_drama" &&
    !ctx.settings.specification.secondsRange
  )
    details.push(
      `口播${metrics.spokenWords}字词，至少${Math.ceil(metrics.speechSeconds)}秒，标注${estimatedSeconds}秒`
    );
  if (
    timed.success &&
    ctx.settings.specification.medium === "short_drama" &&
    !ctx.settings.specification.secondsRange
  ) {
    const reserved = timed.data.nonSpeechSeconds;
    const available = Math.max(
      0,
      ctx.settings.specification.targetEpisodeSeconds - reserved
    );
    details.push(
      `独立动作与停顿${reserved}秒，若保留这部分时间，按目标时长口播应控制在${Math.floor(available / estimateSpeechSeconds("字"))}字词以内`
    );
  }
  const order = ctx.unit?.order;
  if (
    !metrics.sceneEpisodes.length ||
    (order !== undefined && metrics.sceneEpisodes.some((n) => n !== order))
  )
    details.push("场次头缺失或编号错误");
  const missing = events.filter(
    ({ evidence }) => !evidence.trim() || !performance.includes(evidence)
  );
  if (missing.length) {
    const positions = missing.map((event) => events.indexOf(event) + 1);
    details.push(
      `${missing.length}条事件证据无法在正文中定位，原输出第${positions.join("、")}条，请按最终动作行逐字复制`
    );
  }
  return `上次未通过的候选仅供核对：${details.join("；")}。不要沿用该候选。`;
}

// 提示与保存校验共用当前稿的计算口径。弹性时长的作品不加固定口播限制。
export function scriptRepairInstruction(ctx: WritingGenerationContext) {
  const {
    target,
    settings: { specification },
  } = ctx;
  if (
    !target ||
    ctx.action !== "revise" ||
    ctx.artifactKind !== "script" ||
    specification.medium !== "short_drama"
  )
    return "";
  const before = scriptMetrics(target.text);
  const words = repairWordLimit(ctx, target, before.words);
  const seconds = specification.targetEpisodeSeconds;
  const duration = repairDurationLimit(seconds);
  const originalEstimate = estimate(target.content.estimatedSeconds);
  const calculation = ctx.repairSelection
    ? "稿件估时要容纳台词和动作。"
    : "只填写nonSpeechSeconds，即不与对白、旁白重叠的动作、转场和停顿总秒数，不填整集时长。系统将口播秒数与nonSpeechSeconds相加，向上取整为整集估时。";
  const rate = 1 / estimateSpeechSeconds("字");
  const capacity = Math.floor(seconds * rate);
  const timing = specification.secondsRange
    ? ""
    : `口播最多${Math.floor(Math.max(duration, before.speechSeconds))}秒，估时最多${Math.max(duration, originalEstimate ?? 0)}秒。${calculation}每秒${rate}字词，${seconds}秒纯口播最多${capacity}字词，还要给动作和停顿留时间，建议对白与旁白合计不超过${Math.floor(capacity * 0.8)}字词。超出时压缩重复台词，不得虚增估时或把对白改标动作。`;
  const number = ctx.unit?.order ?? 1;
  const format = ctx.repairSelection
    ? ""
    : `场次头单独一行，集号和场号都要写数字，如“${number}-1 内 日 客厅”“${number}-2 外 夜 街道”。定稿后逐条从最终text复制连续原文到events[].evidence，标点和动作标签必须一致。`;
  return `\n本次正文修订硬上限优先于建议篇幅。原稿${before.words}字词，正文最多${words}字词（汉字逐字、英文按词计，场次头和动作计入）。制作核验单独写成“制作注：”行，不计正文，不能代替动作、台词或事件原句。${timing}${format}${rejectedScriptFeedback(ctx)}以当前原稿为底稿，逐条对照revisionIssues及原句定位修订，先删重复信息再补必要因果，尽量等长或更短。交付前核算全文，超限时继续精简，保留必保原句、结尾与事件证据。`;
}

export function writingRepairRegressions(
  ctx: WritingGenerationContext,
  content: Record<string, unknown>,
  text: string
): string[] {
  const { target, artifactKind, settings } = ctx;
  if ((ctx.action !== "revise" && ctx.action !== "polish") || !target)
    return [];
  const { specification } = settings;
  const shortDrama = specification.medium === "short_drama";
  if (!shortDrama && artifactKind !== "skeleton") return [];

  const issues: string[] = [];
  const protectedQuotes = Array.from(
    settings.mustKeep.matchAll(/[“「『]([^”」』\n]+)[”」』]|"([^"\n]+)"/g),
    (match) => match[1] ?? match[2]
  );
  if (
    protectedQuotes.some(
      (quote) => target.text.includes(quote) && !text.includes(quote)
    )
  )
    issues.push("修复改动了必须保留的原句，请在原句之外修复");

  if (!shortDrama || ctx.action === "polish") return issues;
  if (
    artifactKind === "plan" &&
    Array.isArray(target.content.units) &&
    Array.isArray(content.units)
  ) {
    const after = content.units;
    for (const before of target.content.units)
      if (
        before?.dramaticBeat &&
        !after.some((unit) => unit?.key === before.key && unit.dramaticBeat)
      )
        issues.push(
          "修订丢失第" + before.order + "集的关键场面，请保留本集选择与反应"
        );
  }
  if (artifactKind === "skeleton") {
    const count = specification.episodeCount;
    for (const [before, after] of [
      [target.content.synopsis, content.synopsis],
      [target.text, text],
    ]) {
      if (
        hasCompleteSkeletonEpisodes(before, count) &&
        !hasCompleteSkeletonEpisodes(after, count)
      ) {
        issues.push(
          `修复打断了原骨架从第1集到第${count}集的编号，请保留各集并局部修复`
        );
        break;
      }
    }
  }
  if (
    artifactKind === "plan" &&
    target.confirmed &&
    content.ending !== target.content.ending
  )
    issues.push("修复改动了已确认的规划结局，请由用户确认并保存新的结局方向");

  if (artifactKind !== "script" && artifactKind !== "beats") return issues;
  const targetSeconds = specification.targetEpisodeSeconds;
  const durationLimit = repairDurationLimit(targetSeconds);
  const beforeEstimate = estimate(target.content.estimatedSeconds);
  const afterEstimate = estimate(content.estimatedSeconds);
  // 历史超标稿允许逐步收敛，单次修复不能把已有的超标进一步放大。
  const estimateLimit = Math.max(durationLimit, beforeEstimate ?? 0);
  if (
    !specification.secondsRange &&
    afterEstimate !== undefined &&
    afterEstimate > estimateLimit
  )
    issues.push(
      `修复后的估时为${afterEstimate}秒，本次上限为${estimateLimit}秒，请缩减重复节拍或动作后重试`
    );

  if (artifactKind === "beats") return issues;
  const before = scriptMetrics(target.text);
  const after = scriptMetrics(text);
  const order = ctx.unit?.order;
  if (
    order !== undefined &&
    (after.sceneEpisodes.some((episode) => episode !== order) ||
      (before.parsedEpisodes.length <= 1 && after.parsedEpisodes.length > 1) ||
      (before.parsedEpisodes[0] === order && after.parsedEpisodes[0] !== order))
  )
    issues.push(`修复须保留第${order}集的集号和场号，请删除串入的其他集内容`);

  const wordLimit = repairWordLimit(ctx, target, before.words);
  if (after.words > wordLimit)
    issues.push(
      `修复后的正文为${after.words}字词，原稿${before.words}字词，本次上限${wordLimit}字词，请合并重复表述或以短句替换`
    );

  // 建议区间只在审读时提示试读，制作仍须核对真实配音。
  if (specification.secondsRange) return issues;
  const speechLimit = Math.max(durationLimit, before.speechSeconds);
  if (after.speechSeconds > speechLimit + 0.001) {
    issues.push(
      `修复后的口播至少${Math.ceil(after.speechSeconds)}秒，本次上限${Math.ceil(speechLimit)}秒，请压缩可定位的对白或旁白`
    );
  } else if (afterEstimate !== undefined) {
    const priorGap =
      beforeEstimate === undefined ? 0 : before.speechSeconds - beforeEstimate;
    if (after.speechSeconds - afterEstimate > Math.max(2, priorGap) + 0.001)
      issues.push(
        `修复后的口播至少${Math.ceil(after.speechSeconds)}秒，超过稿件估时${afterEstimate}秒，请核对台词和估时`
      );
  }
  return issues;
}
