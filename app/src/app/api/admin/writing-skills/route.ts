import type { NextRequest } from "next/server";
import { requireAdmin } from "@/lib/admin";
import { requestIp } from "@/lib/admin-audit";
import { writingApi, writingBody } from "@/services/screenplay/http";
import {
  CreateBuiltinSkillZ,
  listBuiltinWritingSkills,
  mutateBuiltinWritingSkill,
  UpdateBuiltinSkillZ,
  VersionedBuiltinSkillZ,
} from "@/services/screenplay/builtin-skills";

export function GET(request: NextRequest) {
  return writingApi(request, async () => {
    const gate = await requireAdmin();
    return gate.response ?? listBuiltinWritingSkills(true);
  });
}

function mutate(request: NextRequest, action: "create" | "update" | "delete") {
  return writingApi(request, async () => {
    const gate = await requireAdmin();
    if (gate.response) return gate.response;
    const body = await writingBody(
      request,
      action === "delete" ? 1024 : 100_000
    );
    const mutation =
      action === "create"
        ? { action, input: CreateBuiltinSkillZ.parse(body) }
        : action === "update"
          ? { action, input: UpdateBuiltinSkillZ.parse(body) }
          : { action, input: VersionedBuiltinSkillZ.parse(body) };
    return mutateBuiltinWritingSkill(
      mutation,
      gate.admin.id,
      requestIp(request)
    );
  });
}

export function POST(request: NextRequest) {
  return mutate(request, "create");
}

export function PATCH(request: NextRequest) {
  return mutate(request, "update");
}

export function DELETE(request: NextRequest) {
  return mutate(request, "delete");
}
