export class WritingHttpError extends Error {
  constructor(
    message: string,
    public status = 400
  ) {
    super(message);
  }
}

export class WritingGenerationError extends Error {
  constructor(
    message: string,
    public readonly candidateText: string,
    public readonly issues: string[] = []
  ) {
    super(message);
    this.name = "WritingGenerationError";
  }
}

export class WritingRepairRegressionError extends WritingGenerationError {
  constructor(candidateText: string, issues: string[]) {
    super(issues[0], candidateText, issues);
  }
}
import type { WritingPlanDeviation } from "@/lib/screenplay/plan-deviation";

export class WritingPlanDeviationError extends WritingGenerationError {
  constructor(
    candidateText: string,
    public readonly deviations: WritingPlanDeviation[]
  ) {
    super(
      "分集候选与已确认的全剧规划存在剧情偏差，请核对后决定是否调整规划",
      candidateText,
      ["plan_deviation"]
    );
  }
}
