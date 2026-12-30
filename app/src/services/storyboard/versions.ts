import { stableHash } from "@/lib/stable-hash";
import { prisma } from "@/lib/prisma";
import { WritingHttpError } from "../screenplay/errors";
import { portableTimedDocument } from "@/lib/timed-storyboard-file";
import { lockWritingWorkspace } from "../screenplay/store";
import type { Prisma } from "@prisma/client";
import {
  timedDocumentSchema,
  validateStoryboardDocument,
  type TimedDocument,
} from "@/lib/timed-storyboard";
import { boardSaved } from "../assets/episode-events";
import { json } from "../assets/episode-source";

// 调用方已先锁剧本（如有关联），再锁分镜。再次核对版本，并把复判事件与分镜一起提交。
export async function saveBoardVersion(
  tx: Prisma.TransactionClient,
  userId: string,
  scope: string,
  version: number,
  document: TimedDocument
) {
  const current = await tx.timedStoryboardRevision.findFirst({
    where: { userId, scope },
    orderBy: { version: "desc" },
  });
  if ((current?.version ?? 0) !== version)
    throw Error("分镜已更新，请刷新后重新选择。");
  const doc = timedDocumentSchema.parse(document);
  validateStoryboardDocument(doc);
  const stored = await tx.timedStoryboardRevision.create({
    data: { userId, scope, version: version + 1, document: json(doc) },
  });
  await boardSaved(tx, userId, stored);
  return stored;
}
export async function latest(
  userId: string,
  scope: string,
  db: Prisma.TransactionClient = prisma
) {
  return db.timedStoryboardRevision.findFirst({
    where: { userId, scope },
    orderBy: { version: "desc" },
  });
}

export async function lockWorkspace(
  tx: Prisma.TransactionClient,
  userId: string,
  scope: string
) {
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${`timed-storyboard:${userId}:${scope}`}, 0))`;
}

export function checkDocument(document: TimedDocument) {
  try {
    validateStoryboardDocument(document);
  } catch (error) {
    throw new WritingHttpError(
      error instanceof Error ? error.message : "分镜校验失败"
    );
  }
}

export async function save(
  userId: string,
  scope: string,
  expectedVersion: number,
  document: TimedDocument
) {
  checkDocument(document);
  return prisma.$transaction(async (tx) => {
    if (document.screenplay)
      await lockWritingWorkspace(tx, userId, document.screenplay.workspaceId);
    await lockWorkspace(tx, userId, scope);
    const current = await latest(userId, scope, tx);
    if (!current && !scope.startsWith("standalone:"))
      throw new WritingHttpError("找不到该分镜工作区", 404);
    if ((current?.version ?? 0) !== expectedVersion)
      throw new WritingHttpError(
        "此工作区已有更新，请重新打开已保存版本。当前编辑内容可下载备份。",
        409
      );
    const prior = current && timedDocumentSchema.parse(current.document);
    if (
      stableHash(prior?.screenplay ?? null) !==
        stableHash(document.screenplay ?? null) ||
      (prior?.screenplay &&
        (prior.source !== document.source || prior.mode !== document.mode))
    )
      throw new WritingHttpError(
        "此分镜绑定已保存的剧本正文。请回剧本打开新版分镜。",
        409
      );
    if (prior?.screenplay && prior.mode === "table") {
      const spoken = (doc: TimedDocument) =>
        doc.boards.flatMap((b) =>
          b.scenes.flatMap((s) =>
            s.segments.flatMap((g) =>
              g.shots.flatMap((x) =>
                x.dialogue || x.dialogueLines
                  ? [[x.speaker, x.dialogue, x.dialogueLines]]
                  : []
              )
            )
          )
        );
      if (stableHash(spoken(prior)) !== stableHash(spoken(document)))
        throw new WritingHttpError("请去剧本修改台词。", 409);
    }
    const stored = JSON.parse(
      JSON.stringify(portableTimedDocument(document))
    ) as Prisma.InputJsonValue;
    if (current && stableHash(current.document) === stableHash(stored))
      return { version: current.version };
    const storedBoard = await saveBoardVersion(
      tx,
      userId,
      scope,
      expectedVersion,
      portableTimedDocument(document)
    );
    return { version: storedBoard.version };
  });
}
