import type { Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { currentReview } from "@/lib/screenplay/contracts";
import { screenplayStoryboardBlock } from "@/lib/screenplay/storyboard-source";
import {
  emptyTimedDocument,
  storyboardSource,
  timedDocumentSchema,
} from "@/lib/timed-storyboard";
import { WritingHttpError } from "./errors";
import { lockWritingWorkspace, snapshotWritingWorkspace } from "./store";

export async function prepareScreenplayStoryboard(
  userId: string,
  workspaceId: string,
  unitKey: string,
  revisionId: string
) {
  return prisma.$transaction(async (tx) => {
    await lockWritingWorkspace(tx, userId, workspaceId);
    const snapshot = await snapshotWritingWorkspace(tx, userId, workspaceId);
    const unit = snapshot.units.find(({ key }) => key === unitKey);
    const script = snapshot.artifacts.find(
      (item) => item.kind === "script" && item.unitKey === unitKey
    );
    if (
      !unit ||
      unit.unitType !== "episode" ||
      !script ||
      script.revisionId !== revisionId
    )
      throw new WritingHttpError(
        "当前分集正文版本已变化，请刷新剧本后重试。",
        409
      );
    if (
      script.stale ||
      script.projectionStatus !== "current" ||
      !(script.confirmed || currentReview(script))
    )
      throw new WritingHttpError("请先审核通过或确认当前分集正文。", 409);
    const spec = snapshot.settings.specification;
    if (spec.medium !== "short_drama")
      throw new WritingHttpError("此入口用于短剧分集正文。", 409);
    if (snapshot.settings.aspectRatio === "1:1")
      throw new WritingHttpError(
        "时间分镜支持竖屏和横屏，请先保存 9:16 或 16:9 画幅。",
        409
      );
    const boardKey = `script-${revisionId}`;
    const scope = `standalone:${boardKey}`;
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${`timed-storyboard:${userId}:${scope}`}, 0))`;
    const saved = await tx.timedStoryboardRevision.findFirst({
      where: { userId, scope },
      orderBy: { version: "desc" },
    });
    if (!saved) {
      const settings = snapshot.settings;
      const document = timedDocumentSchema.parse({
        ...emptyTimedDocument,
        filename: `${snapshot.title} · 第${unit.order}集`.slice(0, 200),
        source: screenplayStoryboardBlock(unit.order, unit.title, script.text),
        screenplay: {
          workspaceId,
          unitKey,
          revisionId,
          revisionNumber: script.revisionNumber ?? script.version,
          style: settings.style,
          configId: settings.configId,
          modelId: settings.modelId,
        },
        options: {
          ...emptyTimedDocument.options,
          aspect: settings.aspectRatio,
          minSec: Math.max(
            1,
            Math.min(600, Math.round(spec.targetEpisodeSeconds * 0.9))
          ),
          maxSec: Math.min(600, Math.round(spec.targetEpisodeSeconds * 1.1)),
          skill: settings.technique ?? "live_drama",
        },
      });
      const parsed = storyboardSource(document);
      if (
        parsed.episodes.length !== 1 ||
        !parsed.episodes[0].scenes.some((scene) => scene.lines.length)
      )
        throw new WritingHttpError(
          "当前正文需要包含一集可拍的场次和动作或对白。",
          409
        );
      await tx.timedStoryboardRevision.create({
        data: {
          userId,
          scope,
          version: 1,
          document: document as Prisma.InputJsonValue,
        },
      });
    } else if (
      timedDocumentSchema.parse(saved.document).screenplay?.revisionId !==
      revisionId
    ) {
      throw new WritingHttpError(
        "该分镜工作区已有其他来源，请从已保存的分镜列表核对。",
        409
      );
    }
    return { href: `/storyboards?board=${boardKey}&episodeId=${unit.order}` };
  });
}
