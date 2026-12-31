import type { Prisma } from "@prisma/client";
import {
  writingStopCode,
  type WritingStop,
  type WritingStopCode,
} from "@/lib/screenplay/stop-reason";
import type { WritingSnapshot } from "@/lib/screenplay/types";

/**
 * 在同一事务里把停下的原因记到最后一次写作任务上。
 * 只追加 stop 一项，不改输入摘要、版本和任务状态。
 */
export async function recordWritingStop(
  tx: Prisma.TransactionClient,
  snapshot: WritingSnapshot,
  job: { id: string; artifactKind: string; unitKey: string; action: string },
  known?: WritingStopCode
): Promise<WritingSnapshot> {
  // 逐步写作时写完一步不算停下。失败、暂停等已知原因始终记录。
  if (!known && snapshot.runMode !== "auto") return snapshot;
  const code = known ?? writingStopCode(snapshot, job);
  if (!code) return snapshot;
  const stop: WritingStop = {
    code,
    stage: job.action === "final_review" ? "final_review" : job.artifactKind,
    at: new Date().toISOString(),
  };
  await tx.$executeRaw`UPDATE "WritingJob" SET snapshot=snapshot || jsonb_build_object('stop',${JSON.stringify(stop)}::jsonb) WHERE id=${job.id} AND jsonb_typeof(snapshot)='object' AND snapshot->'stop'->>'code' IS DISTINCT FROM 'author_paused'`;
  return {
    ...snapshot,
    jobs: snapshot.jobs.map((item) =>
      item.id === job.id && item.stop?.code !== "author_paused"
        ? { ...item, stop }
        : item
    ),
  };
}
