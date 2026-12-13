import type { NextRequest } from "next/server";
import { WritingTagTemplateInputZ } from "@/lib/screenplay/contracts";
import { writingApi, writingBody } from "@/services/screenplay/http";
import {
  listWritingTagTemplates,
  saveWritingTagTemplate,
} from "@/services/screenplay/tag-templates";

export function GET(request: NextRequest) {
  return writingApi(request, listWritingTagTemplates);
}

export function POST(request: NextRequest) {
  return writingApi(request, async (userId) => {
    const input = WritingTagTemplateInputZ.parse(
      await writingBody(request, 48 * 1024)
    );
    return saveWritingTagTemplate(userId, input);
  });
}
