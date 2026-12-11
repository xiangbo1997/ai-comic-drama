import { readFileSync } from "node:fs";
import { randomUUID } from "node:crypto";
import path from "node:path";
import { z } from "zod";
import { prisma } from "@/lib/prisma";
import { stableHash } from "@/lib/short-video/hash";
import {
  BUILTIN_WRITING_SKILL_IDS,
  CONTINUITY_PLANNER_SKILL_ID,
  DEFAULT_WRITING_SKILL_OPTIONS,
  STORY_DOCTOR_SKILL,
  WRITING_SKILL_MODULES,
  isBundledWritingSkillId,
  type BuiltinWritingSkillId,
  type CatalogWritingSkillId,
  type ManagedWritingSkill,
  type WritingSkillVersion,
} from "@/lib/screenplay/skills";
import type { Prisma } from "@prisma/client";
import { CatalogWritingSkillIdZ } from "@/lib/screenplay/contracts";

function skillError(message: string, status = 409) {
  return Object.assign(new Error(message), { status });
}

const keyPrefix = "writing.skill.";
const skillKey = (id: CatalogWritingSkillId) => keyPrefix + id;
const bundledInstructions: Partial<Record<BuiltinWritingSkillId, string>> = {
  "story-causality":
    "写清角色或受众要达成什么、采取什么行动、行动如何改变局面。起点、阻碍、抉择和结尾互相承接。广告的卖点、演示和行动指引均以已提供的资料为准。",
  "skeleton-evidence-review":
    "核对目标与结尾、行动主体、知情顺序、事实和因果。每个问题标明原句与影响，建议能在当前骨架落实的最小改动。修订时保留已经成立的人物动机和事实，并列出需要核对的事项。",
  "screenplay-scene-craft":
    "沿用当前单元的目标与事件，写清每个场面或节拍中的动作、信息变化和后果。对白和道具应服务于动作，按作品规格控制节奏与时长。按当前任务要求输出大纲、节拍或正文。",
  "screenplay-evidence-review":
    "从当前稿件引用原句，核对关键动作、信息顺序、角色或商品事实及事件承接。指出具体改动位置和可执行的建议。终审时引用相关单元，标出跨单元出入和结局未兑现的部分。",
};
const fields = {
  label: z.string().trim().min(1).max(100),
  description: z.string().trim().min(1).max(500),
  content: z.string().trim().min(1).max(16000),
  revisionContent: z.string().trim().min(1).max(8000).optional(),
};
const StoredSkillZ = z.object({
  ...fields,
  revision: z.number().int().positive(),
  removed: z.boolean().optional(),
  scope: z.enum(WRITING_SKILL_MODULES).optional(),
  shortDrama: z.boolean().optional(),
});

export const CreateBuiltinSkillZ = z.object({
  label: fields.label,
  description: fields.description,
  content: fields.content,
  scope: z.enum(WRITING_SKILL_MODULES),
  shortDrama: z.boolean(),
});
export const VersionedBuiltinSkillZ = z.object({
  id: CatalogWritingSkillIdZ,
  expectedVersion: z.string().min(1).max(60),
});
const EditBuiltinSkillZ = VersionedBuiltinSkillZ.extend(fields).refine(
  (value) => (value.id === STORY_DOCTOR_SKILL.id) === !!value.revisionContent
);
export const UpdateBuiltinSkillZ = z.union([
  VersionedBuiltinSkillZ.extend({ restore: z.literal(true) }),
  EditBuiltinSkillZ,
]);
export function bundledWritingSkill(
  id: BuiltinWritingSkillId
): WritingSkillVersion {
  const option = DEFAULT_WRITING_SKILL_OPTIONS.find(
    (entry) => entry.id === id
  )!;
  const content =
    bundledInstructions[id] ??
    (id === CONTINUITY_PLANNER_SKILL_ID
      ? "逐单元列出角色行动、结果及下一单元承接。让关键事件标明具体行动者、知情来源和因果，核对人物关系、持有的物品、时间与已确认事实。将伏笔开端与回收绑定同一条线索和实际单元。影片按场面检查动机与状态变化。口播按功能段核对演示、来源证据与行动召唤，不为商品虚构卖点。审核时引用现存规划证据，定位发生冲突的两个单元。"
      : readFileSync(
          path.resolve(process.cwd(), "../.agents/skills", id, "SKILL.md"),
          "utf8"
        ).trim());
  const revisionContent =
    id === STORY_DOCTOR_SKILL.id
      ? "按当前审稿中可定位的原句逐项修订。每个替换优先在已有可拍场面里补必要的行动、代价或证据。核对修改影响的前后集，追踪人物知情、关系改变、物件交接和终集兑现。资金决定结果时核对主体和实际到账。保留必保情节、事实及结局。信息或授权不够时列为待核对。按本任务的局部替换结构返回。"
      : undefined;
  return {
    ...option,
    content,
    revisionContent,
    digest: stableHash({ content, revisionContent }),
  };
}

