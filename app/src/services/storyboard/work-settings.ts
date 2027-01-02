import type { Prisma } from "@prisma/client";
import type { TimedDocument, TimedOptions } from "@/lib/timed-storyboard";
import type {
  WritingSettings,
  WritingSpecification,
} from "@/lib/screenplay/types";

/** 剧本里定的每集秒数，换成分镜用的最短和最长。 */
export const episodeRange = (
  spec: Extract<WritingSpecification, { medium: "short_drama" }>
) => ({
  minSec:
    spec.secondsRange?.min ??
    Math.max(1, Math.min(600, Math.round(spec.targetEpisodeSeconds * 0.9))),
  maxSec:
    spec.secondsRange?.max ??
    Math.min(600, Math.round(spec.targetEpisodeSeconds * 1.1)),
});

/** 画风、画幅和每集时长在剧本里只定一次，分镜每次打开都读剧本现在的值。 */
export async function workSettings(
  db: Prisma.TransactionClient,
  userId: string,
  document: TimedDocument
): Promise<
  | ({ style: string } & Partial<
      Pick<TimedOptions, "aspect" | "minSec" | "maxSec">
    >)
  | undefined
> {
  if (!document.screenplay) return;
  const work = await db.writingWorkspace.findFirst({
    where: { id: document.screenplay.workspaceId, userId, deletedAt: null },
    select: { settings: true },
  });
  const settings = work?.settings as WritingSettings | undefined;
  if (!settings?.style) return;
  const spec = settings.specification;
  return {
    style: settings.style,
    aspect: settings.aspectRatio,
    ...(spec?.medium === "short_drama" && episodeRange(spec)),
  };
}

/** 画风跟着剧本走，不用保存分镜时的旧画风。 */
export async function withWorkStyle(
  db: Prisma.TransactionClient,
  userId: string,
  document: TimedDocument
): Promise<TimedDocument> {
  const work = await workSettings(db, userId, document);
  return work && document.screenplay
    ? { ...document, screenplay: { ...document.screenplay, style: work.style } }
    : document;
}
