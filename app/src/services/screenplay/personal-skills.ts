import { randomUUID } from "node:crypto";
import type { Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import type { WritingSkillSnapshot } from "@/lib/screenplay/types";

class PersonalWritingSkillConflict extends Error {
  readonly status = 409;
}

export function listPersonalWritingSkills(userId: string) {
  return prisma.$queryRaw<WritingSkillSnapshot[]>`
    SELECT id, name, content, version FROM "WritingSkill"
    WHERE "userId" = ${userId} ORDER BY "updatedAt" DESC, id
  `;
}

export function savePersonalWritingSkill(
  userId: string,
  input: {
    name: string;
    content: string;
    id?: string;
    expectedVersion?: number;
  }
) {
  const { name, content, id, expectedVersion } = input;
  return prisma.$transaction(async (tx) => {
    if (id) {
      const [updated] = await tx.$queryRaw<WritingSkillSnapshot[]>`
        UPDATE "WritingSkill"
        SET name = ${name}, content = ${content}, version = version + 1, "updatedAt" = CURRENT_TIMESTAMP
        WHERE id = ${id} AND "userId" = ${userId} AND version = ${expectedVersion}
        RETURNING id, name, content, version
      `;
      if (!updated)
        throw new PersonalWritingSkillConflict(
          "Skill 已更新或不存在，请重新打开后再保存"
        );
      return updated;
    }
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${"writing-skills:" + userId}, 0))`;
    const [same] = await tx.$queryRaw<WritingSkillSnapshot[]>`
      SELECT id, name, content, version FROM "WritingSkill"
      WHERE "userId" = ${userId} AND name = ${name} AND content = ${content} LIMIT 1
    `;
    if (same) return same;
    const [created] = await tx.$queryRaw<WritingSkillSnapshot[]>`
      INSERT INTO "WritingSkill" (id, "userId", name, content, "updatedAt")
      VALUES (${randomUUID()}, ${userId}, ${name}, ${content}, CURRENT_TIMESTAMP)
      RETURNING id, name, content, version
    `;
    return created;
  });
}

export async function deletePersonalWritingSkill(
  userId: string,
  id: string,
  expectedVersion: number
) {
  const count = await prisma.$executeRaw`
    DELETE FROM "WritingSkill"
    WHERE id = ${id} AND "userId" = ${userId} AND version = ${expectedVersion}
  `;
  if (!count)
    throw new PersonalWritingSkillConflict(
      "Skill 已更新或不存在，请刷新个人库后重试"
    );
  return { id };
}

export async function resolvePersonalWritingSkills(
  tx: Prisma.TransactionClient,
  userId: string,
  requested: WritingSkillSnapshot[] | undefined,
  saved: WritingSkillSnapshot[] | undefined
) {
  if (!requested?.length) return undefined;
  return Promise.all(
    requested.map(async ({ id, version }) => {
      const previous = saved?.find(
        (item) => item.id === id && item.version === version
      );
      if (previous) return previous;
      const [current] = await tx.$queryRaw<WritingSkillSnapshot[]>`
      SELECT id, name, content, version FROM "WritingSkill"
      WHERE "userId" = ${userId} AND id = ${id} AND version = ${version}
    `;
      if (!current)
        throw new PersonalWritingSkillConflict(
          "所选 Skill 版本已变化或不可用，请重新选择后保存"
        );
      return current;
    })
  );
}
