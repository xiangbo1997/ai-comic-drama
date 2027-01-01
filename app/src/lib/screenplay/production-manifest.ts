import { estimateSpeechSeconds } from "../shot-timing";
import { parseTraditionalScript, type SourceScene } from "../timed-storyboard";
import {
  currentReview,
  writingReviewMatchesArtifact,
  writingUpstreamKinds,
} from "./contracts";
import { screenplayStoryboardBlock } from "./storyboard-source";
import type {
  WritingArtifactSnapshot,
  WritingUnitSnapshot,
  WritingSnapshot,
} from "./types";

type Context = Pick<
  WritingSnapshot,
  "id" | "version" | "artifacts" | "requirementsBaseline" | "settings"
>;
const round = (value: number) => Math.round(value * 100) / 100;

// 原始人物和语气在 lines 里逐字保留，提取只用于声音分轨与画面素材核对。
function voice(raw: string) {
  const label = raw.normalize("NFKC").trim();
  const channel = /电话|听筒|来电/u.test(label)
    ? "phone"
    : /内心|心声|独白|(?:^|[ (·])O\.?S\.?(?:$|[ )])/iu.test(label)
      ? "os"
      : /画外|旁白|解说|(?:^|[ (·])V\.?O\.?(?:$|[ )])/iu.test(label)
        ? "vo"
        : /^(?:【|\[)?(?:环境音|动作音|特效音|音效|声音)(?:】|\]|$)/u.test(
              label
            )
          ? "sound"
          : "dialogue";
  const speaker =
    label
      .replace(/\([^)]*\)/gu, "")
      .replace(/说$/u, "")
      .trim() || raw;
  return { speaker, channel };
}

export function sceneProductionFacts(scene: SourceScene) {
  const characters = new Set(scene.characters);
  const audio = scene.lines.flatMap((line) => {
    if (line.kind !== "speech") return [];
    const { speaker, channel } = voice(line.speaker ?? "");
    if (channel === "dialogue" && speaker) characters.add(speaker);
    return [
      {
        sceneId: scene.id,
        line: line.line,
        text: line.text,
        speaker,
        channel,
        estimatedSeconds:
          channel === "sound" ? 0 : estimateSpeechSeconds(line.text),
      },
    ];
  });
  return { characters: [...characters], audio };
}

