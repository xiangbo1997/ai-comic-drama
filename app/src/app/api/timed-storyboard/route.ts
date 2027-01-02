import { clipWithin } from "@/lib/segment-planning";
import { readVideoClipLimit } from "@/services/storyboard/clip-limit";
import { workSettings } from "@/services/storyboard/work-settings";
import { latest, checkDocument, save } from "@/services/storyboard/versions";
import { directorReceipt } from "@/services/storyboard/director-receipt";
import { direct } from "@/services/storyboard/page-direction";
import {
  controlDirectorBatch,
  createDirectorBatch,
  directorBatchRequest,
  readDirectorBatch,
} from "@/services/storyboard/director-batch";
import { deleteStoryboard, storyboardWorks } from "@/services/storyboard/works";
import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { ZipArchive } from "archiver";
import { PassThrough, Readable } from "node:stream";
import { prisma } from "@/lib/prisma";
import { openEpisodeWorkbench } from "@/services/episode-workbench";
import { prepareScreenplayStoryboard } from "@/services/screenplay/storyboard";
import { screenplayStoryboardReferences } from "@/services/screenplay/storyboard-references";
import {
  WritingHttpError,
  writingApi,
  writingBody,
} from "@/services/screenplay/http";
import {
  downloadableTimedDocument,
  portableTimedDocument,
} from "@/lib/timed-storyboard-file";
import {
  emptyTimedDocument,
  boardTableCsv,
  timedAssetsCsv,
  timedDocumentSchema,
  type TimedDocument,
  timedDirectorOptionsSchema,
  timedEpisodeText,
  timedEvidenceManifest,
} from "@/lib/timed-storyboard";

export const maxDuration = 300;
const idSchema = z.string().regex(/^[a-z0-9_-]{1,100}$/i);
const episodeIdSchema = z.string().min(1).max(200);
const inputSchema = z.discriminatedUnion("action", [
  z
    .object({
      action: z.literal("prepare-video-board"),
      expectedVersion: z.number().int().positive(),
      episodeId: episodeIdSchema,
    })
    .strict(),
  z.object({
    action: z.literal("prepare-screenplay"),
    expectedVersion: z.number().int().positive().optional(),
    workspaceId: idSchema,
    unitKey: episodeIdSchema,
    revisionId: idSchema,
  }),
  z.object({
    action: z.literal("save"),
    expectedVersion: z.number().int().nonnegative(),
    document: timedDocumentSchema,
  }),
  z.object({ action: z.literal("zip"), document: timedDocumentSchema }),
  z.object({
    action: z.literal("direct"),
    background: z.literal(true).optional(),
    expectedVersion: z.number().int().positive(),
    episodeId: episodeIdSchema,
    settings: timedDirectorOptionsSchema,
    configId: idSchema,
    modelId: z.string().max(200),
  }),
  directorBatchRequest,
  z.object({
    action: z.literal("control-batch"),
    batchId: idSchema,
    command: z.enum(["stop", "resume"]),
  }),
]);

/** 供版本列表使用，只取标题、集数和时长，不传整份分镜。 */
async function listVersions(userId: string, scope: string) {
  const rows = await prisma.$queryRaw<
    Array<{
      version: number;
      createdAt: Date;
      episodes: number;
      shots: number;
      durationMs: number;
    }>
  >`
    SELECT "version", "createdAt",
      jsonb_array_length("document"->'boards')::int AS "episodes",
      jsonb_array_length(jsonb_path_query_array("document", '$.boards[*].scenes[*].segments[*].shots[*]'))::int AS "shots",
      COALESCE((
        SELECT SUM((board->>'durationMs')::int)
        FROM jsonb_array_elements("document"->'boards') AS board
      ), 0)::int AS "durationMs"
    FROM "TimedStoryboardRevision"
    WHERE "userId" = ${userId} AND "scope" = ${scope}
    ORDER BY "version" DESC
    LIMIT 100
  `;
  return rows.map((row) => ({
    ...row,
    createdAt: row.createdAt.toISOString(),
  }));
}

