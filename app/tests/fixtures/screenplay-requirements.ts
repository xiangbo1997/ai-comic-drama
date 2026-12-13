import { prisma } from "@/lib/prisma";
import type { WritingSnapshot } from "@/lib/screenplay/types";
import {
  confirmWritingRequirements,
  createWritingWorkspace,
} from "@/services/screenplay/store";

export async function approveWritingDraft(
  userId: string,
  snapshot: WritingSnapshot
) {
  const idea = snapshot.artifacts.find((artifact) => artifact.kind === "idea");
  if (!idea) throw new Error("测试工作区缺少需求草稿");
  await prisma.writingReview.create({
    data: {
      revisionId: idea.revisionId,
      contentHash: idea.contentHash,
      dependenciesHash: idea.dependenciesHash,
      status: "pass",
      report: {
        status: "pass",
        summary: "本地已核对需求样例",
        dimensions: [],
        issues: [],
        readManifest: [
          { id: idea.revisionId, hash: idea.contentHash, scope: "full" },
        ],
        model: "local-test",
      },
    },
  });
  return confirmWritingRequirements(userId, snapshot.id, {
    expectedVersion: snapshot.version,
    revisionId: idea.revisionId,
  });
}

export async function createApprovedWritingWorkspace(
  userId: string,
  input: Parameters<typeof createWritingWorkspace>[1]
) {
  return approveWritingDraft(
    userId,
    await createWritingWorkspace(userId, input)
  );
}
