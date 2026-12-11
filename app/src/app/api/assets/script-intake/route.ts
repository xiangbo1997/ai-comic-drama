import { after, type NextRequest } from "next/server";
import { z } from "zod";
import { rateLimiters, rateLimitHeaders } from "@/lib/rate-limit";
import {
  ScriptIntakeAssetSearchZ,
  ScriptIntakeInputZ,
  ScriptIntakeSaveZ,
} from "@/lib/assets/script-intake";
import { createLogger } from "@/lib/logger";
import { assetApi, assetBody, assetJsonResponse } from "@/services/assets/http";
import {
  enqueueScriptIntake,
  listScriptIntakeTasks,
  readScriptIntakeTask,
  runScriptIntake,
  saveScriptIntakeAssets,
  searchScriptIntakeAssets,
} from "@/services/assets/script-intake";
import {
  listScriptIntakeSources,
  listScriptIntakeUnits,
} from "@/services/assets/script-intake-source";

const log = createLogger("api:script-asset-intake");
const taskId = z.string().regex(/^asset-intake-[a-f0-9]{64}$/);

export async function GET(request: NextRequest) {
  return assetApi(request, async (userId) => {
    const params = request.nextUrl.searchParams;
    switch (params.get("view")) {
      case "sources":
        return listScriptIntakeSources(userId);
      case "units":
        return listScriptIntakeUnits(
          userId,
          z.string().min(1).max(160).parse(params.get("workspaceId"))
        );
      case "assets":
        return searchScriptIntakeAssets(
          userId,
          ScriptIntakeAssetSearchZ.parse({
            projectId: params.get("projectId") ?? undefined,
            kind: params.get("kind"),
            query: params.get("query"),
          })
        );
      case "task":
        return readScriptIntakeTask(userId, taskId.parse(params.get("taskId")));
      default:
        return listScriptIntakeTasks(
          userId,
          params.get("projectId") ?? undefined
        );
    }
  });
}
export async function POST(request: NextRequest) {
  return assetApi(request, async (userId) => {
    const params = request.nextUrl.searchParams;
    if (params.get("action") === "save")
      return saveScriptIntakeAssets(
        userId,
        ScriptIntakeSaveZ.parse(await assetBody(request, 2 * 1024 * 1024))
      );
    const limit = await rateLimiters.strictPerUser(request, userId);
    if (!limit.success)
      return Response.json(
        { error: "分析操作过于频繁，请稍后重试" },
        { status: 429, headers: rateLimitHeaders(limit) }
      );
    const task =
      params.get("action") === "resume"
        ? await readScriptIntakeTask(userId, taskId.parse(params.get("taskId")))
        : await enqueueScriptIntake(
            userId,
            ScriptIntakeInputZ.parse(await assetBody(request, 512 * 1024))
          );
    if (task.status === "PENDING") {
      after(async () => {
        await runScriptIntake(userId, task.id).catch(() =>
          log.error("剧本资产分析进程中断", { taskId: task.id })
        );
      });
    }
    return assetJsonResponse(task, 202);
  });
}
