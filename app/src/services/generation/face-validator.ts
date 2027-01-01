/**
 * Face Validator —— 角色身份一致性闸门（属性级 VLM 判别）
 *
 * 修复背景（审计 D1）：本校验器此前【事实上空转】，四重无条件放行 + 校验基准错误：
 *   1. 用 `primary.canonicalImageUrl` 作基准，但该值在 image/route.ts 已回退成
 *      `referenceImages[0]` —— 就是客户端喂进去的参考图本身。等于拿参考图去校验
 *      「像不像参考图」，恒通过。现改为消费 `trueCanonicalImageUrl`（仅当真实
 *      定妆锚存在时有值）；缺失即「无法校验」，明确记录而非静默放行。
 *   2/3/4. 远景放行 / 无锚放行 / 无 config 放行 / 异常放行 —— 全部保留「不阻断出图」
 *      的产品语义，但每一次放行都必须带 status + reason 结构化返回并落日志，
 *      让失效可见（本包的核心价值：不把「跳过」伪装成「合格」）。
 *   5. claude / gemini 协议直接抛错降级 —— 现走 `services/ai/vision-chat` 真正支持三协议。
 *
 * 判别方法（用户选定方案）：属性级分解 + 非对称判据 + 剧情意图豁免 + 三档结论 +
 * BORDERLINE 二次投票。判据聚合逻辑在 `identity-verdict.ts`（纯函数，已单测），
 * prompt 在 `lib/prompts/identity-check.ts`。
 */

import type { AIServiceConfig } from "@/types";
import type { SceneCharacterInfo, ValidationResult } from "./types";
import { createLogger } from "@/lib/logger";
import { visionChat, supportsVisionChat } from "@/services/ai/vision-chat";
import { resolveImageUrlForVision } from "@/services/agents/vision-reviewer";
import {
  aggregateIdentityVerdict,
  mapGradeToAction,
  ALL_IDENTITY_ATTRIBUTES,
  type AttributeFinding,
  type AttributeJudgement,
  type IdentityAttribute,
  type IdentityVerdict,
} from "./identity-verdict";
import {
  IDENTITY_CHECK_SYSTEM,
  buildIdentityCheckPrompt,
} from "@/lib/prompts/identity-check";

const log = createLogger("services:generation:face-validator");

/**
 * 景别 → 是否需要校验。
 * 远景/全景仍然【跳过】——人脸只有几十像素时 VLM 判断噪声大于信号，强行校验
 * 只会制造假阳性重试。但跳过必须显式记录（skipped + reason），不再静默。
 */
const SHOT_TYPE_REQUIRES_CHECK: Record<string, boolean> = {
  特写: true,
  近景: true,
  中景: true,
  远景: false,
  全景: false,
};

/** 未知景别默认不校验（保持既有保守行为） */
const DEFAULT_REQUIRES_CHECK = false;

/** 校验状态：让调用方与日志能区分「真通过」「真不过」「压根没校验」 */
export type ValidationStatus = "checked" | "skipped" | "error";

/** 结构化校验结果（在既有 ValidationResult 上补 status/grade/violations） */
export interface IdentityValidationResult extends ValidationResult {
  status: ValidationStatus;
  grade?: IdentityVerdict["grade"];
  /** 触发降档的维度（供反思 prompt / 前端展示 / 日志） */
  violations?: AttributeFinding[];
  /** 因剧情意图被豁免的维度 */
  exempted?: IdentityAttribute[];
}

/**
 * 显式放行：保持「不阻断出图」，但把原因带出去并落日志。
 * 每一次 passthrough 都会打一条 info —— 失效必须可见（D1 核心要求）。
 */
function passthrough(
  reason: string,
  context: Record<string, unknown> = {}
): IdentityValidationResult {
  log.info("身份校验未执行，按不阻断策略放行", { reason, ...context });
  return {
    passed: true,
    faceCount: 0,
    scores: {},
    shouldRetry: false,
    reason,
    skipped: true,
    status: "skipped",
  };
}

