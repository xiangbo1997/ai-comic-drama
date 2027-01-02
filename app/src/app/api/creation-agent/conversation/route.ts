import { TaskMessageZ } from "@/services/director/task-messages";
import { StoryAngleZ } from "@/lib/story-proposal";
import { EditChoiceZ, ScriptEditorZ } from "@/lib/screenplay/scene-edit";
import { scriptThread } from "@/services/director/script-thread";
import { decideScene } from "@/services/screenplay/scene-edit";
import { retryWritingReport } from "@/services/director/writing-report";
import { TopicActionZ } from "@/lib/creation-research";
import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { createLogger } from "@/lib/logger";
import { auth } from "@/lib/auth";
import { checkTextSafety } from "@/lib/content-safety";
import { clipLimit, clipSelection } from "@/lib/segment-planning";
import { ChoiceReplyZ } from "@/lib/creation-choices";
import { rateLimitHeaders, rateLimiters } from "@/lib/rate-limit";
import {
  saveCreationClipLimit,
  recordBriefDisplay,
  readCreationConversation,
  submitCreationTurn,
  submitTaskMessage,
} from "@/services/creation-conversation";
import {
  CREATION_AGENT_DISABLED_MESSAGE,
  creationAgentEnabled,
} from "@/lib/creation-agent-toggle";

const log = createLogger("api:creation-conversation");
const ThreadZ = z.string().regex(/^[A-Za-z0-9_-]{1,100}$/u);
const SessionZ = z.string().uuid().optional();
const MessageZ = z
  .object({
    editor: ScriptEditorZ.optional(),
    proposalTurnId: z.string().uuid().optional(),
    proposalAngle: StoryAngleZ.optional(),
    proposalNumber: z.number().int().min(1).max(3).optional(),
    thread: ThreadZ,
    sessionId: SessionZ,
    requestId: z.string().uuid(),
    retryToken: z.string().uuid().optional(),
    seriesId: ThreadZ.optional(),
    message: z.string().trim().min(1).max(6000),
    choiceReply: ChoiceReplyZ.optional(),
    topicAction: TopicActionZ.optional(),
    writingRequest: z
      .object({
        action: z.enum([
          "adopt_script",
          "optimize_script",
          "confirm_brief",
          "ask",
          "repair",
          "recheck",
          "adopt",
          "resume",
          "write_episode",
          "recheck_pictures",
          "retry_script",
          "reuse_script",
          "recover_review",
          "final_review",
          "allow_retry",
          "stop_unknown",
          "fix",
          "review_again",
          "use_script",
        ]),
        episode: z.number().int().min(1).max(300).optional(),
        finalReviewId: ThreadZ.optional(),
        reportId: z
          .string()
          .regex(/^[0-9a-f]{64}$/u)
          .optional(),
        scriptRecovery: z.enum(["reuse", "rewrite"]).optional(),
        jobId: ThreadZ.optional(),
        runId: ThreadZ,
        workspaceId: ThreadZ,
        version: z.number().int().nonnegative(),
        revisionId: ThreadZ.optional(),
        reviewId: ThreadZ.optional(),
        candidateId: ThreadZ.optional(),
        candidateReviewId: ThreadZ.optional(),
        choiceId: z.string().uuid().optional(),
      })
      .strict()
      .optional(),
    clipSelection: clipSelection.optional(),
    control: z
      .enum([
        "save_canvas",
        "confirm_requirements",
        "skeleton",
        "asset_analysis",
        "asset_images",
        "prepare_video",
        "quote_full_episode",
        "preview_muse_performance",
        "confirm_muse_props",
        "confirm_episode_assets",
        "confirm_quote",
        "production",
      ])
      .optional(),
    draftKey: z
      .string()
      .regex(/^[a-f0-9]{64}$/u)
      .optional(),
    quoteTurnId: z.string().uuid().optional(),
    musePropKey: z
      .string()
      .regex(/^[a-f0-9]{64}$/u)
      .optional(),
    configId: z.string().trim().min(1).max(160).optional(),
    modelId: z.string().trim().min(1).max(160).optional(),
  })
  .strict();

export async function GET(request: NextRequest) {
  const session = await auth();
  if (!session?.user?.id || session.user.status === "BANNED")
    return NextResponse.json({ error: "请先登录" }, { status: 401 });
  const thread = ThreadZ.safeParse(
    request.nextUrl.searchParams.get("thread") ?? "new"
  );
  if (!thread.success)
    return NextResponse.json({ error: "会话编号无效" }, { status: 400 });
  const chat = SessionZ.safeParse(
    request.nextUrl.searchParams.get("session") ?? undefined
  );
  if (!chat.success)
    return NextResponse.json({ error: "会话编号无效" }, { status: 400 });
  try {
    const workspace = request.nextUrl.searchParams.get("workspace");
    if (workspace) {
      if (!creationAgentEnabled()) return NextResponse.json({ disabled: true });
      const bound = await scriptThread(
        session.user.id,
        ThreadZ.parse(workspace)
      );
      return NextResponse.json(
        bound
          ? {
              ...bound,
              conversation: await readCreationConversation(
                session.user.id,
                bound.thread,
                bound.sessionId
              ),
            }
          : { thread: "new" },
        { headers: { "Cache-Control": "private, no-store" } }
      );
    }
    return NextResponse.json(
      await readCreationConversation(session.user.id, thread.data, chat.data),
      { headers: { "Cache-Control": "private, no-store" } }
    );
  } catch (error) {
    log.error("制作状态读取失败", error);
    return NextResponse.json(
      { error: "暂时无法读取制作状态，请稍后重试。" },
      { status: 503, headers: { "Cache-Control": "private, no-store" } }
    );
  }
}

