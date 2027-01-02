export type PreflightStatus =
  | "ready"
  | "blocked"
  | "processing"
  | "unknown"
  | "stale";

export type PreflightBlocker = {
  code: string;
  message: string;
  action?: string;
  shotId?: string;
};

export type PreflightSummary = {
  shots: number;
  ready: number;
  completed: number;
  unknown: number;
  stale: number;
  estimatedCredits: number | null;
};

export type PreflightGeneration = {
  status: string;
  cardVersion: number;
};

export type PreflightCardInput = {
  id: string;
  title: string;
  version?: number;
  prompt: string;
  references: number;
  hasPredecessor: boolean;
  inputIssues: string[];
  continuityIssues?: string[];
  /** 写法提醒，不影响能否提交。 */
  wordingNotes?: string[];
  modelIssue: string | null;
  capabilityIssue: string | null;
  estimatedCredits: number | null;
  generation: PreflightGeneration | null;
  framePlan?: import("@/services/director-first-frame").FramePlan;
  museRequestSeconds?: number;
  museV2?: import("@/lib/muse-v2-compiler").MuseV2CompileResult | null;
};

export type VideoCompositionPreflightInput = {
  manifestRevision: number;
  manifestHash: string;
  boardVersion: number;
  storyboardVersion?: number;
  timelineVersion: number;
  cards: PreflightCardInput[];
  globalIssues?: PreflightBlocker[];
};

export type VideoCompositionPreflight = {
  manifestRevision: number;
  manifestHash: string;
  status: PreflightStatus;
  blockers: PreflightBlocker[];
  summary: PreflightSummary;
  estimatedCreditsByShot: Record<string, number | null>;
  sources: {
    storyboardVersion?: number;
    boardVersion: number;
    timelineVersion: number;
  };
  cards: PreflightCardInput[];
};

function blocker(
  code: string,
  message: string,
  shotId: string,
  action: string
): PreflightBlocker {
  return { code, message, shotId, action };
}

export function videoBoardInputBlockers(
  card: PreflightCardInput
): PreflightBlocker[] {
  const blockers: PreflightBlocker[] = [];
  const shotId = card.id;
  if (!card.prompt.trim()) {
    blockers.push(
      blocker(
        "PROMPT_MISSING",
        `${card.title}：还没写拍什么。`,
        shotId,
        "写拍什么"
      )
    );
  }
  for (const message of card.continuityIssues ?? []) {
    blockers.push(
      blocker(
        "CONTINUITY_INVALID",
        `${card.title}：${message}`,
        shotId,
        message.includes("连戏待确认")
          ? "补上前后关系，或确认就这样拍"
          : "核对和前一段连不连得上"
      )
    );
  }
  if (!card.references && !card.hasPredecessor) {
    blockers.push(
      blocker(
        "REFERENCES_MISSING",
        `${card.title}：请先放上人物或场景的图，或接着上一段的最后一帧拍。`,
        shotId,
        "去放图"
      )
    );
  }
  for (const message of card.inputIssues) {
    blockers.push(
      blocker(
        "REFERENCE_INVALID",
        `${card.title}：${message}`,
        shotId,
        "换一张图"
      )
    );
  }
  if (card.capabilityIssue) {
    blockers.push(
      blocker(
        "MODEL_INPUT_INVALID",
        `${card.title}：${card.capabilityIssue}`,
        shotId,
        "改怎么拍"
      )
    );
  }
  if (card.modelIssue) {
    blockers.push(
      blocker(
        "MODEL_MISSING",
        `${card.title}：${card.modelIssue}`,
        shotId,
        "选择视频模型"
      )
    );
  }
  if (!blockers.length && card.estimatedCredits === null) {
    blockers.push(
      blocker(
        "ESTIMATE_UNAVAILABLE",
        `${card.title}：暂时算不出要花多少积分。`,
        shotId,
        "过一会儿再查"
      )
    );
  }

  return blockers;
}

export function buildVideoCompositionPreflight(
  input: VideoCompositionPreflightInput
): VideoCompositionPreflight {
  const blockers: PreflightBlocker[] = [];
  const summary: PreflightSummary = {
    shots: input.cards.length,
    ready: 0,
    completed: 0,
    unknown: 0,
    stale: 0,
    estimatedCredits: 0,
  };

  if (input.globalIssues?.length) blockers.push(...input.globalIssues);

  if (!input.cards.length) {
    summary.estimatedCredits = null;
    blockers.push({
      code: "EMPTY_BOARD",
      message: "这里还没有片段。",
      action: "加一段，或从分镜带过来",
    });
  }

  for (const card of input.cards) {
    const shotId = card.id;
    const issues = videoBoardInputBlockers(card);
    blockers.push(...issues);
    if (card.estimatedCredits === null) summary.estimatedCredits = null;
    else if (summary.estimatedCredits !== null)
      summary.estimatedCredits += card.estimatedCredits;
    const generation = card.generation;
    if (generation) {
      const status = generation.status.toUpperCase();
      if (
        status === "COMPLETED" &&
        generation.cardVersion !== (card.version ?? input.boardVersion)
      ) {
        summary.stale += 1;
        blockers.push(
          blocker(
            "STALE_RESULT",
            `${card.title}：拍好的是改内容以前的，用之前请再看一遍。`,
            shotId,
            "看一遍再用，或重拍"
          )
        );
      } else if (status === "COMPLETED") summary.completed += 1;
      if (status === "UNKNOWN") {
        summary.unknown += 1;
        blockers.push(
          blocker(
            "UNKNOWN_TASK",
            `${card.title}：上次拍的结果没收到，请先查一下，别重复拍。`,
            shotId,
            "查上次的结果"
          )
        );
      } else if (
        ["QUEUED", "PROCESSING", "WAITING", "RUNNING"].includes(status)
      ) {
        blockers.push(
          blocker(
            "GENERATION_IN_PROGRESS",
            `${card.title}：正在拍，拍好会自动出现。`,
            shotId,
            "看进度"
          )
        );
      } else if (["FAILED", "MERGE_FAILED"].includes(status)) {
        blockers.push(
          blocker(
            "GENERATION_FAILED",
            `${card.title}：上次没拍成，内容都还在，可以再试。`,
            shotId,
            "再试一次"
          )
        );
      }
    }

    if (!issues.length && !generation && !input.globalIssues?.length)
      summary.ready += 1;
  }

  const hasUnknown = summary.unknown > 0;
  const hasStale = summary.stale > 0;
  const hasProcessing = blockers.some(
    (item) => item.code === "GENERATION_IN_PROGRESS"
  );
  const status: PreflightStatus = hasUnknown
    ? "unknown"
    : hasStale
      ? "stale"
      : blockers.length
        ? hasProcessing &&
          blockers.every((item) => item.code === "GENERATION_IN_PROGRESS")
          ? "processing"
          : "blocked"
        : "ready";
  return {
    manifestRevision: input.manifestRevision,
    manifestHash: input.manifestHash,
    estimatedCreditsByShot: Object.fromEntries(
      input.cards.map((card) => [card.id, card.estimatedCredits])
    ),
    status,
    blockers,
    summary,
    sources: {
      ...(input.storyboardVersion === undefined
        ? {}
        : { storyboardVersion: input.storyboardVersion }),
      boardVersion: input.boardVersion,
      timelineVersion: input.timelineVersion,
    },
    cards: input.cards,
  };
}
