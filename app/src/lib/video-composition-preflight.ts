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
        `${card.title}：请先填写镜头提示词。`,
        shotId,
        "编辑镜头提示词"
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
          ? "补齐依据，或在生成时确认按当前提示词继续"
          : "核对本镜与前镜的连戏依据并保存"
      )
    );
  }
  if (!card.references && !card.hasPredecessor) {
    blockers.push(
      blocker(
        "REFERENCES_MISSING",
        `${card.title}：请先放上人物或场景的图，或接着上一段的最后一帧拍。`,
        shotId,
        "打开素材引用"
      )
    );
  }
  for (const message of card.inputIssues) {
    blockers.push(
      blocker(
        "REFERENCE_INVALID",
        `${card.title}：${message}`,
        shotId,
        "重新核对素材"
      )
    );
  }
  if (card.capabilityIssue) {
    blockers.push(
      blocker(
        "MODEL_INPUT_INVALID",
        `${card.title}：${card.capabilityIssue}`,
        shotId,
        "核对镜头设置和模型限制"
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
        `${card.title}：暂时无法估算生成积分。`,
        shotId,
        "稍后重新预检"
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
      message: "当前画板还没有镜头卡。",
      action: "新建镜头卡或导入分镜",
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
            `${card.title}：已有结果来自旧镜头版本，请重新核对后再使用。`,
            shotId,
            "核对历史或按当前镜头重新生成"
          )
        );
      } else if (status === "COMPLETED") summary.completed += 1;
      if (status === "UNKNOWN") {
        summary.unknown += 1;
        blockers.push(
          blocker(
            "UNKNOWN_TASK",
            `${card.title}：原视频任务回执未知，请先查询原任务。`,
            shotId,
            "查询原任务"
          )
        );
      } else if (
        ["QUEUED", "PROCESSING", "WAITING", "RUNNING"].includes(status)
      ) {
        blockers.push(
          blocker(
            "GENERATION_IN_PROGRESS",
            `${card.title}：视频任务仍在处理中，请等待原任务完成。`,
            shotId,
            "查看任务状态"
          )
        );
      } else if (["FAILED", "MERGE_FAILED"].includes(status)) {
        blockers.push(
          blocker(
            "GENERATION_FAILED",
            `${card.title}：最近一次视频任务失败，请保留输入后重试。`,
            shotId,
            "重试当前镜头"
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
