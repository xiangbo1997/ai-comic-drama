import { prisma } from "@/lib/prisma";
import type { CreationRun } from "@/lib/creation-agent";
import type { Observation } from "./director-loop";
import { timedDocumentSchema } from "@/lib/timed-storyboard";
import { findEpisodeWorkbench } from "./episode-workbench";
import { readQuality } from "./video-quality";
import { listVideoBoardGenerations } from "./video-board-generation";
import { readDirectorRuns } from "./director-run-store";

// 范围来自当前会话和作者拥有的工作区，模型只可指定集号。
export async function directorObservation(
  userId: string,
  run: CreationRun | null,
  call: Omit<Observation, "result">,
  assets: string | undefined,
  deliveryIds: string[]
) {
  const workspaceId = run?.writingWorkspaceId ?? run?.result?.screenplayId;
  if (!run || call.episode > run.brief.episodeCount)
    return { available: false };
  if (call.tool === "read_assets") return { summary: assets };
  if (call.tool === "read_delivery")
    return (await readDirectorRuns(userId, deliveryIds)).map(
      ({ message, total, completed, approved, status }) => ({
        message,
        total,
        completed,
        approved,
        status,
      })
    );
  if (!workspaceId) return { available: false };
  const script = await prisma.writingArtifact.findFirst({
    where: {
      workspaceId,
      workspace: { userId, deletedAt: null },
      kind: "script",
      unitKey: "episode-" + call.episode,
    },
    select: {
      currentRevisionId: true,
      stale: true,
      confirmed: true,
      locked: true,
      currentRevision: {
        select: {
          number: true,
          text: true,
          contentHash: true,
          dependenciesHash: true,
          reviews: {
            orderBy: { createdAt: "desc" },
            take: 1,
            select: { contentHash: true, dependenciesHash: true, status: true },
          },
        },
      },
    },
  });
  if (!script?.currentRevisionId || script.stale)
    return { available: false, stale: script?.stale };
  if (call.tool === "read_script") {
    const revision = script.currentRevision,
      review = revision?.reviews[0];
    return {
      version: revision?.number,
      locked: script.locked,
      confirmed: script.confirmed,
      excerpt: revision?.text.slice(0, 2600),
      review:
        review &&
        review.contentHash === revision?.contentHash &&
        review.dependenciesHash === revision.dependenciesHash
          ? review.status
          : "unverified",
    };
  }
  const source = await prisma.timedStoryboardRevision.findFirst({
    where: { userId, scope: "standalone:script-" + script.currentRevisionId },
    orderBy: { version: "desc" },
  });
  const doc = source && timedDocumentSchema.safeParse(source.document).data;
  const board = doc?.boards.find((b) => b.episodeId === String(call.episode));
  if (
    !board ||
    !source ||
    doc?.screenplay?.workspaceId !== workspaceId ||
    doc.screenplay.revisionId !== script.currentRevisionId
  )
    return { available: false };
  if (call.tool === "read_storyboard")
    return {
      version: source.version,
      scenes: board.scenes.slice(0, 50).map((s) => ({
        scene: s.id,
        shots: s.segments.flatMap((segment) => segment.shots).length,
        durationMs: s.segments.reduce(
          (sum, part) => sum + part.endMs - part.startMs,
          0
        ),
      })),
    };
  const work = await findEpisodeWorkbench(
    userId,
    source.id,
    String(call.episode)
  );
  if (!work) return { available: false };
  if (call.tool === "read_orders") {
    const { groups } = await listVideoBoardGenerations(userId, work.projectId);
    return groups.slice(0, 80).map((g) => ({
      shots: g.shotIds,
      status: g.status,
      results: g.results.map((r) => r.status),
    }));
  }
  const quality = await readQuality(userId, work.projectId);
  return {
    adopted: quality.clips.length,
    reviews: quality.reviews.slice(0, 80).map((r) => ({
      status: r.status,
      approved: r.decision?.approved,
      visual: r.report?.directorReview?.status,
    })),
  };
}
