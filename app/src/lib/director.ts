import { DirectorDispatchZ, type DirectorDispatch } from "./director-stages";
import { randomUUID } from "node:crypto";
import { z } from "zod";
import { resolveAssistantIntent } from "./assistant-intent";

export const DirectorModeZ = z.enum([
  "discuss",
  "inspect",
  "plan",
  "mutate",
  "produce",
  "review",
  "recover",
  "deliver",
]);
export type DirectorMode = z.infer<typeof DirectorModeZ>;

export const DirectorStageZ = z.enum([
  "conversation",
  "requirements",
  "story",
  "writing",
  "storyboard",
  "assets",
  "production",
  "review",
  "delivery",
]);
export type DirectorStage = z.infer<typeof DirectorStageZ>;

export const DirectorRequestZ = z
  .object({
    requestId: z.string().min(1).max(100),
    mode: DirectorModeZ,
    scope: z.object({
      type: z.enum(["series", "project"]),
      id: z.string().min(1).max(100),
      projectId: z.string().min(1).max(100).optional(),
    }),
    objective: z.string().min(1).max(6000),
    constraints: z.object({
      preserve: z.array(z.string().max(300)).max(12),
      change: z.array(z.string().max(300)).max(12),
      budget: z.number().int().min(0).max(99999).optional(),
      quality: z.array(z.string().max(300)).max(12),
    }),
    requestedOutput: z.enum([
      "answer",
      "diagnosis",
      "candidate",
      "plan",
      "artifact",
      "media",
      "report",
      "export",
    ]),
    confirmation: z.enum(["none", "needed", "explicit"]),
    ambiguity: z.array(z.string().max(300)).max(8),
  })
  .strict();
export type DirectorRequest = z.infer<typeof DirectorRequestZ>;

export const DirectorStepZ = z.object({
  id: z.string().min(1).max(100),
  label: z.string().min(1).max(300),
  status: z.enum([
    "pending",
    "running",
    "completed",
    "skipped",
    "failed",
    "unknown",
  ]),
  tool: z.string().max(100).optional(),
  error: z.string().max(500).optional(),
});
export type DirectorStep = z.infer<typeof DirectorStepZ>;

export const DirectorPlanZ = z
  .object({
    id: z.string().min(1).max(100),
    stage: DirectorStageZ,
    objective: z.string().min(1).max(6000),
    status: z.enum([
      "draft",
      "running",
      "awaiting_confirmation",
      "completed",
      "paused",
      "failed",
      "stale",
    ]),
    requiresConfirmation: z.boolean(),
    steps: z.array(DirectorStepZ).max(12),
    blockers: z.array(z.string().max(500)).max(12),
    warnings: z.array(z.string().max(500)).max(12),
    toolCalls: z.array(z.string().max(100)).max(20),
    createdAt: z.string().datetime(),
    updatedAt: z.string().datetime(),
  })
  .strict();
export type DirectorPlan = z.infer<typeof DirectorPlanZ>;

export const DirectorEventZ = z
  .object({
    id: z.string().min(1).max(100),
    type: z.enum([
      "understood",
      "planned",
      "tool_finished",
      "blocked",
      "failed",
      "completed",
    ]),
    message: z.string().min(1).max(1000),
    tool: z.string().max(100).optional(),
    createdAt: z.string().datetime(),
  })
  .strict();
export type DirectorEvent = z.infer<typeof DirectorEventZ>;

export const DirectorSessionZ = z
  .object({
    dispatch: DirectorDispatchZ.optional(),
    request: DirectorRequestZ,
    plan: DirectorPlanZ,
    events: z.array(DirectorEventZ).max(40),
  })
  .strict();
export type DirectorSession = z.infer<typeof DirectorSessionZ>;

type DirectorScope = Pick<DirectorRequest["scope"], "type" | "id"> & {
  projectId?: string;
};

function stageFor(value: string): DirectorStage {
  if (storyOutlineGate(value)) return "writing";
  if (/需求|规格|受众|平台|禁区/u.test(value)) return "requirements";
  if (/故事|世界观|人物|角色|冲突|结局|反转|剧情/u.test(value)) return "story";
  if (/剧本|脚本|大纲|节拍|台词|重写|改写/u.test(value)) return "writing";
  if (/分镜|镜头|故事板|景别|运镜|轴线/u.test(value)) return "storyboard";
  if (/资产|角色图|场景图|道具|参考图/u.test(value)) return "assets";
  if (/视频|成片|生成|制作|配音|音频|合成/u.test(value)) return "production";
  if (/审核|质检|检查|连续性|审片|问题/u.test(value)) return "review";
  if (/导出|交付|发布|下载/u.test(value)) return "delivery";
  return "conversation";
}

function outputFor(
  mode: DirectorMode,
  value: string
): DirectorRequest["requestedOutput"] {
  if (mode === "deliver" || /导出|交付|发布|下载/u.test(value)) return "export";
  if (mode === "produce" && /视频|成片|图片|音频|配音|生成|制作/u.test(value))
    return "media";
  if (mode === "review") return "report";
  if (mode === "mutate") return "candidate";
  if (mode === "plan") return "plan";
  if (mode === "discuss") return "diagnosis";
  return "answer";
}

