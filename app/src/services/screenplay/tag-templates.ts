import { Prisma } from "@prisma/client";
import { z } from "zod";
import { prisma } from "@/lib/prisma";
import { type WritingTagTemplateInputZ } from "@/lib/screenplay/contracts";
import { DRAMA_TECHNIQUE_IDS } from "@/lib/screenplay/techniques";
import { WritingHttpError } from "./errors";

type Input = z.infer<typeof WritingTagTemplateInputZ>;
const templateFields = {
  id: true,
  name: true,
  tags: true,
  description: true,
  primaryConflictTag: true,
  technique: true,
  storyPositioning: true,
  createdAt: true,
  updatedAt: true,
} as const;
type TemplateRow = Prisma.WritingTagTemplateGetPayload<{
  select: typeof templateFields;
}>;

function templateView(row: TemplateRow) {
  return {
    ...row,
    primaryConflictTag: row.primaryConflictTag ?? undefined,
    technique: DRAMA_TECHNIQUE_IDS.find((id) => id === row.technique),
    storyPositioning: row.storyPositioning ?? undefined,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

function templateData(input: Input) {
  return {
    ...input,
    description: input.description ?? "",
    primaryConflictTag: input.primaryConflictTag ?? null,
    technique: input.technique ?? null,
    storyPositioning: input.storyPositioning ?? null,
  };
}

export async function listWritingTagTemplates(userId: string) {
  const rows = await prisma.writingTagTemplate.findMany({
    where: { userId },
    orderBy: [{ updatedAt: "desc" }, { id: "desc" }],
    select: templateFields,
  });
  return rows.map(templateView);
}

export function saveWritingTagTemplate(userId: string, input: Input) {
  const data = templateData(input);
  return prisma.$transaction(async (tx) => {
    // 重试时复用相同快照，避免覆盖同名但内容不同的模板。
    await tx.writingTagTemplate.createMany({
      data: [{ userId, ...data }],
      skipDuplicates: true,
    });
    const template = await tx.writingTagTemplate.findUnique({
      where: { userId_name: { userId, name: data.name } },
      select: templateFields,
    });
    if (!template) throw new WritingHttpError("模板已变化，请重试", 409);
    if (
      template.description !== data.description ||
      template.primaryConflictTag !== data.primaryConflictTag ||
      template.technique !== data.technique ||
      template.storyPositioning !== data.storyPositioning ||
      template.tags.length !== data.tags.length ||
      template.tags.some((tag, index) => tag !== data.tags[index])
    )
      throw new WritingHttpError("已有同名模板，请换一个名称", 409);
    return templateView(template);
  });
}

export async function updateWritingTagTemplate(
  userId: string,
  id: string,
  expectedUpdatedAt: string,
  input: Input
) {
  try {
    return await prisma.$transaction(async (tx) => {
      const expected = new Date(expectedUpdatedAt);
      const changed = await tx.writingTagTemplate.updateMany({
        where: { id, userId, updatedAt: expected },
        data: {
          ...templateData(input),
          updatedAt: new Date(Math.max(Date.now(), expected.getTime() + 1)),
        },
      });
      if (!changed.count) {
        const exists = await tx.writingTagTemplate.findFirst({
          where: { id, userId },
          select: { id: true },
        });
        if (!exists) throw new WritingHttpError("找不到该标签模板", 404);
        throw new WritingHttpError("模板已有较新版本，请重新打开标签模板", 409);
      }
      return templateView(
        await tx.writingTagTemplate.findUniqueOrThrow({
          where: { id },
          select: templateFields,
        })
      );
    });
  } catch (error) {
    if (
      error instanceof Prisma.PrismaClientKnownRequestError &&
      error.code === "P2002"
    )
      throw new WritingHttpError("已有同名模板，请换一个名称", 409);
    throw error;
  }
}

export async function deleteWritingTagTemplate(userId: string, id: string) {
  const result = await prisma.writingTagTemplate.deleteMany({
    where: { userId, id },
  });
  if (!result.count) throw new WritingHttpError("找不到该标签模板", 404);
  return { deleted: true };
}
