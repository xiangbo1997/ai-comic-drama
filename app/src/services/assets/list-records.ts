import type { EpisodeList } from "@/lib/assets/episode-list";
import { Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { stableHash } from "@/lib/stable-hash";
import { voiceFamilyOf } from "@/lib/tts-voice";
import {
  assignVoices,
  castingFromText,
  voiceDisplayName,
} from "@/lib/voice-casting";
import type { AssetKind } from "@/lib/assets/types";
import { readAssetVoice } from "@/lib/assets/voice";
import { designLooks } from "./looks";
import { createAssetRecord } from "./store";

type Listed = EpisodeList["items"][number];
/** 人物小传和场景说明写在这些前期资料里。 */
export const PROFILE_KINDS = ["idea", "plan", "skeleton"];

const mentions = (profile: string, name: string) =>
  profile
    .split(/[\n。]/u)
    .map((line) => line.replace(/^[#\-*\s]+/u, "").trim())
    .filter((line) => line.includes(name) && line.length >= 6)
    .slice(0, 4);

/** 小传写成“沈桂兰，六十多岁”时，改成能认出性别年龄的写法。 */
function ownLine(name: string, profile: string) {
  const line = mentions(profile, name)[0] ?? "";
  const rest = line.slice(line.indexOf(name) + name.length);
  return rest ? `${name}：${rest.replace(/^[：:，,\s（(]+/u, "")}` : "";
}

/**
 * 清单里要出图、还没有档案的，按原文建档。页面和创作 Agent 共用。
 * 重复执行沿用同一份，返回每一项的档案编号。
 */
export async function openListRecords(
  userId: string,
  {
    workspaceId,
    episode,
    runId,
    profile,
    script,
    items,
  }: {
    workspaceId: string;
    episode: number;
    runId?: string;
    /** 前期资料的全文。 */
    profile: string;
    /** 这一集的正文。作者自己加的没有引文，从这里找写到它的句子。 */
    script: string;
    items: Listed[];
  }
) {
  const ids = new Map<string, string>();
  const fresh: Listed[] = [];
  for (const entry of items)
    if (entry.assetId) ids.set(entry.id, entry.assetId);
    else fresh.push(entry);
  const key = (entry: Listed) =>
    `episode-item:${workspaceId}:${stableHash(entry.id)}`;
  const evidence = new Map(
    fresh.map((entry) => {
      const quotes = entry.appearances.length
        ? entry.appearances.map(({ quote }) => quote.trim())
        : mentions(script, entry.name);
      // 小传和场景说明比单句台词更适合用来出图。
      const facts =
        [
          ...new Set([
            ...mentions(profile, entry.name),
            ...quotes,
            ...(entry.manual ? [] : [entry.reason]),
          ]),
        ]
          .filter(Boolean)
          .join("。")
          .slice(0, 900) || entry.name;
      return [entry.id, { facts, quote: quotes[0] }];
    })
  );
  const looks = await designLooks(userId, {
    profile,
    script,
    items: fresh.map(({ id, name, kind }) => ({
      id,
      name,
      kind,
      facts: evidence.get(id)!.facts,
    })),
    existing: fresh.length ? await castLooks(userId, workspaceId) : [],
  });
  for (const entry of fresh) {
    const { facts, quote } = evidence.get(entry.id)!;
    const description = looks.get(entry.id) ?? facts;
    // 删掉过的档案不再复活，另建一份。
    const removed = await prisma.libraryAsset.count({
      where: {
        userId,
        operationId: { startsWith: key(entry) },
        deletedAt: { not: null },
      },
    });
    const operationId = key(entry) + (removed ? `:${removed}` : "");
    const id = await prisma
      .$transaction((tx) =>
        createAssetRecord(tx, userId, {
          kind: entry.kind as AssetKind,
          name: entry.name,
          operationId,
          definition: { description },
          source: {
            kind: runId ? "creation_agent" : "episode_list",
            ...(runId && { runId }),
            workspaceId,
            episode,
            listed: entry.id,
            ...(quote && { quote }),
          },
        })
      )
      .catch(async (cause) => {
        // 之前已按旧文字建过同一项，沿用原档案。
        if (
          !(cause instanceof Error) ||
          !cause.message.includes("同一操作标识")
        )
          throw cause;
        const prior = await prisma.libraryAsset.findFirst({
          where: { userId, operationId },
          select: { id: true },
        });
        if (!prior) throw cause;
        return prior.id;
      });
    ids.set(entry.id, id);
  }
  await castVoices(
    userId,
    workspaceId,
    profile,
    new Map(
      fresh.flatMap((entry) =>
        entry.kind === "character"
          ? [[ids.get(entry.id)!, looks.get(entry.id) ?? ""]]
          : []
      )
    )
  );
  return ids;
}

/** 这部作品已有角色的样子。 */
async function castLooks(userId: string, workspaceId: string) {
  const cast = await prisma.libraryAsset.findMany({
    where: {
      userId,
      kind: "character",
      deletedAt: null,
      revisions: {
        some: { source: { path: ["workspaceId"], equals: workspaceId } },
      },
    },
    select: {
      name: true,
      revisions: {
        orderBy: { createdAt: "desc" },
        take: 1,
        select: { definition: true },
      },
    },
    take: 20,
  });
  return cast.flatMap(({ name, revisions: [latest] }) => {
    const look = (latest?.definition as { description?: unknown } | null)
      ?.description;
    return typeof look === "string" ? [{ name, look }] : [];
  });
}

/** 新角色配一个这部作品里没人用的声音。作者选过的不动。 */
async function castVoices(
  userId: string,
  workspaceId: string,
  profile: string,
  /** 新建的角色，和刚写好的外观。 */
  fresh: Map<string, string>
) {
  if (!fresh.size) return;
  const cast = await prisma.libraryAsset.findMany({
    where: {
      userId,
      kind: "character",
      deletedAt: null,
      OR: [
        { id: { in: [...fresh.keys()] } },
        {
          revisions: {
            some: { source: { path: ["workspaceId"], equals: workspaceId } },
          },
        },
      ],
    },
    select: { id: true, name: true, voice: true },
    orderBy: { createdAt: "asc" },
  });
  const voices = assignVoices(
    cast.map(({ id, name, voice }) => ({
      id,
      ...castingFromText(name, [
        `${name}：${fresh.get(id) ?? ""}`,
        ownLine(name, profile),
        profile,
      ]),
      voiceId: readAssetVoice(voice)?.voiceId,
    }))
  );
  for (const { id, voice } of cast) {
    const voiceId = voices.get(id);
    if (!voiceId || voice || !fresh.has(id)) continue;
    await prisma.libraryAsset.updateMany({
      where: { id, userId, voice: { equals: Prisma.AnyNull } },
      data: {
        voice: {
          voiceId,
          voiceProvider: voiceFamilyOf(voiceId),
          voiceName: voiceDisplayName(voiceId) ?? "",
          voiceDirection: "",
        },
      },
    });
  }
}
