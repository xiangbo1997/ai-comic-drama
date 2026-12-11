import type { NextRequest } from "next/server";
import { z } from "zod";
import { WritingSkillInputZ } from "@/lib/screenplay/contracts";
import { writingApi, writingBody } from "@/services/screenplay/http";
import {
  deletePersonalWritingSkill,
  listPersonalWritingSkills,
  savePersonalWritingSkill,
} from "@/services/screenplay/personal-skills";

const VersionedSkillZ = z.object({
  id: z.uuid(),
  expectedVersion: z.number().int().positive(),
});

export function GET(request: NextRequest) {
  return writingApi(request, listPersonalWritingSkills);
}

export function POST(request: NextRequest) {
  return writingApi(request, async (userId) =>
    savePersonalWritingSkill(
      userId,
      WritingSkillInputZ.parse(await writingBody(request, 100_000))
    )
  );
}

export function PATCH(request: NextRequest) {
  return writingApi(request, async (userId) =>
    savePersonalWritingSkill(
      userId,
      VersionedSkillZ.extend(WritingSkillInputZ.shape).parse(
        await writingBody(request, 100_000)
      )
    )
  );
}

export function DELETE(request: NextRequest) {
  return writingApi(request, async (userId) => {
    const { id, expectedVersion } = VersionedSkillZ.parse(
      await writingBody(request, 1024)
    );
    return deletePersonalWritingSkill(userId, id, expectedVersion);
  });
}
