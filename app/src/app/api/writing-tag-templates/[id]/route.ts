import type { NextRequest } from "next/server";
import { z } from "zod";
import { writingApi } from "@/services/screenplay/http";
import { deleteWritingTagTemplate } from "@/services/screenplay/tag-templates";

export function DELETE(
  request: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  return writingApi(request, async (userId) =>
    deleteWritingTagTemplate(userId, z.cuid().parse((await context.params).id))
  );
}