export interface FaceValidatorOptions {
  /** LLM 多模态 config；未提供则无法校验（显式记录后放行） */
  llmConfig?: AIServiceConfig;
  /** 本镜画面描述（剧情意图判断依据，避免把有意变化判成错误） */
  sceneDescription?: string;
  /** 本镜换装标注（"角色名：服装"→ 仅传当前主角色那条的服装短语） */
  outfitNote?: string;
  /**
   * 剩余重试次数。用于三档 → 动作映射：用尽时 BORDERLINE/FAIL 也不再要求重试
   * （重试必须有上界，否则烧积分）。缺省 1 表示「还允许一次重试」。
   */
  retriesRemaining?: number;
}

/**
 * 相似度判定的进程内记忆表（VLM 调用去重）。
 *
 * 编排器在【缓存命中路径】与【每一次重试】都会调本校验器；同一张图配同一个
 * 基准图，判定是确定的，重复评分纯属浪费 token + 延迟。
 * 有界 + FIFO 淘汰；只记忆「成功算出的判定」，异常路径不入表。
 */
const VERDICT_MEMO_MAX_ENTRIES = 500;
const verdictMemo = new Map<string, IdentityVerdict>();

/** 记忆键：生成图 + 基准图 + 角色名 + 模型（换模型即换判断标准）+ 剧情意图 */
function memoKey(args: {
  generatedUrl: string;
  referenceUrl: string;
  characterName: string;
  model: string;
  outfitNote: string;
}): string {
  return [
    args.generatedUrl,
    args.referenceUrl,
    args.characterName,
    args.model,
    args.outfitNote,
  ].join(" ");
}

function setMemoizedVerdict(key: string, verdict: IdentityVerdict): void {
  // 先删后设：已存在的键重新插入到队尾，避免热点键被误当最老项淘汰
  if (verdictMemo.has(key)) verdictMemo.delete(key);
  verdictMemo.set(key, verdict);
  while (verdictMemo.size > VERDICT_MEMO_MAX_ENTRIES) {
    const oldest = verdictMemo.keys().next();
    if (oldest.done) break;
    verdictMemo.delete(oldest.value);
  }
}

/** 测试/运维用：清空记忆表 */
export function clearFaceValidationMemo(): void {
  verdictMemo.clear();
}

/**
 * 验证生成图像的角色一致性。
 *
 * 契约：永远不抛错、永远不阻断出图（passed 可能为 true 但 status="skipped"）。
 * 调用方应据 `status` 区分「真通过」与「未校验」，据 `shouldRetry` 决定是否重生成。
 */
