import type { SceneIntent } from "@/lib/director-production";
import type { TimedDocument } from "@/lib/timed-storyboard";
import type { VideoBoardCard } from "@/lib/video-board";
import { stableHash } from "@/lib/stable-hash";
import { readSceneIntents } from "../plan";
import { WritingHttpError } from "../../screenplay/errors";
import type { Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";

export type ShotIntent = Pick<
  SceneIntent,
  "scene" | "visible" | "emotion" | "test"
> & {
  revisionId: string;
  intentHash: string;
};

// 首帧及审片员只收到和当前镜头有关的观察项，不接收导演自评或模型的自由解释。
export async function readShotIntents(
  userId: string,
  document: TimedDocument,
  db: Prisma.TransactionClient | typeof prisma = prisma
) {
  const shots = new Map<string, ShotIntent>();
  const revisionId = document.screenplay?.revisionId;
  if (!revisionId) return shots;
  const intents = await readSceneIntents(userId, revisionId, db);
  for (const board of document.boards) {
    for (const [i, scene] of board.scenes.entries()) {
      const intent = intents.find((x) => x.scene === String(i + 1));
      const coverage = scene.intentCoverage;
      if (coverage && (!intent || stableHash(intent) !== coverage.intentHash))
        throw new WritingHttpError(
          "场次意图已变更，请先核对该场分镜后重新核价。",
          409
        );
      if (!intent) continue;
      for (const shot of scene.segments.flatMap((segment) => segment.shots)) {
        const match = coverage?.shots.find((x) => x.id === shot.id);
        if (coverage && !match)
          throw new WritingHttpError(
            "分镜已调整，请先核对意图卡覆盖的镜头。",
            409
          );
        const visible = match
          ? intent.visible.filter((_, i) => match.visible.includes(i + 1))
          : [];
        shots.set(JSON.stringify([board.episodeId, scene.id, shot.id]), {
          revisionId,
          scene: intent.scene,
          intentHash: stableHash(intent),
          visible,
          emotion: intent.emotion,
          test: intent.test,
        });
      }
    }
  }
  return shots;
}

export function cardIntent(
  card: VideoBoardCard,
  shots: Map<string, ShotIntent>
) {
  const parts = (card.shotSources ?? []).flatMap(
    (s) =>
      shots.get(
        JSON.stringify([s.episodeId, s.sceneId, s.originalShotId ?? s.shotId])
      ) ?? []
  );
  if (!parts.length) return;
  if (
    parts.length !== card.shotSources?.length ||
    parts.some((p) => p.intentHash !== parts[0].intentHash)
  )
    throw new WritingHttpError(
      "一条拍摄任务跨越不同场次意图，请先按场次拆开。",
      409
    );
  return {
    ...parts[0],
    visible: [...new Set(parts.flatMap((p) => p.visible))],
  };
}