function materialize(
  id: CatalogWritingSkillId,
  value: Prisma.JsonValue | undefined
): ManagedWritingSkill | undefined {
  if (value === undefined)
    return isBundledWritingSkillId(id)
      ? { ...bundledWritingSkill(id), removed: false }
      : undefined;
  const entry = DEFAULT_WRITING_SKILL_OPTIONS.find(
    (option) => option.id === id
  )!;
  const {
    revision,
    removed = false,
    scope,
    shortDrama,
    ...saved
  } = StoredSkillZ.parse(value);
  if (!entry && (!scope || shortDrama === undefined)) return undefined;
  return {
    id,
    scope: entry?.scope ?? scope!,
    shortDrama: entry?.shortDrama ?? shortDrama!,
    ...saved,
    removed,
    version: entry ? `${entry.version}+${revision}` : String(revision),
    digest: stableHash({
      content: saved.content,
      revisionContent: saved.revisionContent,
    }),
  };
}

export async function resolveBuiltinWritingSkills(
  db: Pick<Prisma.TransactionClient, "systemConfig">,
  ids: CatalogWritingSkillId[],
  includeRemoved = false
): Promise<WritingSkillVersion[]> {
  if (!ids.length) return [];
  const rows = await db.systemConfig.findMany({
    where: { key: { in: ids.map(skillKey) } },
  });
  const values = new Map(rows.map((row) => [row.key, row.value]));
  return ids.flatMap((id) => {
    const skill = materialize(id, values.get(skillKey(id)));
    if (!skill || (skill.removed && !includeRemoved)) return [];
    const { removed: _removed, ...version } = skill;
    return [version];
  });
}

export async function listBuiltinWritingSkills(includeRemoved = false) {
  const rows = await prisma.systemConfig.findMany({
    where: { key: { startsWith: keyPrefix } },
  });
  const values = new Map(rows.map((row) => [row.key, row.value]));
  const sharedIds = rows.flatMap(({ key }) => {
    const parsed = CatalogWritingSkillIdZ.safeParse(
      key.slice(keyPrefix.length)
    );
    return parsed.success && !isBundledWritingSkillId(parsed.data)
      ? [parsed.data]
      : [];
  });
  return [...BUILTIN_WRITING_SKILL_IDS, ...sharedIds].flatMap((id) => {
    const skill = materialize(id, values.get(skillKey(id)));
    return skill && (includeRemoved || !skill.removed) ? [skill] : [];
  });
}

type BuiltinSkillMutation =
  | { action: "create"; input: z.infer<typeof CreateBuiltinSkillZ> }
  | { action: "update"; input: z.infer<typeof UpdateBuiltinSkillZ> }
  | { action: "delete"; input: z.infer<typeof VersionedBuiltinSkillZ> };

export async function mutateBuiltinWritingSkill(
  mutation: BuiltinSkillMutation,
  actorId: string,
  ip?: string
) {
  const { action, input } = mutation;
  const id: CatalogWritingSkillId =
    "id" in input ? input.id : `shared-${randomUUID()}`;
  const key = skillKey(id);
  return prisma.$transaction(async (tx) => {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${key}, 0))`;
    const row = await tx.systemConfig.findUnique({ where: { key } });
    const before = materialize(id, row?.value);
    if ("expectedVersion" in input && before?.version !== input.expectedVersion)
      throw skillError(
        "此 Skill 已更新，请读取最新版本后再操作",
        before ? 409 : 404
      );
    const restoring = "restore" in input;
    if (before?.removed && !restoring)
      throw skillError("此 Skill 已删除，恢复后可再次编辑", 409);
    if (restoring && !before?.removed)
      throw skillError("此 Skill 已经在使用中", 409);
    const source = "content" in input ? input : before!;
    const { label, description, content } = source;
    const value = {
      label,
      description,
      content,
      ...(source && "revisionContent" in source && source.revisionContent
        ? { revisionContent: source.revisionContent }
        : {}),
      ...(action === "create"
        ? { scope: mutation.input.scope, shortDrama: mutation.input.shortDrama }
        : { scope: before!.scope, shortDrama: before!.shortDrama }),
      revision: (row ? StoredSkillZ.parse(row.value).revision : 0) + 1,
      removed: action === "delete",
    };
    await tx.systemConfig.upsert({
      where: { key },
      create: { key, value, updatedById: actorId },
      update: { value, updatedById: actorId },
    });
    const after = materialize(id, value)!;
    await tx.adminAuditLog.create({
      data: {
        actorId,
        action: `writing_skill.${restoring ? "restore" : action}`,
        targetType: "writing_skill",
        targetId: id,
        ...(before
          ? {
              before: {
                label: before.label,
                version: before.version,
                digest: before.digest,
                removed: before.removed,
              },
            }
          : {}),
        after: {
          label: after.label,
          version: after.version,
          digest: after.digest,
          removed: after.removed,
        },
        ip,
      },
    });
    return after;
  });
}