function resolveScope(request: NextRequest) {
  const params = request.nextUrl.searchParams;
  const project = params.get("project");
  const writing = params.get("writing");
  const unitKey = params.get("unitKey");
  const board = params.get("board");
  for (const value of [project, writing, unitKey, board]) {
    if (value !== null) idSchema.parse(value);
  }
  if (
    [project, writing, board].filter(Boolean).length > 1 ||
    (unitKey && !writing)
  )
    throw new WritingHttpError("请选择一个分镜工作区");
  // 旧链接只定位已保存的分镜版本。
  return project
    ? `project:${project}`
    : writing
      ? unitKey
        ? `writing:${writing}:${unitKey}`
        : `writing:${writing}`
      : `standalone:${board ?? "default"}`;
}

async function listWorkspaces(userId: string) {
  const rows = await prisma.$queryRaw<
    Array<{ scope: string; version: number; title: string | null }>
  >`
    SELECT "scope", "version",
      COALESCE(NULLIF("document"->>'filename', ''), "document" #>> '{boards,0,title}') AS "title"
    FROM (
      SELECT DISTINCT ON ("scope") "scope", "version", "document", "createdAt"
      FROM "TimedStoryboardRevision"
      WHERE "userId" = ${userId}
      ORDER BY "scope", "version" DESC
    ) AS latest
    ORDER BY "createdAt" DESC, "scope"
  `;
  return rows.flatMap(({ scope, version, title }) => {
    const [kind, id, unitKey] = scope.split(":");
    const key = kind === "standalone" ? "board" : kind;
    if (!["board", "project", "writing"].includes(key) || !id) return [];
    const query = new URLSearchParams({ [key]: id });
    if (unitKey) query.set("unitKey", unitKey);
    return [
      {
        href: `/storyboards?${query}`,
        title: title || "未命名分镜",
        version,
      },
    ];
  });
}

export async function GET(request: NextRequest) {
  return writingApi(
    request,
    async (userId) => {
      if (request.nextUrl.searchParams.has("list"))
        return { items: await listWorkspaces(userId) };
      if (request.nextUrl.searchParams.has("works"))
        return storyboardWorks(userId);
      const scope = resolveScope(request);
      const format = request.nextUrl.searchParams.get("download");
      if (format) return downloadSaved(userId, scope, format);
      if (request.nextUrl.searchParams.has("versions"))
        return { versions: await listVersions(userId, scope) };
      if (request.nextUrl.searchParams.has("directorBatch"))
        return readDirectorBatch(
          userId,
          scope,
          request.nextUrl.searchParams.has("boards")
        );
      const directorEpisode =
        request.nextUrl.searchParams.get("directorEpisode");
      if (directorEpisode !== null) {
        return {
          receipt: await directorReceipt(
            userId,
            scope,
            episodeIdSchema.parse(directorEpisode)
          ),
        };
      }
      const saved = await latest(userId, scope);
      const requestedVersion = request.nextUrl.searchParams.get("version");
      const requested =
        requestedVersion === null
          ? saved
          : await prisma.timedStoryboardRevision.findUnique({
              where: {
                userId_scope_version: {
                  userId,
                  scope,
                  version: z.coerce
                    .number()
                    .int()
                    .positive()
                    .parse(requestedVersion),
                },
              },
            });
      if (requestedVersion !== null && !requested)
        throw new WritingHttpError("找不到该分镜版本", 404);
      if (!requested && !scope.startsWith("standalone:"))
        throw new WritingHttpError("找不到该分镜工作区", 404);
      const videoLimit = await readVideoClipLimit(userId);
      const document = requested
        ? portableTimedDocument(timedDocumentSchema.parse(requested.document))
        : {
            ...emptyTimedDocument,
            options: {
              ...emptyTimedDocument.options,
              clipSec: clipWithin(videoLimit),
            },
          };
      return {
        title: document.filename || document.boards[0]?.title || "时间分镜",
        version: requested?.version ?? 0,
        document,
        ...(videoLimit && { videoLimit }),
        ...(document.screenplay && {
          work: await workSettings(prisma, userId, document),
          references: await screenplayStoryboardReferences(
            userId,
            document.source
          ),
        }),
      };
    },
    "storyboard"
  );
}

