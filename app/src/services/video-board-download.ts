import { randomUUID } from "node:crypto";
import { createWriteStream } from "node:fs";
import { mkdtemp, rm } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { ZipArchive } from "archiver";
import { prisma } from "@/lib/prisma";
import { readVideoBoardResult } from "./video-board-generation";
import {
  privateDerivedFilePath,
  savePrivateDerivedFile,
} from "./assets/derived-media";
import { WritingHttpError } from "./screenplay/errors";
import { requireVideoBoardProject } from "./video-board-store";
export async function downloadVideoBoardResults(
  userId: string,
  projectId: string,
  resultIds: string[]
) {
  await requireVideoBoardProject(userId, projectId);
  const directory = await mkdtemp(join(tmpdir(), "video-board-download-"));
  try {
    const items: Array<{
      result: Awaited<ReturnType<typeof readVideoBoardResult>>;
      file: string;
    }> = [];
    for (const id of [...new Set(resultIds)]) {
      const result = await readVideoBoardResult(userId, id);
      if (result.projectId !== projectId)
        throw new WritingHttpError("下载项不属于当前作品", 403);
      const media = await privateDerivedFilePath(
        userId,
        result.outputKey!,
        result.contentHash!
      );
      items.push({ result, file: media.file });
    }
    const file = join(directory, "videos.zip");
    const archive = new ZipArchive({ zlib: { level: 0 } });
    await new Promise<void>((resolve, reject) => {
      const output = createWriteStream(file);
      output.on("close", resolve);
      output.on("error", reject);
      archive.on("error", reject);
      archive.on("warning", reject);
      archive.pipe(output);
      for (const [index, item] of items.entries())
        archive.file(item.file, {
          name: `${String(index + 1).padStart(3, "0")}-${item.result.cardId}-${item.result.id}.mp4`,
        });
      archive.append(
        JSON.stringify(
          items.map(({ result }) => ({
            cardId: result.cardId,
            resultId: result.id,
            inputHash: result.snapshot.inputHash,
            sourcePrompt: result.snapshot.sourcePrompt,
            duration: result.duration,
            contentHash: result.contentHash,
          })),
          null,
          2
        ),
        { name: "manifest.json" }
      );
      void archive.finalize().catch(reject);
    });
    const media = await savePrivateDerivedFile(userId, file, "application/zip");
    const id = randomUUID();
    const snapshot = {
      parents: items.map(({ result }) => ({
        id: result.id,
        bindingId: `board:${result.cardId}`,
      })),
    };
    await prisma.$executeRaw`INSERT INTO "VideoBoardArtifact" (id,"userId","projectId","objectKey","contentHash","mimeType","inputSnapshot") VALUES (${id},${userId},${projectId},${media.objectKey},${media.contentHash},${media.mimeType},${JSON.stringify(snapshot)}::jsonb)`;
    return { url: `/api/video-board-artifacts/${id}/content?download=1` };
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
}
