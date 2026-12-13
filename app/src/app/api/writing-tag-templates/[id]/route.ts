import type { NextRequest } from "next/server";
import { z } from "zod";
import { writingApi, writingBody } from "@/services/screenplay/http";
import { WritingTagTemplateUpdateZ } from "@/lib/screenplay/contracts";
import {
  deleteWritingTagTemplate,
  updateWritingTagTemplate,
} from "@/services/screenplay/tag-templates";

export function PATCH(
  request: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  return writingApi(request, async (userId) => {
    const id = z.cuid().parse((await context.params).id);
    const input = WritingTagTemplateUpdateZ.parse(
      await writingBody(request, 48 * 1024)
    );
    return updateWritingTagTemplate(
      userId,
      id,
      input.expectedUpdatedAt,
      input.template
    );
  });
}

export function DELETE(
  request: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  return writingApi(request, async (userId) =>
    deleteWritingTagTemplate(userId, z.cuid().parse((await context.params).id))
  );
}