// 明确指定本轮只要大纲时，后续的分镜、连续性要求和故事里的费用不改变讨论主题。
export function storyOutlineGate(value: string) {
  if (
    !/(?:先|只|仅)(?:要|需|看|给我?|输出|提供|列出|讨论)[^，。！？,!?\n]{0,18}(?:大纲|剧情因果|逻辑问题清单)/u.test(
      value
    )
  )
    return;
  if (
    /执行计划|制作计划|核价|报价|积分|预算|(?:制作|生成|视频|成片|模型)(?:的)?费用/u.test(
      value
    )
  )
    return;
  if (/跨集|全剧|结构重组|拆分/u.test(value)) return "G2";
  const count = value.match(
    /(第\s*)?(\d{1,3}|[一二两三四五六七八九十]{1,3})\s*集(?:的|总体|故事|剧情|分集)*大纲/u
  );
  return count && !count[1] && !/^(?:1|一)$/u.test(count[2]) ? "G2" : "G3";
}

export function asksForPlanOnly(value: string) {
  return (
    !!storyOutlineGate(value) ||
    /(?:先|只|仅)[^，。！？\n]{0,22}(?:方案|计划|建议|分析|诊断|评估|思路|步骤)|(?:先别|暂不|不要|禁止|不许|不实际)(?:直接|立即|动手|开始)?(?:改|写|生成|动|提交|执行|制作|扣费|重写|重新|创建)|只读|先讨论|只讨论/u.test(
      value
    )
  );
}
function modeFor(value: string): DirectorMode {
  if (asksForPlanOnly(value)) return "plan";
  if (/是否|有没有|现在.*吗|生成了?吗|做好了?吗|进度|状态|做到哪/u.test(value))
    return "inspect";
  const intent = resolveAssistantIntent(value);
  if (/导出|交付|发布|下载/u.test(value)) return "deliver";
  if (/重试|恢复|继续|暂停|停止|取消|卡住|没反应|失败|异常/u.test(value))
    return "recover";
  if (/进度|状态|做到哪|完成了吗|生成了吗|生成到|是否在/u.test(value))
    return "inspect";
  if (/重写|改写|重新创作.*(?:剧本|脚本)|剧本.*重新/u.test(value))
    return "mutate";
  const production = /生成|制作|创作|做成|拍摄|渲染|补齐|开始全剧|整剧/u.test(
    value
  );
  if (/审核|质检|检查|审片|连续性|问题|冲突|节奏/u.test(value) && !production)
    return "review";
  if (/建议|推荐|怎么|如何|哪个好|怎么看|讨论|聊聊|为什么/u.test(value))
    return "discuss";
  if (/修改|改成|改为|重写|改写|删掉|补充|调整|润色/u.test(value))
    return "mutate";
  if (intent.bgmOnly || production) return "produce";
  if (/计划|规划|报价|预算|缺什么|下一步|安排/u.test(value)) return "plan";
  return "discuss";
}

function confirmationFor(
  mode: DirectorMode,
  value: string
): DirectorRequest["confirmation"] {
  if (mode === "plan" || mode === "inspect" || mode === "discuss")
    return "none";
  if (mode === "produce" && resolveAssistantIntent(value).bgmOnly)
    return "none";
  if (/确认|同意|批准|开始执行|立即执行|就按这个/u.test(value))
    return "explicit";
  if (
    mode === "produce" ||
    mode === "deliver" ||
    (mode === "mutate" && /整部|全剧|全部|批量/u.test(value))
  )
    return "needed";
  return "none";
}

function constraintsFor(value: string) {
  const budget = value.match(
    /(?:最多|上限|预算|不超过)\s*(\d{1,5})\s*(?:个)?积分/u
  );
  const preserve = [
    ...value.matchAll(
      /(?:保留|保持)(?:住|原有|当前)?([^，。；;！？!?\n]{1,80})/gu
    ),
  ].map((match) => match[1].trim());
  const change = [
    ...value.matchAll(
      /(?:修改|改变|调整|重写|改写)([^，。；;！？!?\n]{1,80})/gu
    ),
  ].map((match) => match[1].trim());
  return {
    ...(budget?.[1] && { budget: Number(budget[1]) }),
    preserve: preserve.slice(0, 12),
    change: change.slice(0, 12),
    quality: /高质量|电影感|专业|精细|连贯|一致性/u.test(value)
      ? ["保持专业质量和连续性"]
      : [],
  };
}

