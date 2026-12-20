import { z } from "zod";
import { stableHash } from "@/lib/stable-hash";
import type {
  DramaScriptArtifact,
  DramaHookReview,
  DramaHookDimensionReview,
} from "@/types/drama";

export const DRAMA_HOOK_DIMENSIONS = [
  "opening_conflict",
  "causal_escalation",
  "promise_payoff",
  "ending_bridge",
  "shootability",
] as const;
const line = z.string().trim().min(1).max(1000);
const index = z.number().int().positive();
const indices = z.array(index).min(1).max(30);
export const DramaFirstThreeSecondsZ = z.object({
  sceneIndices: indices,
  visibleGoal: line,
  visibleObstacle: line,
  visibleStake: line,
  relationshipFact: line,
});
export const DramaConflictPlanZ = z.object({
  actorGoals: z
    .array(
      z.object({
        character: line,
        goal: line,
        leverage: line,
        failureCost: line,
      })
    )
    .min(2)
    .max(6),
  contestedProp: line,
  choice: line,
  immediateResult: line,
  changedStake: line,
  conflictLevel: z.union([
    z.literal(1),
    z.literal(2),
    z.literal(3),
    z.literal(4),
  ]),
  irreversibleActionSceneIndex: index,
  consequenceSceneIndex: index,
  emotionalReversal: z
    .object({
      setupSceneIndex: index,
      reversalSceneIndex: index,
      reversalAction: line,
      newLeverage: line,
    })
    .optional(),
});
export const DramaHookPlanZ = z.object({
  opening: z.object({
    sceneIndices: indices,
    visibleConflict: line,
    audienceQuestion: line,
    promisedPayoff: line,
    firstThreeSeconds: DramaFirstThreeSecondsZ.optional(),
  }),
  escalation: z
    .array(
      z.object({
        sceneIndex: index,
        cause: line,
        action: line,
        consequence: line,
      })
    )
    .min(1)
    .max(30),
  payoff: z.object({
    sceneIndices: indices,
    observableResult: line,
    fulfillsPromise: line,
  }),
  conflictPlan: DramaConflictPlanZ.optional(),
  ending: z.object({
    sceneIndex: index,
    triggerSceneIndex: index.optional(),
    nextQuestion: line,
    causedByResult: line,
    carryOverFact: line.optional(),
    lastFiveSeconds: z
      .object({
        sceneIndex: index,
        visibleCrisis: line,
        affectedCharacter: line,
        nextAction: line,
      })
      .optional(),
  }),
});
export const DramaHookDimensionReviewZ = z.object({
  dimension: z.enum(DRAMA_HOOK_DIMENSIONS),
  score: z.number().min(0).max(100),
  verdict: z.enum(["PASS", "NEEDS_REVISION", "UNKNOWN"]),
  reason: line,
  evidence: z
    .array(
      z.object({
        sceneIndex: index,
        field: z.enum(["description", "actionBeat", "dialogue", "narration"]),
        quote: z.string().trim().min(4).max(400),
      })
    )
    .min(1)
    .max(10),
  suggestions: z.array(line).max(10),
});
const VerdictZ = z.object({
  dimensions: z
    .array(DramaHookDimensionReviewZ)
    .length(DRAMA_HOOK_DIMENSIONS.length),
  summary: line,
});
export interface DramaHookReviewMeta {
  reviewedAt: string;
  model: string | null;
}

/** 只指纹化审核实际看到的正文和计划；附加审核结果不会递归影响指纹。 */
export function buildDramaHookFingerprint(script: DramaScriptArtifact): string {
  const { hookReview: _review, ...source } = script;
  return `sha256:drama-hook-v1:${stableHash(source)}`;
}