function zipDocument(document: TimedDocument) {
  checkDocument(document);
  document = downloadableTimedDocument(document);
  const zip = new ZipArchive();
  const out = new PassThrough();
  zip.on("error", (error) => out.destroy(error));
  zip.pipe(out);
  zip.append(JSON.stringify(document, null, 2), { name: "storyboard.json" });
  zip.append(timedAssetsCsv(document.boards), { name: "要准备的素材.csv" });
  zip.append(boardTableCsv(document.boards), { name: "分镜表.csv" });
  zip.append(document.boards.map(timedEpisodeText).join("\n\n"), {
    name: "分镜文字稿.txt",
  });
  const evidence = timedEvidenceManifest(document.boards);
  if (evidence.length)
    zip.append(JSON.stringify(evidence, null, 2), {
      name: "evidence-layers.json",
    });
  if (document.source) zip.append(document.source, { name: "剧本原文.txt" });
  document.boards.forEach((board, index) =>
    zip.append(timedEpisodeText(board), {
      name: `分集/${String(index + 1).padStart(3, "0")}-${board.title.replace(/[\\/:*?"<>|]/g, " ").slice(0, 60)}.txt`,
    })
  );
  void zip.finalize().catch((error: Error) => out.destroy(error));
  return new Response(Readable.toWeb(out) as ReadableStream<Uint8Array>, {
    headers: {
      "Content-Type": "application/zip",
      "Content-Disposition": 'attachment; filename="storyboards.zip"',
      "Cache-Control": "private, no-store",
    },
  });
}

/** 已保存分镜的下载地址，创作 Agent 把它发给作者。 */
async function downloadSaved(userId: string, scope: string, format: string) {
  const saved = await latest(userId, scope);
  const document = saved && timedDocumentSchema.parse(saved.document);
  if (!document?.boards.length) throw new WritingHttpError("还没有分镜", 404);
  if (format === "zip") return zipDocument(document);
  return new Response(document.boards.map(timedEpisodeText).join("\n\n"), {
    headers: {
      "Content-Type": "text/plain; charset=utf-8",
      "Content-Disposition": `attachment; filename="storyboard.txt"; filename*=UTF-8''${encodeURIComponent(`${document.filename.replace(/\.[^.]+$/, "") || "分镜"}.txt`)}`,
      "Cache-Control": "private, no-store",
    },
  });
}

export async function POST(request: NextRequest) {
  return writingApi(
    request,
    async (userId) => {
      const input = inputSchema.parse(
        await writingBody(request, 4 * 1024 * 1024)
      );
      if (input.action === "zip") return zipDocument(input.document);
      if (input.action === "prepare-screenplay")
        return prepareScreenplayStoryboard(
          userId,
          input.workspaceId,
          input.unitKey,
          input.revisionId,
          input.expectedVersion
        );
      const scope = resolveScope(request);
      if (input.action === "prepare-video-board") {
        if (request.nextUrl.searchParams.has("version"))
          throw new WritingHttpError(
            "历史分镜仅供查看，请先打开当前版本。",
            409
          );
        return openEpisodeWorkbench(userId, scope, input);
      }
      if (input.action === "save")
        return save(userId, scope, input.expectedVersion, input.document);
      if (input.action === "direct-batch")
        return NextResponse.json(
          await createDirectorBatch(userId, request, scope, input),
          { status: 202 }
        );
      if (input.action === "control-batch")
        return controlDirectorBatch(
          userId,
          scope,
          input.batchId,
          input.command
        );
      return direct(userId, request, scope, input);
    },
    "storyboard"
  );
}

export async function DELETE(request: NextRequest) {
  return writingApi(
    request,
    async (userId) => deleteStoryboard(userId, resolveScope(request)),
    "storyboard"
  );
}