export async function validateFaceConsistency(
  imageUrl: string,
  characters: SceneCharacterInfo[],
  shotType?: string,
  options?: FaceValidatorOptions
): Promise<IdentityValidationResult> {
  const requiresCheck =
    SHOT_TYPE_REQUIRES_CHECK[shotType ?? ""] ?? DEFAULT_REQUIRES_CHECK;

  // ① 景别不需要校验（远景/全景：人脸像素太少，判断噪声大于信号）
  if (!requiresCheck) {
    return passthrough("validation_skipped_for_shot_type", { shotType });
  }

  const primary = characters.find((c) => c.role === "primary");
  if (!primary) {
    return passthrough("no_primary_character", { shotType });
  }

  // ② 校验基准：必须是【真实定妆锚】。trueCanonicalImageUrl 由上游（包 A）仅在
  //    真 canonical 非空时填充；退回 referenceImages[0] 的 canonicalImageUrl 不可用作
  //    基准——那就是喂进去的参考图本身，拿它校验必然恒通过（D1-1 根因）。
  const referenceUrl = primary.trueCanonicalImageUrl;
  if (!referenceUrl) {
    return passthrough("no_true_canonical_anchor", {
      shotType,
      characterId: primary.id,
      characterName: primary.name,
    });
  }

  // ③ 无 LLM 配置
  const llmConfig = options?.llmConfig;
  if (!llmConfig) {
    return passthrough("llm_config_missing", { shotType });
  }

  // ④ 模型无视觉能力（DeepSeek 等纯文本模型走 openai 协议能骗过粗门禁，
  //    发出去每次都失败 → 复现「异常放行」空转）。提前显式记录。
  if (!supportsVisionChat(llmConfig)) {
    return passthrough("model_without_vision", {
      shotType,
      model: llmConfig.model,
      protocol: llmConfig.protocol,
    });
  }

  try {
    // 本地存储降级模式下图片是 /uploads/... 相对路径，外部 VLM 够不到 —— 读盘内联
    const [refResolved, genResolved] = await Promise.all([
      resolveImageUrlForVision(referenceUrl),
      resolveImageUrlForVision(imageUrl),
    ]);
    if (!refResolved || !genResolved) {
      return passthrough("image_unreachable_for_vision", {
        shotType,
        referenceResolved: Boolean(refResolved),
        generatedResolved: Boolean(genResolved),
      });
    }

    const outfitNote = options?.outfitNote ?? "";
    const key = memoKey({
      generatedUrl: imageUrl,
      referenceUrl,
      characterName: primary.name,
      model: llmConfig.model || "",
      outfitNote,
    });

    let verdict: IdentityVerdict | undefined = verdictMemo.get(key);
    if (!verdict) {
      const judged = await judgeIdentity({
        referenceUrl: refResolved,
        generatedUrl: genResolved,
        character: primary,
        shotType,
        sceneDescription: options?.sceneDescription,
        outfitNote,
        llmConfig,
      });
      if (!judged) {
        return passthrough("vlm_unparseable_response", { shotType });
      }
      verdict = judged;
      setMemoizedVerdict(key, verdict);
    }

    const retriesRemaining = options?.retriesRemaining ?? 1;
    const action = mapGradeToAction(verdict.grade, retriesRemaining);
    const passed = action === "accept";

    log.info("身份校验完成", {
      shotType,
      characterName: primary.name,
      grade: verdict.grade,
      score: verdict.score,
      action,
      violations: verdict.violations.map((v) => v.attribute),
      exempted: verdict.exempted,
    });

    return {
      passed,
      faceCount: 1,
      scores: { [primary.name]: verdict.score },
      // discard / retry 都要求重生成；accept 不重试
      shouldRetry: action !== "accept",
      reason: `identity_${verdict.grade.toLowerCase()}`,
      status: "checked",
      grade: verdict.grade,
      violations: verdict.violations,
      exempted: verdict.exempted,
    };
  } catch (err) {
    // ⑤ 异常仍放行（不让校验器本身阻塞生成），但状态标 error 且落 warn 日志
    const message = err instanceof Error ? err.message : String(err);
    log.warn("身份校验执行失败，按不阻断策略放行", {
      error: message,
      shotType,
    });
    return {
      passed: true,
      faceCount: 0,
      scores: {},
      shouldRetry: false,
      reason: "identity_validation_error",
      skipped: true,
      status: "error",
    };
  }
}

interface JudgeArgs {
  referenceUrl: string;
  generatedUrl: string;
  character: SceneCharacterInfo;
  shotType?: string;
  sceneDescription?: string;
  outfitNote: string;
  llmConfig: AIServiceConfig;
}

/**
 * 调一次（BORDERLINE 时两次）VLM 做属性级判别，聚合成三档结论。
 * 无法解析时返回 null（调用方记「无法校验」）。
 */
