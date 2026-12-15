import { NextRequest } from "next/server";
import { z } from "zod";
import {
  WRITING_SETTINGS_BODY_LIMIT,
  writingApi,
  writingBody,
} from "@/services/screenplay/http";
import {
  createWritingWorkspace,
  listWritingWorkspaces,
} from "@/services/screenplay/store";
import { WritingSettingsZ } from "@/lib/screenplay/contracts";
const CreateZ = z.object({
  title: z.string().trim().min(1).max(200),
  settings: WritingSettingsZ,
  operationId: z
    .string()
    .regex(/^[a-zA-Z0-9_-]{1,128}$/)
    .refine((value) => !value.startsWith("project-writing-")),
});
export async function GET(request: NextRequest) {
  return writingApi(request, (user) => listWritingWorkspaces(user));
}
export async function POST(request: NextRequest) {
  return writingApi(request, async (user) => {
    const input = CreateZ.parse(
      await writingBody(request, WRITING_SETTINGS_BODY_LIMIT)
    );
    return createWritingWorkspace(user, input);
  });
}
