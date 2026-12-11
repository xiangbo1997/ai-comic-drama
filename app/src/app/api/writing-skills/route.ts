import { NextRequest } from "next/server";
import { writingApi } from "@/services/screenplay/http";
import { listBuiltinWritingSkills } from "@/services/screenplay/builtin-skills";

export function GET(request: NextRequest) {
  return writingApi(request, async () =>
    (await listBuiltinWritingSkills()).map(
      ({ id, label, description, scope, shortDrama, version }) => ({
        id,
        label,
        description,
        scope,
        shortDrama,
        version,
      })
    )
  );
}