export async function POST(request: NextRequest) {
  const session = await auth();
  if (!session?.user?.id || session.user.status === "BANNED")
    return NextResponse.json({ error: "请先登录" }, { status: 401 });
  if (!creationAgentEnabled())
    return NextResponse.json(
      { error: CREATION_AGENT_DISABLED_MESSAGE },
      { status: 503 }
    );
  const body = z
    .union([MessageZ, TaskMessageZ])
    .safeParse(await request.json().catch(() => null));
  // 原制作、问答、分镜补充分开计数，避免选完段长就发不出补充。严格校验后才允许分流。
  const bucket =
    body.success && "during" in body.data
      ? session.user.id + ":during:" + body.data.during.mode
      : session.user.id;
  const limited = await rateLimiters.strictPerUser(request, bucket);
  if (!limited.success)
    return NextResponse.json(
      {
        error: limited.retryAfter
          ? `发送过于频繁，请在 ${limited.retryAfter} 秒后重试。`
          : "请求过于频繁，请稍后重试",
      },
      { status: 429, headers: rateLimitHeaders(limited) }
    );
  if (!body.success)
    return NextResponse.json({ error: "消息参数无效" }, { status: 400 });
  if (!checkTextSafety(body.data.message).safe)
    return NextResponse.json(
      { error: "消息内容不符合内容规范" },
      { status: 400 }
    );
  try {
    return NextResponse.json(
      "during" in body.data
        ? await submitTaskMessage(session.user.id, body.data)
        : await submitCreationTurn(session.user.id, body.data),
      { status: 202 }
    );
  } catch (error) {
    return NextResponse.json(
      {
        error:
          error instanceof Error &&
          error.name === "Error" &&
          /^[\p{Script=Han}]/u.test(error.message) &&
          !/[\r\n]/.test(error.message)
            ? error.message
            : "消息未提交，请刷新会话后重试。",
      },
      { status: 409 }
    );
  }
}

export async function PATCH(request: NextRequest) {
  const session = await auth();
  if (!session?.user?.id || session.user.status === "BANNED")
    return NextResponse.json({ error: "请先登录" }, { status: 401 });
  const body = await request.json().catch(() => null);
  const edit = EditChoiceZ.safeParse(body);
  if (edit.success) {
    try {
      if (edit.data.jobId.startsWith("shot-edit-")) {
        const { resolveShots } =
          await import("@/services/storyboard/shot-edit");
        return NextResponse.json(
          await resolveShots(session.user.id, edit.data)
        );
      }
      return NextResponse.json(await decideScene(session.user.id, edit.data));
    } catch (e) {
      return NextResponse.json(
        {
          error:
            e instanceof Error &&
            /^(分镜|这次分镜|正文|这次修改|请等待|创作 Agent)/u.test(e.message)
              ? e.message
              : "正文已变化，请刷新后重新比较。",
        },
        { status: 409 }
      );
    }
  }
  const retry = z
    .object({ retryReport: z.string().uuid() })
    .strict()
    .safeParse(body);
  if (retry.success) {
    const accepted = await retryWritingReport(
      session.user.id,
      retry.data.retryReport
    ).catch(() => false);
    return NextResponse.json(
      accepted ? { accepted } : { error: "读稿委托已更新，请刷新后核对。" },
      { status: accepted ? 202 : 409 }
    );
  }
  const display = z
    .object({ thread: ThreadZ, sessionId: SessionZ, revisionId: ThreadZ })
    .strict()
    .safeParse(body);
  if (display.success) {
    if (!creationAgentEnabled())
      return NextResponse.json(
        { error: CREATION_AGENT_DISABLED_MESSAGE },
        { status: 503 }
      );
    const saved = await recordBriefDisplay(session.user.id, display.data).catch(
      () => false
    );
    return NextResponse.json({ saved }, { status: saved ? 200 : 409 });
  }
  const data = z
    .object({ runId: ThreadZ, clipSec: clipLimit, previous: clipLimit })
    .strict()
    .safeParse(body);
  if (!data.success)
    return NextResponse.json(
      { error: "请选择 4–30 秒整数上限。" },
      { status: 400 }
    );
  const { runId, clipSec, previous } = data.data;
  try {
    const saved = await saveCreationClipLimit(
      session.user.id,
      runId,
      clipSec,
      previous
    );
    return saved
      ? NextResponse.json({ clipSec })
      : NextResponse.json(
          { error: "项目或设置已变化，请刷新后重试。" },
          { status: 409 }
        );
  } catch (error) {
    log.error("段长设置保存失败", error);
    return NextResponse.json(
      { error: "暂时无法保存段长设置，请刷新后重试。" },
      { status: 503 }
    );
  }
}
