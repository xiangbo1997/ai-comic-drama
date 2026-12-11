import { ProductionReadinessError } from "./production-readiness";

type ValidationFeedback = { validationError: string };

// 仅捕获同步稿件校验错误；模型请求在catch外，未知结果不能触发下一次请求。
export async function prepareWithCorrections<Batch>(
  initial: unknown,
  actions: {
    parse: (draft: unknown) => Batch;
    repair: (
      draft: unknown,
      feedback: ValidationFeedback,
      attempt: number
    ) => Promise<unknown>;
  },
  startAttempt = 0
) {
  let draft = initial;
  for (let attempts = startAttempt; ; attempts++) {
    let feedback: ValidationFeedback;
    try {
      return { batch: actions.parse(draft), attempts };
    } catch (error) {
      // 缺少物理图解是开发任务，继续付费修稿也不能凭空增加绘图能力。
      if (error instanceof ProductionReadinessError) throw error;
      if (attempts >= 2) throw error;
      feedback = {
        validationError:
          error instanceof Error ? error.message : "INVALID_DRAFT",
      };
    }
    draft = await actions.repair(draft, feedback, attempts + 1);
  }
}

// 格式修正与审稿修正共用两轮额度；请求失败由原始回执阻止重投。
export async function reviewWithCorrections<Batch, Review>(
  initialBatch: Batch,
  initialReview: Review,
  actions: {
    assertApproved: (review: Review, batch: Batch) => unknown;
    validate: (batch: Batch) => void;
    repair: (
      batch: unknown,
      feedback: Review | ValidationFeedback,
      attempt: number
    ) => Promise<unknown>;
    review: (batch: Batch, attempt: number) => Promise<Review>;
    parse?: (draft: unknown) => Batch;
  },
  startAttempt = 0
) {
  let batch = initialBatch;
  let review = initialReview;
  for (let attempt = startAttempt; ; attempt++) {
    try {
      actions.assertApproved(review, batch);
      return { batch, review };
    } catch (error) {
      if (error instanceof ProductionReadinessError) throw error;
      if (attempt >= 2) throw error;
    }
    const raw = await actions.repair(batch, review, attempt + 1);
    if (actions.parse) {
      const prepared = await prepareWithCorrections(
        raw,
        {
          parse: actions.parse,
          repair: actions.repair,
        },
        attempt + 1
      );
      batch = prepared.batch;
      attempt = prepared.attempts - 1;
    } else batch = raw as Batch;
    actions.validate(batch);
    review = await actions.review(batch, attempt + 1);
  }
}

/** 无效空稿不锁住不存在的三题；已有完整概念则保持身份和顺序。 */
export function assertConceptContinuity(
  original: { topics?: { conceptKey?: string }[] },
  topics: readonly { conceptKey: string }[]
) {
  if (original.topics?.length !== 3) return;
  if (
    topics.some(
      (topic, i) => original.topics?.[i]?.conceptKey !== topic.conceptKey
    )
  )
    throw Error("修稿不得替换或重排概念");
}