/** 结构检查只能确认计划可定位，不能替代独立模型判断承诺是否真正兑现。 */
export function validateDramaHookPlan(script: DramaScriptArtifact): string[] {
  const plan = DramaHookPlanZ.safeParse(script.hookPlan);
  if (!plan.success)
    return [
      "缺少完整钩子计划：请补齐开场承诺、因果升级、本集兑现和结尾新问题。",
    ];
  const scenes = script.scenes;
  if (!Array.isArray(scenes) || scenes.length < 2 || scenes.length > 500)
    return ["分镜数量不足或超出审核范围，无法核对承诺与兑现。"];
  if (
    scenes.some(
      (scene) =>
        !Number.isSafeInteger(scene.index) ||
        scene.index <= 0 ||
        !Number.isFinite(scene.durationSec) ||
        scene.durationSec < 1 ||
        scene.durationSec > 60
    )
  )
    return ["分镜镜号或时长无效，请修正后重新审核。"];
  const position = new Map(scenes.map((scene, at) => [scene.index, at]));
  if (position.size !== scenes.length)
    return ["分镜原镜号重复，无法绑定审核证据。"];
  const { opening, escalation, payoff, ending } = plan.data;
  const referenced = [
    ...opening.sceneIndices,
    ...escalation.map((beat) => beat.sceneIndex),
    ...payoff.sceneIndices,
    ending.sceneIndex,
  ];
  if (referenced.some((ref) => !position.has(ref)))
    return ["钩子计划引用了不存在的原镜号。"];
  if (plan.data.conflictPlan) {
    const conflict = plan.data.conflictPlan;
    if (conflict.conflictLevel < 2)
      return ["本集主冲突至少需要达到第二级，必须形成明确的两难和代价。"];
    if (
      !position.has(conflict.irreversibleActionSceneIndex) ||
      !position.has(conflict.consequenceSceneIndex) ||
      position.get(conflict.consequenceSceneIndex)! <
        position.get(conflict.irreversibleActionSceneIndex)!
    )
      return ["不可逆冲突动作及其结果必须绑定真实镜号并按顺序发生。"];
    if (conflict.emotionalReversal) {
      if (
        !position.has(conflict.emotionalReversal.setupSceneIndex) ||
        !position.has(conflict.emotionalReversal.reversalSceneIndex) ||
        position.get(conflict.emotionalReversal.reversalSceneIndex)! <=
          position.get(conflict.emotionalReversal.setupSceneIndex)!
      )
        return ["情绪反转必须绑定真实镜号，并发生在对方取得阶段性优势之后。"];
      const reversalScene = scenes.find(
        (scene) =>
          scene.index === conflict.emotionalReversal!.reversalSceneIndex
      );
      if (!reversalScene?.actionBeat?.trim())
        return ["情绪反转必须有主角新证据或新行动的可见动作。"];
    }
    if (
      opening.firstThreeSeconds &&
      (opening.firstThreeSeconds.sceneIndices.some(
        (sceneIndex) => !position.has(sceneIndex)
      ) ||
        opening.firstThreeSeconds.sceneIndices[0] !== scenes[0].index ||
        scenes[0].durationSec > 3)
    )
      return ["前三秒冲突必须从首镜开始，并在前三秒内完成可见动作。"];
    if (opening.firstThreeSeconds && !scenes[0].actionBeat?.trim())
      return ["前三秒必须有可见动作，不能用人物站着说话开场。"];
  }
  if (plan.data.ending.lastFiveSeconds) {
    const lastFive = plan.data.ending.lastFiveSeconds;
    const finalScene = scenes.at(-1)!;
    if (lastFive.sceneIndex !== finalScene.index)
      return ["最后五秒必须落在实际末镜，并展示下一集已经出现的新危机。"];
    if (!finalScene.actionBeat?.trim())
      return ["最后五秒新危机必须通过末镜动作呈现。"];
  }
  if (
    new Set(opening.sceneIndices).size !== opening.sceneIndices.length ||
    new Set(payoff.sceneIndices).size !== payoff.sceneIndices.length ||
    new Set(escalation.map((beat) => beat.sceneIndex)).size !==
      escalation.length
  )
    return ["钩子计划的阶段镜号重复，不能靠重复引用凑齐结构。"];
  const ordered = (refs: number[]) => refs.map((ref) => position.get(ref)!);
  const openingAt = ordered(opening.sceneIndices);
  const payoffAt = ordered(payoff.sceneIndices);
  const escalationAt = ordered(escalation.map((beat) => beat.sceneIndex));
  if (!opening.sceneIndices.includes(scenes[0].index))
    return ["开场承诺须落到第一镜的可见事件，不能只在中段声明钩子。"];
  if (Math.min(...payoffAt) <= Math.max(...openingAt))
    return ["本集兑现须发生在开场承诺之后。"];
  const misplaced = escalation.filter(
    (_, i) =>
      escalationAt[i] <= Math.min(...openingAt) ||
      escalationAt[i] > Math.max(...payoffAt) ||
      (i > 0 && escalationAt[i] <= escalationAt[i - 1])
  );
  if (misplaced.length) {
    return [
      `因果升级须按实际镜序推进，并服务于本集兑现。计划把第 ${payoff.sceneIndices.join("、")} 镜标为兑现，但第 ${misplaced.map(({ sceneIndex }) => sceneIndex).join("、")} 镜的升级与开场、前一升级或兑现的顺序冲突。请根据正文区分阶段性进展、开场承诺的兑现和结尾触发，再对齐镜号。`,
    ];
  }
  if (
    ending.sceneIndex !== scenes.at(-1)!.index ||
    position.get(ending.sceneIndex)! < Math.max(...payoffAt)
  )
    return ["结尾新问题须落在实际末镜，并承接本集结果。"];
  if (ending.triggerSceneIndex !== undefined) {
    const triggerAt = position.get(ending.triggerSceneIndex);
    if (triggerAt === undefined || triggerAt < Math.min(...payoffAt))
      return ["结尾触发镜须存在，并落在本集结果出现后或结果所在镜。"];
  }
  return [];
}

