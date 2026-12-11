import { z } from "zod";
import { isMap, isScalar, parseDocument } from "yaml";
import type { SvSkill } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { invariant } from "@/lib/short-video/errors";
import { SCIENCE_SKILL_CATALOG } from "@/lib/short-video/science-skill-catalog";
import {
  MAX_SELECTED_SKILL_CHARS,
  SKILL_MARKDOWN_MAX_BYTES,
  SkillFieldsZ,
  SkillPatchZ,
  type SkillItem,
  type SkillSelection,
} from "@/lib/short-video/skills";
import { receipt, userLock, type Tx } from "./store";

const catalog = new Map(SCIENCE_SKILL_CATALOG.map((item) => [item.id, item]));
const ImportZ = z
  .object({ markdown: z.string(), requestId: z.uuid().optional() })
  .strict();

export function parseSkillMarkdown(markdown: string) {
  invariant(
    Buffer.byteLength(markdown) <= SKILL_MARKDOWN_MAX_BYTES,
    413,
    "SKILL_TOO_LARGE",
    "Skill Markdown 最大为 16 KiB"
  );
  invariant(
    !/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/.test(markdown),
    422,
    "INVALID_SKILL_MARKDOWN",
    "请上传 UTF-8 文本格式的 SKILL.md"
  );
  const match =
    /^---[ \t]*\r?\n([\s\S]*?)\r?\n---[ \t]*(?:\r?\n|$)([\s\S]*)$/.exec(
      markdown.replace(/^\uFEFF/, "")
    );
  invariant(
    match,
    422,
    "SKILL_FRONTMATTER_REQUIRED",
    "SKILL.md 开头需要用 --- 包围 name 与 description，下面填写 Skill 正文"
  );
  const document = parseDocument(match[1], { schema: "core", strict: true });
  invariant(
    document.errors.length === 0 &&
      document.warnings.length === 0 &&
      isMap(document.contents),
    422,
    "INVALID_SKILL_FRONTMATTER",
    "请检查 SKILL.md 的 YAML 头部"
  );
  const scalar = (key: string) => {
    const node = document.get(key, true);
    return isScalar(node) && typeof node.value === "string" ? node.value : "";
  };
  return SkillFieldsZ.parse({
    name: scalar("name"),
    description: scalar("description"),
    instructions: match[2],
    renderer: null,
  });
}

function skillItem(row: SvSkill): SkillItem {
  const source = row.builtinId ? catalog.get(row.builtinId)?.source : undefined;
  return {
    ...SkillFieldsZ.parse(row),
    id: row.builtinId ?? row.id,
    enabled: row.enabled,
    version: row.version,
    origin: row.builtinId ? "builtin" : "upload",
    ...(source && { source }),
  };
}

export async function listSkills(userId: string) {
  const rows = await prisma.svSkill.findMany({
    where: { userId },
    orderBy: [{ createdAt: "asc" }, { id: "asc" }],
  });
  const overrides = new Map(
    rows.filter((row) => row.builtinId).map((row) => [row.builtinId, row])
  );
  return {
    items: [
      ...SCIENCE_SKILL_CATALOG.map((item) => {
        const row = overrides.get(item.id);
        return row ? skillItem(row) : item;
      }),
      ...rows.filter((row) => !row.builtinId).map(skillItem),
    ],
  };
}

export async function importSkill(userId: string, raw: unknown) {
  const { markdown, requestId } = ImportZ.parse(raw);
  const fields = parseSkillMarkdown(markdown);
  const data = { userId, ...fields };
  if (!requestId) {
    return { item: skillItem(await prisma.svSkill.create({ data })) };
  }
  const input = { requestId, markdown };
  const ref = await receipt(userId, "skill-import", input, async (tx) =>
    tx.svSkill.create({ data, select: { id: true } })
  );
  return {
    item: skillItem(
      await prisma.svSkill.findFirstOrThrow({
        where: { id: ref.id, userId },
      })
    ),
  };
}

export async function editSkill(userId: string, id: string, raw: unknown) {
  const { version, ...patch } = SkillPatchZ.parse(raw);
  const builtin = catalog.get(id);
  return prisma.$transaction(async (tx) => {
    await userLock(tx, userId);
    const row = await tx.svSkill.findFirst({
      where: builtin
        ? { userId, builtinId: id }
        : { userId, id, builtinId: null },
    });
    invariant(row || builtin, 404, "SKILL_NOT_FOUND", "找不到这项 Skill");
    invariant(
      (row?.version ?? 0) === version,
      409,
      "SKILL_CHANGED",
      "这项 Skill 已在别处更新，请读取最新版本后再保存"
    );
    if (row) {
      return {
        item: skillItem(
          await tx.svSkill.update({
            where: { id: row.id },
            data: { ...patch, version: { increment: 1 } },
          })
        ),
      };
    }
    const fields = SkillFieldsZ.parse(builtin);
    return {
      item: skillItem(
        await tx.svSkill.create({
          data: { ...fields, userId, builtinId: id, ...patch },
        })
      ),
    };
  });
}

export async function snapshotSkills(
  tx: Tx,
  userId: string,
  choices: SkillSelection
) {
  if (!choices.length) return [];
  const ids = choices.map(({ id }) => id);
  const rows = await tx.svSkill.findMany({
    where: {
      userId,
      enabled: true,
      OR: [{ id: { in: ids } }, { builtinId: { in: ids } }],
    },
  });
  const items = new Map(
    rows.map((row) => {
      const { id, version, ...item } = skillItem(row);
      return [id, { ...SkillFieldsZ.parse(item), id, version }] as const;
    })
  );
  const selected = choices.map(({ id, version }) => {
    const item = items.get(id);
    invariant(
      item?.version === version,
      409,
      "SKILL_SELECTION_CHANGED",
      "所选 Skill 已修改或停用，请刷新作品页后重新勾选"
    );
    return item;
  });
  invariant(
    selected.reduce((sum, item) => sum + item.instructions.length, 0) <=
      MAX_SELECTED_SKILL_CHARS,
    422,
    "SKILL_SELECTION_TOO_LARGE",
    "所选 Skill 正文过长，请减少本次勾选项"
  );
  return selected;
}
