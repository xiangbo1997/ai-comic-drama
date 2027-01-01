import { Prisma } from "@prisma/client";
import { z } from "zod";
import { prisma } from "@/lib/prisma";
import { portableTimedEpisode } from "@/lib/timed-storyboard-file";
import { timedEpisodeSchema } from "@/lib/timed-storyboard";

export const DIRECTOR_REQUEST_BUDGET_MS = 85_000;
export const DIRECTOR_BACKGROUND_BUDGET_MS = 240_000;
export const DIRECTOR_RECEIPT_GRACE_MS = 35_000;
/** 单集导演失败时，任务里带这个前缀的原因是明确结论，其余视为结果不明。 */
export const DIRECTOR_ISSUE_PREFIX = "分镜校验：";

const directorTaskScope = (
  userId: string,
  scope: string
): Prisma.GenerationTaskWhereInput[] => [
  { input: { path: ["kind"], equals: "timed_storyboard_director" } },
  { input: { path: ["userId"], equals: userId } },
  { input: { path: ["scope"], equals: scope } },
];

export async function directorReceipt(
  userId: string,
  scope: string,
  episodeId: string
) {
  const receipt = await prisma.generationTask.findFirst({
    where: {
      type: "SCRIPT_PARSE",
      AND: [
        ...directorTaskScope(userId, scope),
        { input: { path: ["episodeId"], equals: episodeId } },
        { input: { path: ["version"], not: Prisma.AnyNull } },
      ],
    },
    orderBy: [{ createdAt: "desc" }, { id: "desc" }],
    select: {
      id: true,
      status: true,
      input: true,
      output: true,
      startedAt: true,
      updatedAt: true,
      error: true,
    },
  });
  if (!receipt) return null;
  const { version, model, background } = z
    .object({
      version: z.number(),
      model: z.string(),
      background: z.boolean().optional(),
    })
    .parse(receipt.input);
  const board = timedEpisodeSchema.safeParse(receipt.output);
  const issue =
    receipt.status === "FAILED" &&
    receipt.error?.startsWith(DIRECTOR_ISSUE_PREFIX)
      ? receipt.error.slice(DIRECTOR_ISSUE_PREFIX.length)
      : undefined;
  return {
    id: receipt.id,
    version,
    model,
    status:
      receipt.status === "COMPLETED" && board.success
        ? "ready"
        : receipt.status === "PROCESSING" &&
            receipt.startedAt &&
            Date.now() - +(receipt.updatedAt ?? receipt.startedAt) <
              (background
                ? DIRECTOR_BACKGROUND_BUDGET_MS
                : DIRECTOR_REQUEST_BUDGET_MS) +
                DIRECTOR_RECEIPT_GRACE_MS
          ? "running"
          : issue
            ? "invalid"
            : "unknown",
    ...(issue && { issue }),
    ...(receipt.status === "PROCESSING" && {
      checkpoint: (receipt.output as { label?: string } | null)?.label,
    }),
    ...(board.success &&
      receipt.status === "COMPLETED" && {
        board: portableTimedEpisode(board.data),
      }),
  };
}