async function judgeIdentity(args: JudgeArgs): Promise<IdentityVerdict | null> {
  const promptText = buildIdentityCheckPrompt({
    characterName: args.character.name,
    appearanceSummary: args.character.description ?? undefined,
    sceneDescription: args.sceneDescription,
    outfitNote: args.outfitNote,
    shotType: args.shotType,
  });

  // 剧情豁免维度：有换装标注时，服装/配饰的差异属剧情需要
  const intendedChanges: IdentityAttribute[] = args.outfitNote.trim()
    ? ["outfit", "accessories"]
    : [];

  const first = await runOneVote(args, promptText, intendedChanges);
  if (!first) return null;

  // BORDERLINE 二次投票：同一 VLM 两次调用的判定一致率仅约 71%，单次判定在
  // 边界档上不可靠。仅对 BORDERLINE 补一票（PASS/FAIL 已明确，不额外烧 token）。
  if (first.grade !== "BORDERLINE") return first;

  const second = await runOneVote(args, promptText, intendedChanges);
  if (!second) return first;

  // 两票取严：此处 first 必为 BORDERLINE（上面已短路），故只看第二票——
  // 第二票 FAIL 即降到 FAIL；第二票 PASS 时维持 BORDERLINE（一票 PASS 不足以翻案）。
  // 取严而非取平均：边界档上宁可多重试一次，也不放过真的换人。
  return second.grade === "FAIL" ? second : first;
}

/** 单次 VLM 投票：发请求 → 解析属性表态 → 聚合。无法解析返回 null */
async function runOneVote(
  args: JudgeArgs,
  promptText: string,
  intendedChanges: IdentityAttribute[]
): Promise<IdentityVerdict | null> {
  const text = await visionChat({
    system: IDENTITY_CHECK_SYSTEM,
    text: promptText,
    images: [{ url: args.referenceUrl }, { url: args.generatedUrl }],
    config: args.llmConfig,
    temperature: 0,
    purpose: "face_check",
    maxTokens: 600,
  });

  const findings = parseAttributeFindings(text);
  if (!findings) return null;
  return aggregateIdentityVerdict({ findings, intendedChanges });
}

const VALID_JUDGEMENTS: ReadonlySet<string> = new Set<AttributeJudgement>([
  "match",
  "minor",
  "mismatch",
]);

/**
 * 防御式解析 VLM 输出为属性表态清单。
 * - 找不到 JSON / attributes 非数组 → null（记「无法校验」，绝不静默放行）
 * - 单条维度/判定非法 → 丢弃该条（不整体失败）
 * - 全部条目非法 → null
 *
 * 导出供单测覆盖（valid / malformed / 部分非法）。
 */
export function parseAttributeFindings(
  text: string
): AttributeFinding[] | null {
  const codeBlockMatch = text.match(/```(?:json)?\s*([\s\S]*?)```/);
  const jsonText = codeBlockMatch
    ? codeBlockMatch[1].trim()
    : text.match(/\{[\s\S]*\}/)?.[0];
  if (!jsonText) return null;

  let parsed: unknown;
  try {
    parsed = JSON.parse(jsonText);
  } catch {
    return null;
  }
  if (!parsed || typeof parsed !== "object") return null;

  const raw = (parsed as { attributes?: unknown }).attributes;
  if (!Array.isArray(raw)) return null;

  const findings: AttributeFinding[] = [];
  for (const item of raw) {
    if (!item || typeof item !== "object") continue;
    const rec = item as Record<string, unknown>;
    const attribute = rec.attribute;
    const judgement = rec.judgement;
    if (
      typeof attribute !== "string" ||
      !ALL_IDENTITY_ATTRIBUTES.includes(attribute as IdentityAttribute)
    ) {
      continue;
    }
    if (typeof judgement !== "string" || !VALID_JUDGEMENTS.has(judgement)) {
      continue;
    }
    const note =
      typeof rec.note === "string" ? rec.note.slice(0, 40) : undefined;
    findings.push({
      attribute: attribute as IdentityAttribute,
      judgement: judgement as AttributeJudgement,
      note,
    });
  }

  return findings.length > 0 ? findings : null;
}
