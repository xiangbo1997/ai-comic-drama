import { NextRequest, NextResponse } from "next/server";
import { auth } from "@/lib/auth";
import { rateLimiters, rateLimitHeaders } from "@/lib/rate-limit";
import { directorRequest } from "@/lib/director-production";
import {
  callDirectorTool,
  DirectorConflict,
} from "@/services/director/gateway";
import { readCreationRun } from "@/services/creation-agent";
import { productionSnapshot } from "@/services/director/state";
import { readDirectorRuns } from "@/services/director-run-store";

/**
 * 导演工作台的只读恢复入口。
 * 页面刷新、换手或后台唤醒时只读取当前作品快照，不能因为读取状态而创建任务。
 */
export async function GET(request: NextRequest) {
  const session = await auth();
  if (!session?.user?.id || session.user.status === "BANNED")
    return NextResponse.json({ error: "请先登录" }, { status: 401 });
  const limit = await rateLimiters.strictPerUser(request, session.user.id);
  if (!limit.success)
    return NextResponse.json(
      { error: "读取过于频繁，请稍后再试" },
      { status: 429, headers: rateLimitHeaders(limit) }
    );
  const runId = new URL(request.url).searchParams.get("runId") ?? "";
  const view = new URL(request.url).searchParams.get("view");
  if (!/^[\w-]{1,128}$/u.test(runId))
    return NextResponse.json({ error: "缺少作品编号" }, { status: 400 });
  const run = await readCreationRun(session.user.id, runId);
  if (!run)
    return NextResponse.json(
      { error: "作品不存在或无权访问" },
      { status: 404 }
    );
  try {
    const snapshot = await productionSnapshot(session.user.id, run);
    if (view === "memories") {
      return NextResponse.json({
        runId,
        stateVersion: snapshot.state.stateVersion,
        sequence: snapshot.state.sequence,
        memories: snapshot.state.memories,
        experience: snapshot.state.experience,
        bible: snapshot.state.bible,
        episodes: snapshot.state.episodes,
        intents: snapshot.state.intents,
        notice: snapshot.state.notice,
      });
    }
    const projectIds = (run.result?.episodes ?? [])
      .map((episode) => episode.projectId)
      .filter((id): id is string => !!id);
    const deliveries = await readDirectorRuns(session.user.id, projectIds);
    return NextResponse.json({
      runId,
      stateVersion: snapshot.state.stateVersion,
      sequence: snapshot.state.sequence,
      current: snapshot.state.current,
      activity: snapshot.state.activity,
      decision: snapshot.state.decision,
      mode: snapshot.state.mode,
      stages: snapshot.state.stages,
      allowedActions: snapshot.state.allowedActions,
      blockedActions: snapshot.state.blockedActions,
      inFlight: snapshot.state.inFlight,
      memories: snapshot.state.memories,
      affected: snapshot.state.affected,
      notice: snapshot.state.notice,
      deliveries,
    });
  } catch {
    return NextResponse.json(
      { error: "暂时无法读取导演状态，请刷新后重试" },
      { status: 503 }
    );
  }
}

/**
 * 记忆删除的专用入口。删除仍通过导演网关执行版本校验，避免旧页面误删新记忆。
 */
export async function DELETE(request: NextRequest) {
  const session = await auth();
  if (!session?.user?.id || session.user.status === "BANNED")
    return NextResponse.json({ error: "请先登录" }, { status: 401 });
  const limit = await rateLimiters.strictPerUser(request, session.user.id);
  if (!limit.success)
    return NextResponse.json(
      { error: "提交过于频繁，请稍后重试。" },
      { status: 429, headers: rateLimitHeaders(limit) }
    );
  const body = await request.json().catch(() => null);
  const parsed = directorRequest.safeParse({
    runId: body?.runId,
    baseVersion: body?.baseVersion,
    operation: { name: "forget", id: body?.memoryId },
  });
  if (!parsed.success)
    return NextResponse.json(
      { error: "请刷新记忆列表后再删除。" },
      { status: 400 }
    );
  try {
    const result = await callDirectorTool(session.user.id, parsed.data);
    return NextResponse.json(result, {
      status: result.status === "queued" ? 202 : 200,
    });
  } catch (error) {
    return NextResponse.json(
      {
        error:
          error instanceof DirectorConflict
            ? error.message
            : "暂未核实删除结果，请刷新查看最新记忆后再试。",
      },
      { status: error instanceof DirectorConflict ? 409 : 503 }
    );
  }
}

export async function POST(request: NextRequest) {
  const session = await auth();
  if (!session?.user?.id || session.user.status === "BANNED")
    return NextResponse.json({ error: "请先登录" }, { status: 401 });
  const limit = await rateLimiters.strictPerUser(request, session.user.id);
  if (!limit.success)
    return NextResponse.json(
      { error: "提交过于频繁，请稍后重试。" },
      { status: 429, headers: rateLimitHeaders(limit) }
    );
  const parsed = directorRequest.safeParse(
    await request.json().catch(() => null)
  );
  if (!parsed.success)
    return NextResponse.json(
      { error: "请核对填写内容和作品版本。" },
      { status: 400 }
    );
  try {
    const result = await callDirectorTool(session.user.id, parsed.data);
    return NextResponse.json(result, {
      status: result.status === "queued" ? 202 : 200,
    });
  } catch (error) {
    return NextResponse.json(
      {
        error:
          error instanceof DirectorConflict
            ? error.message
            : "暂未核实保存结果，请刷新查看最新记录后再试。",
      },
      { status: error instanceof DirectorConflict ? 409 : 503 }
    );
  }
}
