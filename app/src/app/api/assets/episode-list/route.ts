import type { NextRequest } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/prisma";
import { assetApi, AssetHttpError } from "@/services/assets/http";
import {
  readEpisodeSource,
  SourceConflict,
} from "@/services/assets/episode-source";
import {
  changeList,
  episodeList,
  judgeEpisode,
} from "@/services/assets/episode-list";
import { checkTextSafety } from "@/lib/content-safety";
export const maxDuration = 330;
const params = z.object({
  workspaceId: z.string().min(1).max(128),
  episode: z.coerce.number().int().positive(),
});
const edit = params
  .extend({
    version: z.string().length(64),
    action: z.enum(["judge", "confirm", "edit"]),
    choice: z
      .object({
        name: z.string().trim().min(1).max(120),
        kind: z.enum(["character", "location", "prop"]),
        method: z.enum([
          "image",
          "reuse",
          "track",
          "overlay",
          "voice",
          "describe",
          "check",
        ]),
      })
      .strict()
      .optional(),
  })
  .strict();
export function GET(req: NextRequest) {
  return assetApi(req, async (userId) => {
    if (!req.nextUrl.searchParams.has("workspaceId")) {
      const works = await prisma.writingWorkspace.findMany({
        where: {
          userId,
          deletedAt: null,
          artifacts: {
            some: { kind: "script", currentRevisionId: { not: null } },
          },
        },
        orderBy: { updatedAt: "desc" },
        select: {
          id: true,
          title: true,
          units: {
            select: { order: true, key: true },
            orderBy: { order: "asc" },
          },
          artifacts: {
            where: { kind: "script", currentRevisionId: { not: null } },
            select: { unitKey: true },
          },
        },
      });
      // 重名的作品编上号，页面各处显示同一个名字。
      const names = new Map<string, number>();
      return works.flatMap((w) => {
        const count = (names.get(w.title) ?? 0) + 1;
        names.set(w.title, count);
        const title = count > 1 ? `${w.title}（同名 ${count}）` : w.title;
        return w.units
          .filter((u) => w.artifacts.some((a) => a.unitKey === u.key))
          .map((u) => ({ workspaceId: w.id, episode: u.order, title }));
      });
    }
    const { workspaceId, episode } = params.parse(
      Object.fromEntries(req.nextUrl.searchParams)
    );
    return episodeList(
      userId,
      await readEpisodeSource(userId, workspaceId, episode)
    );
  });
}
export function POST(req: NextRequest) {
  return assetApi(req, async (userId) => {
    const { workspaceId, episode, version, action, choice } = edit.parse(
      await req.json()
    );
    if (action === "edit" && (!choice || !checkTextSafety(choice.name).safe))
      throw new AssetHttpError("请核对资产名称。");
    if (action !== "judge")
      return changeList(
        userId,
        workspaceId,
        episode,
        version,
        action === "edit" ? choice : undefined
      );
    const source = await readEpisodeSource(userId, workspaceId, episode);
    const list = await episodeList(userId, source);
    if (list.status === "processing" || list.status === "ready") return list;
    if (list.version !== version) throw new SourceConflict();
    await judgeEpisode(userId, source, undefined, list.status === "failed");
    return episodeList(
      userId,
      await readEpisodeSource(userId, workspaceId, episode)
    );
  });
}
