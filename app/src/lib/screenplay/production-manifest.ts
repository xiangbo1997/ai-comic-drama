import { estimateSpeechSeconds } from "../shot-timing";
import { parseTraditionalScript } from "../timed-storyboard";
import { currentReview, writingReviewMatchesArtifact } from "./contracts";
import { screenplayStoryboardBlock } from "./storyboard-source";
import type {
  WritingArtifactSnapshot,
  WritingSettings,
  WritingUnitSnapshot,
} from "./types";

export function writingProductionManifest(
  artifact: WritingArtifactSnapshot,
  unit: Pick<WritingUnitSnapshot, "key" | "order" | "title">,
  specification: WritingSettings["specification"]
) {
  const targetSeconds =
    specification.medium === "short_drama"
      ? specification.targetEpisodeSeconds
      : specification.medium === "film"
        ? Math.ceil(
            specification.targetRuntimeSeconds / specification.sceneCount
          )
        : specification.targetSeconds;
  const estimatedSeconds =
    typeof artifact.content.estimatedSeconds === "number"
      ? artifact.content.estimatedSeconds
      : null;
  const source = screenplayStoryboardBlock(
    unit.order,
    unit.title,
    artifact.text
  );
  const { episodes, issues } = parseTraditionalScript(source);
  const scenes = episodes.flatMap(({ scenes }) => scenes);
  const characters = new Set<string>();
  const props = new Set<string>();
  const locations = new Set<string>();
  const productionIssues = issues.map((message) => ({
    category: "production",
    message,
  }));
  let speechSeconds = 0;
  for (const scene of scenes) {
    for (const name of scene.characters) characters.add(name);
    for (const prop of scene.props) props.add(prop);
    if (scene.location) locations.add(scene.location);
    for (const line of scene.lines) {
      if (line.kind !== "speech") continue;
      speechSeconds += estimateSpeechSeconds(line.text);
      if (line.speaker) characters.add(line.speaker);
    }
  }
  const minimumSpeechSeconds = Math.round(speechSeconds * 100) / 100;
  if (minimumSpeechSeconds > targetSeconds) {
    productionIssues.push({
      category: "production",
      message: `对白估时 ${minimumSpeechSeconds} 秒，已超过单元目标 ${targetSeconds} 秒。`,
    });
  }
  const auditIssues = writingReviewMatchesArtifact(artifact)
    ? (artifact.review?.issues ?? [])
    : [];
  return {
    schemaVersion: 1,
    source: {
      unitKey: unit.key,
      revisionId: artifact.revisionId,
      contentHash: artifact.contentHash,
    },
    review: {
      text: currentReview(artifact)
        ? "pass"
        : artifact.stale
          ? "stale"
          : "pending",
      production: productionIssues.length
        ? "needs_review"
        : "awaiting_verification",
      humanConfirmed: artifact.confirmed,
    },
    targetSeconds,
    estimatedSeconds,
    minimumSpeechSeconds,
    assets: {
      characters: [...characters],
      props: [...props],
      locations: [...locations],
      status: "awaiting_binding",
    },
    scenes,
    issues: [
      ...productionIssues,
      ...auditIssues.map((issue) => ({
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
