import { z } from "zod";

// 各角色使用自己的校验器和技能。这里只声明依赖及可公开的职责，不授予写入权限。
export const GateZ = z.enum([
  "G0",
  "G1",
  "G2",
  "G3",
  "G4",
  "G5",
  "G6",
  "G7",
  "G8",
  "G9",
  "G10",
  "G11",
  "G12",
]);
export type Gate = z.infer<typeof GateZ>;
export const gateStates = {
  missing: "待准备",
  ready: "已有依据",
  review: "待复核",
  blocked: "受阻",
  stale: "依据已过期",
  running: "处理中",
  unknown: "结果待核对",
  confirm: "待确认",
  skipped: "沿用已有稿件",
};
export type GateState = keyof typeof gateStates;

function role(
  label: string,
  agent: string,
  dependsOn: Gate[],
  skill: string,
  check: string
) {
  return { label, agent, dependsOn, skill, check };
}
export const roles = {
  G0: role(
    "规格与需求",
    "需求制片",
    [],
    "short-drama-story-architect",
    "先确认受众、画幅、单集时长、题材禁区和必须保留的内容。"
  ),
  G1: role(
    "故事骨架",
    "故事架构师",
    ["G0"],
    "short-drama-story-architect",
    "检验主角的欲望、阻力、主动选择及不可逆代价，核对结局承诺。"
  ),
  G2: role(
    "全剧规划",
    "全剧统筹",
    ["G1"],
    "series-arc-planner",
    "按集追踪关系变化、信息差和伏笔回收，检查结局是否来自人物选择。"
  ),
  G3: role(
    "分集大纲",
    "分集编剧",
    ["G2"],
    "episode-screenplay-writer",
    "用开场钩子、本集目标、结果和集尾悬念检验本集是否推进主线。"
  ),
  G4: role(
    "分集节拍",
    "节奏指导",
    ["G3"],
    "episode-screenplay-writer",
    "逐拍核对动作、信息增量、情绪转折和可用秒数，标出重复铺垫。"
  ),
  G5: role(
    "分集正文",
    "编剧与审稿",
    ["G4"],
    "screenplay-quality-auditor",
    "区分对白、潜台词与可见动作，结合当前审核及人工锁提出可表演的改法。"
  ),
  G6: role(
    "生产清单",
    "制片统筹",
    ["G5"],
    "comic-drama-audio",
    "按正文版本列场次、角色、场景、道具、声轨和不可拍的内容。"
  ),
  G7: role(
    "时间分镜",
    "分镜编排",
    ["G6"],
    "comic-drama-shot-language",
    "核对原文覆盖、镜头时长与声音切入点。分镜必须绑定当前正文。"
  ),
  G8: role(
    "导演调度",
    "分镜导演与场记",
    ["G7"],
    "comic-drama-shot-language",
    "逐镜核对轴线、视线和动作方向，检查对白能否在镜内说完。"
  ),
  G9: role(
    "资产绑定",
    "美术与连续性",
    ["G6", "G7"],
    "comic-drama-character-consistency",
    "核对造型、持物手和场景时段，逐镜确认参考图的版本、用途与审核。"
  ),
  G10: role(
    "生成计划",
    "执行制片",
    ["G8", "G9"],
    "comic-drama-character-consistency",
    "根据实际模型、时长、槽位、费用上限和人工锁核价，变更后重新确认。"
  ),
  G11: role(
    "媒体生成",
    "视频与声音导演",
    ["G10"],
    "comic-drama-audio",
    "按镜号检查视频、口型、对白与声场，未知任务只核对原回执。"
  ),
  G12: role(
    "质检交付",
    "视听质检与剪辑",
    ["G11"],
    "comic-drama-export-spec",
    "核对黑屏、静帧、画幅、音轨、字幕、内容审核和导出文件。发布前人工回看。"
  ),
} satisfies Record<Gate, ReturnType<typeof role>>;

export type DirectorStageResult = (typeof roles)[Gate] & {
  id: Gate;
  state: GateState;
  detail: string;
  affected: Gate[];
  locked: boolean;
};
export type DirectorKnowledgeItem = {
  id: string;
  gate: Gate;
  scope:
    | "global"
    | "series"
    | "project"
    | "episode"
    | "scene"
    | "asset"
    | "workspace"
    | "thread";
  scopeId: string;
  kind:
    | "fact"
    | "constraint"
    | "preference"
    | "decision"
    | "observation"
    | "suggestion";
  subject: string;
  predicate: string;
  value: string;
  source: "project" | "revision" | "review" | "task" | "skill" | "user";
  sourceId: string;
  revisionId?: string;
  evidence: { location: string; quote: string }[];
  confidence: "confirmed" | "reviewed" | "inferred" | "unknown";
  authority: number;
  locked: boolean;
  status: "active" | "stale" | "superseded" | "rejected";
  createdAt: string;
  updatedAt: string;
};
export const DirectorDispatchZ = z.object({
  focus: GateZ,
  next: GateZ.nullable(),
  episode: z.number().int().optional(),
  agents: z.array(GateZ).max(13),
  reason: z.string().max(500),
  evidence: z.array(z.string().max(150)).max(16),
  affected: z.array(GateZ).max(13),
  conflicts: z.array(z.string().max(320)).max(8),
  truncated: z.boolean(),
});
export type DirectorDispatch = z.infer<typeof DirectorDispatchZ>;
export interface DirectorReport extends DirectorDispatch {
  job?: string;
  title: string;
  stages: DirectorStageResult[];
  knowledge: DirectorKnowledgeItem[];
  episodes: number[];
  workspaceId?: string;
  projectId?: string;
  action?: {
    id: string;
    label: string;
    gate: Gate;
    model: string;
    version: number;
  };
}
