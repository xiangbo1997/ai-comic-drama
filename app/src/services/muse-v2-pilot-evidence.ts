import {
  CHARACTER_SHEET_LABEL,
  CHARACTER_SHEET_INTENT,
} from "@/lib/assets/character-sheet";
import { prisma } from "@/lib/prisma";
import { isMuseV2PilotCard } from "@/lib/muse-v2-card-adapter";
import type { MuseV2DialogueLine } from "@/lib/muse-v2-contract";
import {
  storyboardSource,
  timedDocumentSchema,
  type TimedDocument,
} from "@/lib/timed-storyboard";
import type { VideoBoardCard } from "@/lib/video-board";
import { readEpisodeSource } from "./video-board-store";
import { assertEpisodeAsset } from "./episode-assets";

// 从导入回执定位分镜版本。画板保存的对白只作对照，不能自己证明原稿。
export function pilotScriptDialogue(doc: TimedDocument) {
  const scene = storyboardSource(doc)
    .episodes.find((e) => e.id === "1")
    ?.scenes.find((s) => s.id === "1-1");
  const shots = doc.boards
    .find((b) => b.episodeId === "1")
    ?.scenes.find((s) => s.id === "1-1")
    ?.segments.flatMap((s) => s.shots);
  if (!scene || !shots) return;
  const result: Record<string, MuseV2DialogueLine[]> = {};
  for (const shot of shots) result[shot.id] = [];
  const lines = scene.lines.filter((l) => l.kind === "speech");
  for (const line of lines) {
    const parts = shots.filter((s) => s.sourceLine === line.line && s.dialogue);
    if (!line.speaker || parts.map((s) => s.dialogue).join("") !== line.text)
      return;
    for (const part of parts) {
      const delivery = part.direction?.audio?.delivery;
      if (
        !part.speakerId ||
        part.speaker !== line.speaker ||
        !delivery ||
        delivery === "silent"
      )
        return;
      result[part.id].push({
        id: part.id,
        sourceLine: line.line,
        speakerName: line.speaker,
        speakerId: part.speakerId,
        text: part.dialogue!,
        delivery,
        lipSync: delivery === "onscreen",
      });
    }
  }
  return result;
}

export async function readMusePilotEvidence(
  userId: string,
  projectId: string,
  cards: readonly VideoBoardCard[]
) {
  const source = await readEpisodeSource(userId, projectId, prisma);
  if (!source || source.episodeId !== "1") return;
  const row = await prisma.timedStoryboardRevision.findFirst({
    where: {
      userId,
      id: source.revisionId,
      scope: source.scope,
      version: source.version,
    },
    select: { document: true },
  });
  const doc = timedDocumentSchema.safeParse(row?.document);
  if (!doc.success) return;
  const scriptDialogueByShot = pilotScriptDialogue(doc.data);
  if (!scriptDialogueByShot) return;
  const refs = cards
    .filter(isMuseV2PilotCard)
    .flatMap((c) =>
      c.references.filter(
        (r) => r.type === "image" && r.kind === "character" && r.mediaId
      )
    );
  const media = await prisma.libraryAssetMedia.findMany({
    where: {
      userId,
      technicalStatus: "valid",
      id: { in: [...new Set(refs.map((r) => r.mediaId!))] },
    },
    include: {
      reviews: { orderBy: { createdAt: "desc" } },
      variant: { include: { revision: { include: { asset: true } } } },
    },
  });
  const verifiedSheetMediaIds = new Set<string>();
  for (const item of media) {
    // 老四栏主图只有生成回执中的 framing，不能凭主图名或客户端的用途推定。
    const framing = (item.receipt as { framing?: unknown } | null)?.framing;
    const ref = refs.find((r) => r.mediaId === item.id);
    if (
      !ref ||
      !(
        ref.imageLayout === CHARACTER_SHEET_INTENT ||
        (item.source === "generated" && framing === CHARACTER_SHEET_LABEL)
      )
    )
      continue;
    assertEpisodeAsset({ userId, media: item, ref, start: false });
    verifiedSheetMediaIds.add(item.id);
  }
  return { scriptDialogueByShot, verifiedSheetMediaIds };
}
