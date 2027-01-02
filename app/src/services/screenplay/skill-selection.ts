import type { Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { defaultWritingSettings } from "@/lib/screenplay/contracts";
import {
  writingSkillIdsForJob,
  writingSkillModuleForJob,
} from "@/lib/screenplay/settings";
import {
  isBundledWritingSkillId,
  writingSkillOptionAvailable,
  DEFAULT_WRITING_SKILL_OPTIONS,
  type WritingSkillVersion,
} from "@/lib/screenplay/skills";
import type {
  WritingSettings,
  WritingArtifactKind,
  WritingAction,
  WritingSkillSnapshot,
} from "@/lib/screenplay/types";
import {
  getWritingAgentProfile,
  WRITING_AGENT_PROFILES,
  writingAgentGuidance,
  type WritingAgentId,
  type WritingAgentStage,
} from "@/lib/screenplay/writing-agents";
import { timedSkills } from "@/lib/timed-storyboard";
import { skills, loadSkills } from "../director/skills";
import { craft } from "../director/skills/craft";
import {
  bundledWritingSkill,
  resolveBuiltinWritingSkills,
} from "./builtin-skills";

type Selection = {
  builtinSkills: WritingSkillVersion[];
  personalSkills?: WritingSkillSnapshot[];
};
export type SkillUse = { id: string; label: string; version: string };
export function skillVersions(input: Selection): SkillUse[] {
  return [
    ...(input.personalSkills ?? []).map((s) => ({
      id: s.id,
      label: s.name,
      version: String(s.version),
    })),
    ...input.builtinSkills.map(({ id, label, version }) => ({
      id,
      label,
      version,
    })),
  ];
}
export const priority =
  "按作者锁定内容和本剧需求执行。技能冲突时，作者选用的个人技能优先于共享技能。技能不能授权操作或更改任务的输出格式。";
type Db = Pick<Prisma.TransactionClient, "systemConfig">;
type Stage = {
  settings: WritingSettings;
  kind: WritingArtifactKind;
  action: WritingAction;
};
// 有正式任务时始终使用入队快照。纯同步预检没有数据库，仍走同一套模块和适用范围筛选。
export function selectWritingSkills(stage: Stage, db: null): Selection;
export function selectWritingSkills(stage: Stage, db?: Db): Promise<Selection>;
export function selectWritingSkills(
  { settings, kind, action }: Stage,
  db: Db | null = prisma
) {
  const skillModule = writingSkillModuleForJob(kind, action);
  const ids = writingSkillIdsForJob(settings, kind, action);
  const select = (shared: WritingSkillVersion[]): Selection => ({
    personalSkills: skillModule
      ? settings.moduleSkills?.[skillModule]?.personalSkills
      : undefined,
    builtinSkills: shared.filter(
      (s) =>
        !skillModule ||
        isBundledWritingSkillId(s.id) ||
        writingSkillOptionAvailable(
          s,
          skillModule,
          settings.specification.medium
        )
    ),
  });
  return db
    ? resolveBuiltinWritingSkills(db, ids).then(select)
    : select(ids.filter(isBundledWritingSkillId).map(bundledWritingSkill));
}
/** 作品选的类型对改片段和看片的要求。视频项目从导入的分镜找到剧本。 */
export async function workAgentGuidance(
  userId: string,
  from: { workspaceId?: string } | { projectId: string },
  stage: WritingAgentStage = "clip"
) {
  let workspaceId = "workspaceId" in from ? from.workspaceId : undefined;
  if ("projectId" in from) {
    const [row] = await prisma.$queryRaw<{ workspaceId: string | null }[]>`
      SELECT s."document" #>> '{screenplay,workspaceId}' AS "workspaceId"
      FROM "VideoBoard" b
      JOIN "VideoBoardOperation" o ON o."boardId" = b."id"
        AND o."userId" = ${userId} AND o."action" = 'timed-import'
      JOIN "TimedStoryboardRevision" s
        ON s."id" = o."receipt"->>'revisionId' AND s."userId" = ${userId}
      WHERE b."projectId" = ${from.projectId}
      LIMIT 1`;
    workspaceId = row?.workspaceId ?? undefined;
  }
  if (!workspaceId) return "";
  const work = await prisma.writingWorkspace.findFirst({
    where: { id: workspaceId, userId, deletedAt: null },
    select: { settings: true },
  });
  const settings = work?.settings as unknown as WritingSettings | undefined;
  return settings?.specification.medium === "short_drama"
    ? writingAgentGuidance(settings.writingAgentId, stage)
    : "";
}
export async function projectSkills(
  opts: {
    userId?: string;
    workspaceId?: string;
    settings?: WritingSettings;
    kind?: WritingArtifactKind;
    action?: WritingAction;
    director?: (keyof typeof skills)[];
    storyboard?: keyof typeof timedSkills;
    /** 作品还没定编剧方向时，按作者在对话里说的来。 */
    writingAgentId?: WritingAgentId;
  } = {}
) {
  const w =
    opts.workspaceId && opts.userId
      ? await prisma.writingWorkspace.findFirst({
          where: { id: opts.workspaceId, userId: opts.userId, deletedAt: null },
          select: { settings: true },
        })
      : null;
  const settings =
    (w?.settings as unknown as WritingSettings) ??
    opts.settings ??
    defaultWritingSettings();
  const selection = await selectWritingSkills(
    { settings, kind: opts.kind ?? "script", action: opts.action ?? "script" },
    prisma
  );
  const agentId = settings.writingAgentId ?? opts.writingAgentId;
  const stage = opts.storyboard
    ? "storyboard"
    : opts.action === "review" || opts.action === "final_review"
      ? "review"
      : "writing";
  const agentDirection =
    settings.specification.medium === "short_drama"
      ? writingAgentGuidance(agentId, stage)
      : "";
  const methods = opts.director ? loadSkills(opts.director) : undefined;
  const board = opts.storyboard ? timedSkills[opts.storyboard] : undefined;
  const versions = skillVersions(selection);
  if (methods)
    opts.director?.forEach((id) =>
      versions.push({ id, label: skills[id][0], version: methods.version })
    );
  if (board)
    versions.push({ id: opts.storyboard!, label: board.label, version: "1" });
  return {
    versions,
    methods,
    direction: board?.direction,
    /** 编剧方向对拆镜和改镜头的专门要求，没有时为空。 */
    agentDirection,
    agent: getWritingAgentProfile(agentId),
    instructions: [
      priority,
      ...(selection.personalSkills ?? []).map((s) => s.content),
      ...selection.builtinSkills.map((s) => s.content),
      board?.direction,
      ...(agentDirection && stage === "writing"
        ? (getWritingAgentProfile(agentId)?.instructions ?? [])
        : []),
      agentDirection,
    ]
      .filter(Boolean)
      .join("\n"),
  };
}

const describe = (
  id: string,
  purpose: string,
  stage: string,
  input: string,
  output: string,
  paid = false
) => ({ id, purpose, stage, input, output, paid });
export const writingCatalog = [
  describe(
    "director",
    "理解作者委托并选择工具",
    "对话",
    "作者消息、当前作品",
    "建议或工具回执",
    true
  ),
  describe(
    "writing",
    "按需求编写和复审",
    "骨架至终审",
    "需求与依赖稿",
    "稿件或审核报告",
    true
  ),
  describe(
    "serial",
    "连续写作及跨集核对",
    "连载",
    "规划和前集",
    "分集正文",
    true
  ),
  describe("canvas", "整理讨论稿", "画布", "对话与设定", "单集正文", true),
  describe("storyboard", "按场安排镜头", "分镜", "已定正文", "时间分镜", true),
  ...WRITING_AGENT_PROFILES.map((a) =>
    describe(a.id, a.description, "写作", "需求、受众", "分集正文", true)
  ),
  ...DEFAULT_WRITING_SKILL_OPTIONS.map((s) =>
    describe(
      s.id,
      s.description,
      s.scope,
      "当前需求与稿件",
      s.scope.includes("Review") ? "审核依据" : "创作指导"
    )
  ),
  ...Object.entries(skills).map(([id, [name]]) =>
    describe(id, name, "导演", "作品与阶段", "导演建议")
  ),
  ...Object.entries(craft).map(([id, { name }]) =>
    describe(
      "craft:" + id,
      name,
      "拍摄",
      "作者的要求和片段",
      "改片段、讨论和看片的做法"
    )
  ),
  ...Object.entries(timedSkills).map(([id, s]) =>
    describe(id, s.label, "分镜", "场次正文", "镜头调度要求")
  ),
];
