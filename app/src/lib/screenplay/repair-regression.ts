import { countTextWords, estimateSpeechSeconds } from "@/lib/shot-timing";
import { parseTraditionalScript } from "@/lib/timed-storyboard";
import { screenplayBody } from "./continuity";
import {
  selectedWritingRepairIssues,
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

function scriptMetrics(text: string) {
  const body = screenplayBody(text).normalize("NFKC");
  const { cjkCount, enWords } = countTextWords(body);
  const { episodes } = parseTraditionalScript(body);
  const speech = episodes
    .flatMap((episode) => episode.scenes)
    .flatMap((scene) => scene.lines)
    .filter(isScriptSpeech)
    .map((line) => line.text);
  const sceneEpisodes = Array.from(
    body.matchAll(
      /^\s*(\d+)[-–—]\d+\s+(?:内|外)[\s\/外·，,]*(?:日|夜|晨|昏|黄昏|清晨|傍晚)/gm
    ),
    (match) => Number(match[1])
  );
  return {
    words: cjkCount + enWords,
    speechSeconds: estimateSpeechSeconds(speech.join("\n")),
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

export function writingRepairRegressions(
  ctx: WritingGenerationContext,
  content: Record<string, unknown>,
  text: string
): string[] {
  const { target, artifactKind, settings } = ctx;
  if (ctx.action !== "revise" || !target) return [];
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

  if (!shortDrama) return issues;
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
  const durationLimit =
    targetSeconds + Math.max(2, Math.ceil(targetSeconds * 0.1));
  const beforeEstimate = estimate(target.content.estimatedSeconds);
  const afterEstimate = estimate(content.estimatedSeconds);
  // 历史超标稿允许逐步收敛，单次修复不能把已有的超标进一步放大。
  const estimateLimit = Math.max(durationLimit, beforeEstimate ?? 0);
  if (afterEstimate !== undefined && afterEstimate > estimateLimit)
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
    ? Math.max(12, Math.ceil(before.words * 0.05))
    : Math.max(30, Math.ceil(before.words * 0.15));
  const wordLimit = Math.min(
    Math.max(configuredWords, before.words),
    before.words + localGrowth
  );
  if (after.words > wordLimit)
    issues.push(
      `修复后的正文为${after.words}字词，原稿${before.words}字词，本次上限${wordLimit}字词，请合并重复表述或以短句替换`
    );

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
