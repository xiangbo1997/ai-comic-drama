import { NextRequest } from "next/server";
import { z } from "zod";
import {
  SCREENPLAY_IMPORT_BYTES,
  WritingScriptImportZ,
} from "@/lib/screenplay/script-file";
import { writingApi, writingBody } from "@/services/screenplay/http";
import { importWritingScript } from "@/services/screenplay/store";

const RequestZ = z.object({
  operationId: z.string().regex(/^[a-zA-Z0-9_-]{1,128}$/),
  script: WritingScriptImportZ,
});

export async function POST(request: NextRequest) {
  return writingApi(request, async (userId) => {
    const input = RequestZ.parse(
      await writingBody(request, SCREENPLAY_IMPORT_BYTES)
    );
    return importWritingScript(userId, input.operationId, input.script);
  });
}
