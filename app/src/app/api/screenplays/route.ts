import { NextRequest } from "next/server";
import { z } from "zod";
import {
  WRITING_SETTINGS_BODY_LIMIT,
  writingApi,
  writingBody,
  WritingHttpError,
} from "@/services/screenplay/http";
import {
  createWritingWorkspace,
  listWritingWorkspaces,
} from "@/services/screenplay/store";
import { WritingSettingsZ } from "@/lib/screenplay/contracts";
import {
  projectWritingOperationId,
  readProjectWritingEntry,
  WritingProjectIdZ,
} from "@/services/screenplay/project-entry";
const CreateZ = z.object({
  title: z.string().trim().min(1).max(200),
  settings: WritingSettingsZ,
  operationId: z.string().regex(/^[a-zA-Z0-9_-]{1,128}$/),
  projectId: WritingProjectIdZ.optional(),
});
export async function GET(request: NextRequest) {
  return writingApi(request, (user) => listWritingWorkspaces(user));
}
export async function POST(request: NextRequest) {
  return writingApi(request, async (user) => {
    const { projectId, ...input } = CreateZ.parse(
      await writingBody(request, WRITING_SETTINGS_BODY_LIMIT)
    );
    if (!projectId) {
      if (input.operationId.startsWith(projectWritingOperationId("")))
        throw new WritingHttpError("该创建凭证用于视频项目");
      return createWritingWorkspace(user, input);
    }
    const entry = await readProjectWritingEntry(user, projectId);
    if (!entry) throw new WritingHttpError("找不到视频项目", 404);
    const operationId = projectWritingOperationId(projectId);
    if (entry.workspaceId) return { id: entry.workspaceId };
    return createWritingWorkspace(user, { ...input, operationId });
  });
}