export function createDirectorRequest(input: {
  requestId: string;
  scope: DirectorScope;
  content: string;
}): DirectorRequest {
  const content = input.content.normalize("NFKC").trim();
  const mode = modeFor(content);
  const ambiguity: string[] = [];
  if (
    input.scope.type === "series" &&
    !input.scope.projectId &&
    /第\s*\d+\s*集/u.test(content)
  )
    ambiguity.push("当前是系列范围，请明确需要操作哪一集");
  if (
    (mode === "produce" || mode === "deliver") &&
    !resolveAssistantIntent(content).bgmOnly &&
    !constraintsFor(content).budget
  )
    ambiguity.push("尚未提供积分上限，生成前需要核对预算");
  return DirectorRequestZ.parse({
    requestId: input.requestId,
    mode,
    scope: input.scope,
    objective: content.slice(0, 6000),
    constraints: constraintsFor(content),
    requestedOutput: outputFor(mode, content),
    confirmation: confirmationFor(mode, content),
    ambiguity,
  });
}

function stageLabel(stage: DirectorStage) {
  return {
    conversation: "项目对话",
    requirements: "需求规格",
    story: "故事与人物",
    writing: "剧本撰写",
    storyboard: "分镜导演",
    assets: "素材准备",
    production: "媒体制作",
    review: "审核质检",
    delivery: "交付导出",
  }[stage];
}

export function createDirectorSession(
  request: DirectorRequest,
  stage: DirectorStage = stageFor(request.objective)
): DirectorSession {
  const now = new Date().toISOString();
  const requiresConfirmation = request.confirmation === "needed";
  const steps: DirectorStep[] = [
    { id: "understand", label: "理解用户目标", status: "completed" },
    { id: "inspect", label: "核对项目事实与依赖", status: "running" },
    {
      id: "decide",
      label: `作出${stageLabel(stage)}决策`,
      status: "pending",
    },
    {
      id: requiresConfirmation ? "confirm" : "execute",
      label: requiresConfirmation ? "等待用户确认计划" : "执行已授权动作",
      status: "pending",
    },
  ];
  return {
    request,
    plan: {
      id: randomUUID(),
      stage,
      objective: request.objective,
      status: "running",
      requiresConfirmation,
      steps,
      blockers: request.ambiguity,
      warnings: [],
      toolCalls: [],
      createdAt: now,
      updatedAt: now,
    },
    events: [
      {
        id: randomUUID(),
        type: "understood",
        message: `已识别为${stageLabel(stage)}请求，目标是${request.objective.slice(0, 900)}`,
        createdAt: now,
      },
      {
        id: randomUUID(),
        type: "planned",
        message: requiresConfirmation
          ? "将先核对项目状态并生成计划，涉及批量或外部生成时等待确认"
          : "将核对项目状态后直接完成低风险动作或给出判断",
        createdAt: now,
      },
    ],
  };
}

export function finishDirectorSession(
  session: DirectorSession,
  input: {
    toolCalls?: string[];
    error?: string;
    dispatch?: DirectorDispatch;
    awaiting?: boolean;
  }
): DirectorSession {
  const now = new Date().toISOString();
  const toolCalls = [...new Set(input.toolCalls ?? [])].slice(0, 20);
  const failed = Boolean(input.error);
  const awaiting =
    !failed && (input.awaiting ?? toolCalls.includes("plan_production"));
  const status = failed
    ? "failed"
    : awaiting
      ? "awaiting_confirmation"
      : "completed";
  const steps = session.plan.steps.map((old) => {
    const step =
      old.id === "execute" && awaiting
        ? { ...old, id: "confirm", label: "等待用户确认计划" }
        : old;
    return {
      ...step,
      status:
        failed && step.status !== "completed"
          ? ("failed" as const)
          : step.id === "inspect" || step.id === "decide"
            ? ("completed" as const)
            : step.id === "confirm" && awaiting
              ? ("pending" as const)
              : step.status === "pending" || step.status === "running"
                ? ("completed" as const)
                : step.status,
      ...(failed &&
        step.id === "execute" && { error: input.error?.slice(0, 500) }),
    };
  });
  const events = [...session.events];
  if (input.dispatch)
    events.push({
      id: randomUUID(),
      type: "planned",
      message: input.dispatch.reason,
      createdAt: now,
    });
  for (const tool of toolCalls)
    events.push({
      id: randomUUID(),
      type: "tool_finished",
      tool,
      message: `已调用工具 ${tool}`,
      createdAt: now,
    });
  if (failed)
    events.push({
      id: randomUUID(),
      type: "failed",
      message: input.error?.slice(0, 500) || "导演执行未完成，已保留当前状态",
      createdAt: now,
    });
  else
    events.push({
      id: randomUUID(),
      type: awaiting ? "planned" : "completed",
      message: awaiting
        ? "已列出范围与计划，等待用户确认"
        : "本轮导演分析和工具调用已完成",
      createdAt: now,
    });
  return DirectorSessionZ.parse({
    ...session,
    ...(input.dispatch && { dispatch: input.dispatch }),
    plan: {
      ...session.plan,
      requiresConfirmation: awaiting,
      status,
      steps,
      toolCalls,
      updatedAt: now,
    },
    events: events.slice(-40),
  });
}