export function writingProductionManifest(
  artifact: WritingArtifactSnapshot,
  unit: Pick<WritingUnitSnapshot, "key" | "order" | "title">,
  context: Context
) {
  const baseline = context.requirementsBaseline;
  const spec =
    baseline?.creativeSettings.specification ?? context.settings.specification;
  const targetSeconds =
    spec.medium === "short_drama"
      ? spec.targetEpisodeSeconds
      : spec.medium === "film"
        ? Math.ceil(spec.targetRuntimeSeconds / spec.sceneCount)
        : spec.targetSeconds;
  const estimatedSeconds =
    typeof artifact.content.estimatedSeconds === "number" &&
    artifact.projectionStatus === "current"
      ? artifact.content.estimatedSeconds
      : null;
  const source = screenplayStoryboardBlock(
    unit.order,
    unit.title,
    artifact.text
  );
  const { episodes, issues } = parseTraditionalScript(source);
  const scenes = episodes.flatMap((episode) =>
    episode.scenes.map((scene) => {
      const facts = sceneProductionFacts(scene);
      return {
        ...scene,
        characters: facts.characters,
        actionRefs: scene.lines.flatMap(({ kind, line, text }) =>
          kind === "action" ? [{ line, text }] : []
        ),
        audio: facts.audio,
      };
    })
  );
  const audioPlan = scenes.flatMap((scene) => scene.audio);
  const minimumSpeechSeconds = round(
    audioPlan.reduce((total, entry) => total + entry.estimatedSeconds, 0)
  );
  const productionIssues = issues.map((message) => ({
    category: "production",
    message,
  }));
  if (minimumSpeechSeconds > targetSeconds)
    productionIssues.push({
      category: "production",
      message: `对白估时 ${minimumSpeechSeconds} 秒，已超过单元目标 ${targetSeconds} 秒。`,
    });
  const validReview = writingReviewMatchesArtifact(artifact);
  const reviewPassed = currentReview(artifact);
  const blockers: string[] = [];
  if (artifact.stale)
    blockers.push(
      "故事设定改过了，这一集还是按旧设定写的。去剧本里重新检查一遍。"
    );
  // 作者自己导入的成稿不用先过 AI 检查。已经检查过并指出问题的，仍要先处理。
  const supplied = artifact.content.imported === true && !artifact.review;
  if (artifact.projectionStatus !== "current" && !supplied)
    blockers.push("请先重新解析原稿。");
  if (!reviewPassed && !supplied && (!artifact.confirmed || !!artifact.review))
    blockers.push("审核通过或人工确认当前正文后可打开本集分镜。");
  if (episodes.length !== 1 || !scenes.some((scene) => scene.lines.length))
    blockers.push("当前正文需要包含一集可拍的场次和动作或对白。");
  if (spec.medium === "short_drama" && context.settings.aspectRatio === "1:1")
    blockers.push("时间分镜支持竖屏和横屏，请先保存 9:16 或 16:9 画幅。");
  const upstream = writingUpstreamKinds("script").flatMap((kind) => {
    const a = context.artifacts.find(
      (item) =>
        item.kind === kind &&
        item.revisionId &&
        item.unitKey ===
          (kind === "skeleton" || kind === "plan" ? "global" : unit.key)
    );
    return a
      ? [
          {
            kind,
            revisionId: a.revisionId,
            contentHash: a.contentHash,
            dependenciesHash: a.dependenciesHash,
            stale: a.stale,
            reviewPassed: currentReview(a),
          },
        ]
      : [];
  });
  return {
    schemaVersion: 2 as const,
    source: {
      workspaceId: context.id,
      workspaceVersion: context.version,
      unitKey: unit.key,
      revisionId: artifact.revisionId,
      contentHash: artifact.contentHash,
      dependenciesHash: artifact.dependenciesHash,
      requirements: baseline
        ? { revisionId: baseline.revisionId, contentHash: baseline.contentHash }
        : null,
      specification: spec,
      upstream,
      reviewId: validReview ? (artifact.review?.id ?? null) : null,
    },
    episode: { order: unit.order, title: unit.title },
    review: {
      text: reviewPassed
        ? "pass"
        : artifact.stale
          ? "stale"
          : validReview
            ? artifact.review?.status
            : "pending",
      production: productionIssues.length
        ? "needs_review"
        : "awaiting_verification",
      humanConfirmed: artifact.confirmed && !blockers.length,
    },
    targetSeconds,
    estimatedSeconds,
    minimumSpeechSeconds,
    assets: {
      characters: [...new Set(scenes.flatMap((scene) => scene.characters))],
      props: [...new Set(scenes.flatMap((scene) => scene.props))],
      locations: [
        ...new Set(
          scenes.flatMap((scene) => (scene.location ? [scene.location] : []))
        ),
      ],
      status: "awaiting_binding",
    },
    scenes: scenes.map(({ audio, ...scene }) => ({
      ...scene,
      dialogueCount: audio.filter((a) => a.channel !== "sound").length,
      speechSeconds: round(
        audio.reduce((sum, entry) => sum + entry.estimatedSeconds, 0)
      ),
    })),
    audioPlan: audioPlan.map((entry) => ({
      ...entry,
      estimatedSeconds: round(entry.estimatedSeconds),
    })),
    blockers,
    issues: [
      ...productionIssues,
      ...(validReview ? (artifact.review?.issues ?? []) : []).map((issue) => ({
        category: issue.followUp
          ? "production"
          : issue.status === "VERIFY_REQUIRED"
            ? "fact_verification"
            : issue.repair === "author"
              ? "user_decision"
              : "story",
        issueId: issue.id,
        location: issue.location,
        message: issue.message,
        evidence: issue.evidence,
      })),
    ],
  };
}
export type EpisodeProductionManifest = ReturnType<
  typeof writingProductionManifest
>;
