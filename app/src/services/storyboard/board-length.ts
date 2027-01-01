import type { CreationReceipt } from "@/lib/creation-conversation";
import { stepMessage } from "@/lib/episode-steps";
import {
  keepBoardLength,
  overLength,
  tightenBoard,
} from "@/lib/storyboard-tighten";
import { prisma } from "@/lib/prisma";
import {
  timedDocumentSchema,
  type TimedDocument,
  type TimedEpisode,
} from "@/lib/timed-storyboard";
import { findEpisodeWorkbench } from "../episode-workbench";
import { lockWritingWorkspace } from "../screenplay/store";
import { lockWorkspace, saveBoardVersion } from "./versions";

export type LengthMode = "tighten" | "keep_length" | "auto";
const seconds = (board: TimedEpisode) => Math.round(board.durationMs / 1000);

/** 分镜超出目标时给作者的两个办法（文档 F0.4 第 5 条）。 */
export function lengthOptions(episode: number, board: TimedEpisode) {
  const over = overLength(board);
  if (!over) return { text: "", suggestions: [] };
  return {
    text: `比本集上限 ${board.options.maxSec} 秒长约 ${over} 秒。可以收紧停顿和没有对白的动作，台词和画面不变；也可以就按这个时长做，拍摄费用按实际时长算。`,
    suggestions: [
      ...(tightenBoard(board)
        ? [{ label: "收紧节奏", message: stepMessage("tighten", episode) }]
        : []),
      {
        label: `就按 ${seconds(board)} 秒做`,
        message: stepMessage("keep_length", episode),
      },
    ],
  };
}

/**
 * 收紧节奏，或按现有时长做。不调用模型，存为新版，原版保留在历史里。
 * auto 用于目标自动往下做：先收紧，仍然超出就按现有时长。
 */
export async function adjustBoardLength(
  userId: string,
  revisionId: string,
  episode: number,
  mode: LengthMode
): Promise<CreationReceipt & { changed?: boolean }> {
  const scope = "standalone:script-" + revisionId;
  return prisma.$transaction(async (tx) => {
    const first = await tx.timedStoryboardRevision.findFirst({
      where: { userId, scope },
      orderBy: { version: "desc" },
    });
    const link = first && timedDocumentSchema.parse(first.document).screenplay;
    if (link) await lockWritingWorkspace(tx, userId, link.workspaceId);
    await lockWorkspace(tx, userId, scope);
    const row = await tx.timedStoryboardRevision.findFirst({
      where: { userId, scope },
      orderBy: { version: "desc" },
    });
    const doc = row && timedDocumentSchema.parse(row.document);
    const board = doc?.boards[0];
    if (!row || !doc || !board)
      return { text: `第 ${episode} 集还没有分镜，先拆好分镜再调时长。` };
    if (!overLength(board))
      return {
        text: `第 ${episode} 集分镜约 ${seconds(board)} 秒，没有超出上限，不用调整。`,
      };
    const workbench = await findEpisodeWorkbench(
      userId,
      row.id,
      String(episode)
    );
    if (mode !== "keep_length" && workbench)
      return {
        text: `第 ${episode} 集已经进入画板，改镜长会影响已做的片段，没有改动。需要调整时请在画板里改。`,
        href: workbench.href,
      };
    let next = mode === "keep_length" ? undefined : tightenBoard(board);
    const shorter = next;
    const keep =
      mode === "keep_length" ||
      (mode === "auto" && (!next || overLength(next) > 0));
    if (keep) next = keepBoardLength(next ?? board);
    if (!next)
      return {
        text: `第 ${episode} 集的停顿和动作已经很紧，再短就要删戏。可以就按现在的时长做，或回剧本精简对白。`,
        suggestions: [
          {
            label: `就按 ${seconds(board)} 秒做`,
            message: stepMessage("keep_length", episode),
          },
        ],
      };
    const document: TimedDocument = {
      ...doc,
      boards: [next],
      ...(keep && { options: { ...doc.options, maxSec: next.options.maxSec } }),
    };
    await saveBoardVersion(tx, userId, scope, row.version, document);
    const tightened = shorter
      ? `第 ${episode} 集分镜从约 ${seconds(board)} 秒收紧到约 ${seconds(shorter)} 秒，只缩短了停顿和没有对白的动作，台词和画面没变，原版保留。`
      : "";
    const left = overLength(next);
    return {
      changed: true,
      text: [
        tightened,
        keep
          ? `本集就按约 ${seconds(next)} 秒做。`
          : left
            ? `还比上限长约 ${left} 秒，再短就要删戏。可以就按这个时长做，或回剧本精简对白。`
            : "",
      ]
        .filter(Boolean)
        .join(""),
      ...(left && {
        suggestions: [
          {
            label: `就按 ${seconds(next)} 秒做`,
            message: stepMessage("keep_length", episode),
          },
        ],
      }),
    };
  });
}