export function unavailableDramaHookReview(
  script: DramaScriptArtifact,
  issues: string[],
  meta: DramaHookReviewMeta,
  status: "UNKNOWN" | "NEEDS_REVISION" = "UNKNOWN"
): DramaHookReview {
  return {
    version: 1,
    status,
    pass: false,
    inputFingerprint: buildDramaHookFingerprint(script),
    reviewedAt: meta.reviewedAt,
    model: meta.model,
    dimensions: [],
    summary:
      status === "UNKNOWN"
        ? "钩子独立审核未完成，当前不能视为通过。"
        : "钩子计划需要修订后重新审核。",
    issues,
    scope: "script_text",
  };
}

function evidenceIssues(
  script: DramaScriptArtifact,
  dimensions: DramaHookDimensionReview[]
): string[] {
  const scenes = new Map(script.scenes.map((scene) => [scene.index, scene]));
  const issues: string[] = [];
  const plan = script.hookPlan!;
  for (const dimension of dimensions) {
    if (
      dimension.evidence.some((proof) => {
        const source = scenes.get(proof.sceneIndex)?.[proof.field];
        return typeof source !== "string" || !source.includes(proof.quote);
      })
    )
      issues.push(`${dimension.dimension} 的原镜号、字段或原文摘录无法核对。`);
    const proves = (refs: number[], visible = false) =>
      dimension.evidence.some(
        (proof) =>
          refs.includes(proof.sceneIndex) &&
          (!visible || ["description", "actionBeat"].includes(proof.field))
      );
    if (
      dimension.dimension === "opening_conflict" &&
      !proves([script.scenes[0].index], true)
    )
      issues.push(
        "开场可见冲突缺少首帧或动作的原文证据，不能只凭台词或计划自述通过。"
      );
    if (
      dimension.dimension === "causal_escalation" &&
      (!proves(plan.opening.sceneIndices) ||
        !proves(
          plan.escalation.map((beat) => beat.sceneIndex),
          true
        ))
    )
      issues.push(
        "因果升级须同时引用开场压力与实际升级行动，不能只报升级标签。"
      );
    if (
      dimension.dimension === "promise_payoff" &&
      (!proves(plan.opening.sceneIndices) ||
        !proves(plan.payoff.sceneIndices, true))
    )
      issues.push(
        "兑现判断须同时引用开场承诺的事件与本集可见结果，不能把新悬念当作兑现。"
      );
    if (
      dimension.dimension === "ending_bridge" &&
      (!proves(plan.payoff.sceneIndices) || !proves([plan.ending.sceneIndex]))
    )
      issues.push("结尾承接须引用本集结果与末镜新问题的原文证据。");
    if (
      dimension.dimension === "ending_bridge" &&
      dimension.verdict === "PASS" &&
      plan.ending.triggerSceneIndex !== undefined &&
      !dimension.evidence.some(
        (proof) =>
          proof.sceneIndex === plan.ending.triggerSceneIndex &&
          proof.field !== "narration"
      )
    )
      issues.push("结尾承接通过前须引用触发镜实际发生的动作或对白。");
    if (
      dimension.dimension === "shootability" &&
      !dimension.evidence.some((proof) =>
        ["description", "actionBeat"].includes(proof.field)
      )
    )
      issues.push("可拍摄性须有动作或道具状态的原文证据，不能只看台词。");
  }
  return issues;
}

