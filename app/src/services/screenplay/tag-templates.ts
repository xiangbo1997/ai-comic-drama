import { prisma } from "@/lib/prisma";
import type { WritingTagTemplate } from "@/lib/screenplay/types";
import { WritingStoreError } from "./store";

const templateFields = { id: true, name: true, tags: true } as const;

export function listWritingTagTemplates(userId: string) {
  return prisma.writingTagTemplate.findMany({
    where: { userId },
    orderBy: [{ createdAt: "desc" }, { id: "desc" }],
    select: templateFields,
  });
}

export function saveWritingTagTemplate(
  userId: string,
  input: Omit<WritingTagTemplate, "id">
) {
  const { name, tags } = input;
  return prisma.$transaction(async (tx) => {
    // 重试时复用相同快照，不覆盖同名但内容不同的模板。
    await tx.writingTagTemplate.createMany({
      data: [{ userId, name, tags }],
      skipDuplicates: true,
    });
    const template = await tx.writingTagTemplate.findUnique({
      where: { userId_name: { userId, name } },
      select: templateFields,
    });
    if (!template) throw new WritingStoreError("模板已变化，请重试", 409);
    if (
      template.tags.length !== tags.length ||
      template.tags.some((tag, index) => tag !== tags[index])
    )
      throw new WritingStoreError("已有同名模板，请换一个名称", 409);
    return template;
  });
}

export async function deleteWritingTagTemplate(userId: string, id: string) {
  const result = await prisma.writingTagTemplate.deleteMany({
    where: { userId, id },
  });
  if (!result.count) throw new WritingStoreError("找不到该标签模板", 404);
  return { deleted: true };
}