/** 模型自报 pass/总分无权放行；完整五维、真实引用和逐维阈值共同决定状态。 */
export function validateDramaHookReview(
  script: DramaScriptArtifact,
  raw: unknown,
  meta: DramaHookReviewMeta
): DramaHookReview {
  const planIssues = validateDramaHookPlan(script);
  if (planIssues.length)
    return unavailableDramaHookReview(
      script,
      planIssues,
      meta,
      "NEEDS_REVISION"
    );
  const parsed = VerdictZ.safeParse(raw);
  if (!parsed.success) {
    const fields = [
      ...new Set(parsed.error.issues.map(({ path }) => path.join("."))),
    ]
      .filter(Boolean)
      .slice(0, 6);
    return unavailableDramaHookReview(
      script,
      [
        "独立审核缺少完整五维结论或有效证据，当前结果不可用。",
        ...(fields.length
          ? [`请重新核对审核输出字段 ${fields.join("、")}。`]
          : []),
      ],
      meta
    );
  }
  const { dimensions, summary } = parsed.data;
  if (
    new Set(dimensions.map((dimension) => dimension.dimension)).size !==
    DRAMA_HOOK_DIMENSIONS.length
  )
    return unavailableDramaHookReview(
      script,
      ["独立审核维度重复或缺失，不能视为通过。"],
      meta
    );
  const invalidEvidence = evidenceIssues(script, dimensions);
  if (invalidEvidence.length)
    return unavailableDramaHookReview(script, invalidEvidence, meta);
  const status = dimensions.some((dimension) => dimension.verdict === "UNKNOWN")
    ? "UNKNOWN"
    : dimensions.every(
          (dimension) => dimension.verdict === "PASS" && dimension.score >= 70
        )
      ? "PASS"
      : "NEEDS_REVISION";
  return {
    version: 1,
    status,
    pass: status === "PASS",
    scope: "script_text",
    inputFingerprint: buildDramaHookFingerprint(script),
    reviewedAt: meta.reviewedAt,
    model: meta.model,
    dimensions,
    summary,
    issues: dimensions
      .filter(
        (dimension) => dimension.verdict !== "PASS" || dimension.score < 70
      )
      .map((dimension) => `${dimension.dimension}：${dimension.reason}`),
  };
}

/** 历史数据缺审核、正文变更或伪造自报通过均不能复用为当前通过记录。 */
export function hasCurrentPassingDramaHookReview(
  script: DramaScriptArtifact
): boolean {
  const stored = script.hookReview;
  if (
    !stored ||
    stored.inputFingerprint !== buildDramaHookFingerprint(script) ||
    stored.version !== 1 ||
    stored.scope !== "script_text" ||
    stored.status !== "PASS" ||
    stored.pass !== true
  )
    return false;
  return validateDramaHookReview(script, stored, {
    reviewedAt: stored.reviewedAt,
    model: stored.model,
  }).pass;
}
