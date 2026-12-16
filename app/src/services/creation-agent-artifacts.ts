import { z } from "zod";
import type { Prisma } from "@prisma/client";
import {
  CreationBriefZ,
  type CreationBrief,
  type CreationOutput,
  type CreationRun,
} from "@/lib/creation-agent";
import { defaultWritingSettings } from "@/lib/screenplay/contracts";
import { importWritingScript } from "@/services/screenplay/store";
import type { WritingScriptImport } from "@/lib/screenplay/script-file";
import { createAssetRecord } from "@/services/assets/store";
import { estimateSpeechSeconds } from "@/lib/shot-timing";
import { stableHash } from "@/lib/stable-hash";
import {
  timedDefaults,
  timedDocumentSchema,
  type TimedEpisode,
  type TimedShot,
} from "@/lib/timed-storyboard";

const CreationOutputZ = z.object({
  episodes: z
    .array(
      z.object({
        title: z.string().trim().min(1).max(200),
        shots: z
          .array(
            z.object({
              heading: z.string().trim().min(1).max(200),
              location: z.string().trim().max(200),
              description: z.string().trim().max(8000),
              speaker: z.string().trim().max(120),
              dialogue: z.string().max(4000),
              cameraMovement: z.string().trim().max(120),
              duration: z.number().int().positive().max(60),
              characters: z.array(z.string().trim().min(1).max(120)).max(30),
              props: z
                .array(z.string().trim().min(1).max(120))
                .max(20)
                .optional(),
            })
          )
          .min(1)
          .max(300),
      })
    )
    .min(1)
    .max(10),
  assets: z
    .array(
      z.object({
        kind: z.enum(["character", "location", "prop"]),
        name: z.string().trim().min(1).max(120),
        description: z.string().trim().max(5000),
      })
    )
    .max(600),
});

type Tx = Prisma.TransactionClient;
type Result = NonNullable<CreationRun["result"]>;

function scriptText(episode: CreationOutput["episodes"][number]) {
  return episode.shots
    .map((shot, index) => {
      const heading =
        shot.heading || String(index + 1) + "-场 内/外 日 " + shot.location;
      const characters = shot.characters.length
        ? "\n出场人物：" + shot.characters.join("、")
        : "";
      const props = shot.props?.length
        ? "\n道具：" + shot.props.join("、")
        : "";
      const action = shot.description.trim()
        ? "\n△ " + shot.description.trim()
        : "";
      const camera = shot.cameraMovement.trim()
        ? "\n【运镜】" + shot.cameraMovement.trim()
        : "";
      const dialogue =
        shot.speaker.trim() && shot.dialogue.trim()
          ? "\n" + shot.speaker.trim() + "：" + shot.dialogue.trim()
          : "";
      return heading + characters + props + action + camera + dialogue;
    })
    .join("\n\n");
}

function validateDuration(
  brief: CreationBrief,
  episode: CreationOutput["episodes"][number],
  index: number
) {
  const total = episode.shots.reduce((sum, shot) => sum + shot.duration, 0);
  const speech = episode.shots.reduce(
    (sum, shot) => sum + estimateSpeechSeconds(shot.dialogue),
    0
  );
  const lower = Math.max(Math.ceil(speech), brief.seconds - 5);
  const upper = brief.seconds + 10;
  if (total < lower || total > upper)
    throw new Error(
      "第 " +
        (index + 1) +
        " 集时长为 " +
        total +
        " 秒，目标 " +
        brief.seconds +
        " 秒，且口播至少需要 " +
        Math.ceil(speech) +
        " 秒"
    );
  return total;
}

function buildStoryboardEpisode(
  episode: CreationOutput["episodes"][number],
  episodeIndex: number,
  aspectRatio: CreationBrief["aspectRatio"],
  assetIds: Map<string, string>
): TimedEpisode {
  const options = { ...timedDefaults, aspect: aspectRatio };
  const scenes: TimedEpisode["scenes"] = [];
  let cursor = 0;
  for (const [shotIndex, shot] of episode.shots.entries()) {
    const durationMs = shot.duration * 1000;
    const maxSegmentMs = options.clipSec * 1000;
    let remaining = durationMs;
    let chunkIndex = 0;
    while (remaining > 0) {
      const chunkMs = Math.min(remaining, maxSegmentMs);
      const sceneId = `scene-${shotIndex + 1}`;
      const segmentId = `${sceneId}/G${chunkIndex + 1}`;
      const shotId = `${sceneId}/S${chunkIndex + 1}`;
      const visual = shot.description || `${shot.heading} ${shot.location}`;
      const timedShot: TimedShot = {
        id: shotId,
        startMs: cursor,
        endMs: cursor + chunkMs,
        visual,
        action: visual,
        shotSize: "中景",
        camera: shot.cameraMovement || "static",
        lighting: "沿用场景基础光",
        ...(shot.speaker ? { speaker: shot.speaker } : {}),
        ...(chunkIndex === 0 && shot.dialogue
          ? { dialogue: shot.dialogue }
          : {}),
      };
      const scene = scenes[shotIndex] ?? {
        id: sceneId,
        location: shot.location || "地点待核对",
        characters: shot.characters,
        props: shot.props ?? [],
        assetIds: [
          ...shot.characters.map((name) =>
            assetIds.get(`character:${name.trim().toLocaleLowerCase()}`)
          ),
          assetIds.get(`location:${shot.location.trim().toLocaleLowerCase()}`),
          ...(shot.props ?? []).map((name) =>
            assetIds.get(`prop:${name.trim().toLocaleLowerCase()}`)
          ),
        ].filter((id): id is string => Boolean(id)),
        anchor: "按原稿核对空间、视线与物件位置。",
        opening: visual,
        segments: [],
      };
      scene.segments.push({
        id: segmentId,
        startMs: cursor,
        endMs: cursor + chunkMs,
        shots: [timedShot],
      });
      scenes[shotIndex] = scene;
      cursor += chunkMs;
      remaining -= chunkMs;
      chunkIndex += 1;
    }
  }
  return {
    episodeId: `episode-${episodeIndex + 1}`,
    title: episode.title,
    durationMs: cursor,
    options,
    warnings: [],
    scenes,
  };
}

export async function persistCreationArtifacts(
  tx: Tx,
  userId: string,
  runId: string,
  rawBrief: CreationBrief,
  rawOutput: CreationOutput
): Promise<Result> {
  const brief = CreationBriefZ.parse(rawBrief);
  const output = CreationOutputZ.parse(rawOutput);
  if (output.episodes.length !== brief.episodeCount)
    throw new Error(
      `Agent 返回 ${output.episodes.length} 集，与创作目标 ${brief.episodeCount} 集不一致`
    );
  output.episodes.forEach((episode, index) =>
    validateDuration(brief, episode, index)
  );

  const units = output.episodes.map((episode, index) => ({
    order: index + 1,
    title: episode.title,
    text: scriptText(episode),
  }));
  const specification = {
    ...defaultWritingSettings("short_drama").specification,
    medium: "short_drama" as const,
    episodeCount: output.episodes.length,
    targetEpisodeSeconds: brief.seconds,
  };
  const script: WritingScriptImport = {
    title: brief.title,
    specification,
    units,
  };
  const screenplay = await importWritingScript(
    userId,
    "creation:" + runId,
    script,
    {
      db: tx,
      source: "ai_agent",
    }
  );

  const assets = new Map<string, string>();
  for (const asset of output.assets) {
    const key = asset.kind + ":" + asset.name.trim().toLocaleLowerCase();
    if (assets.has(key)) continue;
    const id = await createAssetRecord(tx, userId, {
      kind: asset.kind,
      name: asset.name,
      projectId: undefined,
      operationId: "creation:" + runId + ":asset:" + stableHash(key),
      definition: {
        displayText: asset.description,
        description: asset.description,
        source: "creation_agent",
      },
      source: { kind: "creation_agent", runId },
    });
    assets.set(key, id);
  }

  const series = await tx.series.create({
    data: {
      userId,
      title: brief.title,
      worldview: brief.requirements,
      style: brief.style,
      aspectRatio: brief.aspectRatio,
    },
  });
  const episodes: Result["episodes"] = [];
  for (const [index, episode] of output.episodes.entries()) {
    const project = await tx.project.create({
      data: {
        userId,
        title: brief.title + " · " + episode.title,
        inputText: scriptText(episode),
        seriesId: series.id,
        episodeNumber: index + 1,
        style: brief.style,
        aspectRatio: brief.aspectRatio,
        generationParams: {
          creationRunId: runId,
          screenplayId: screenplay.id,
          seriesId: series.id,
          assetIds: [...assets.values()],
          episodeNumber: index + 1,
        },
      },
    });
    const characterAssets = [
      ...new Map(
        output.assets
          .filter((asset) => asset.kind === "character")
          .map((asset) => [asset.name.trim().toLocaleLowerCase(), asset])
      ).values(),
    ];
    const characters = await Promise.all(
      characterAssets.map(async (asset) => {
        const existing = await tx.character.findFirst({
          where: { userId, name: asset.name },
          select: { id: true, name: true },
        });
        return (
          existing ??
          tx.character.create({
            data: {
              userId,
              name: asset.name,
              description: asset.description,
              referenceImages: [],
            },
            select: { id: true, name: true },
          })
        );
      })
    );
    if (characters.length) {
      await tx.projectCharacter.createMany({
        data: characters.map(({ id }) => ({
          projectId: project.id,
          characterId: id,
        })),
        skipDuplicates: true,
      });
    }
    const scenes = [];
    for (const [shotIndex, shot] of episode.shots.entries()) {
      const shotCharacters = characters.filter(({ name }) =>
        shot.characters.includes(name)
      );
      const scene = await tx.scene.create({
        data: {
          projectId: project.id,
          order: shotIndex + 1,
          shotType: "中景",
          description: [shot.heading, shot.location, shot.description]
            .filter(Boolean)
            .join(" · "),
          dialogue: shot.dialogue || null,
          narration:
            shot.speaker.trim() && !shot.dialogue.trim() ? shot.speaker : null,
          duration: shot.duration,
          cameraMovement: shot.cameraMovement || null,
          selectedCharacterIds: shotCharacters.map(({ id }) => id),
          sceneCharacters: {
            create: shotCharacters.map(({ id: characterId }) => ({
              characterId,
              dialogue:
                shot.dialogue &&
                characters.find(({ id }) => id === characterId)?.name ===
                  shot.speaker
                  ? shot.dialogue
                  : null,
            })),
          },
        },
      });
      scenes.push(scene);
    }
    episodes.push({
      projectId: project.id,
      title: episode.title,
      sceneCount: scenes.length,
      assetCount: new Set(
        episode.shots.flatMap((shot) =>
          output.assets
            .filter(
              (asset) =>
                (asset.kind === "character" &&
                  shot.characters.includes(asset.name)) ||
                (asset.kind === "prop" && shot.props?.includes(asset.name)) ||
                (asset.kind === "location" && asset.name === shot.location)
            )
            .map(
              (asset) =>
                asset.kind + ":" + asset.name.trim().toLocaleLowerCase()
            )
        )
      ).size,
    });
    if (index === 0) {
      const scope = "standalone:" + runId;
      const document = timedDocumentSchema.parse({
        filename: brief.title + ".json",
        mode: "script",
        source: units.map(({ text }) => text).join("\n\n"),
        options: { ...timedDefaults, aspect: brief.aspectRatio },
        boards: output.episodes.map((item, itemIndex) =>
          buildStoryboardEpisode(item, itemIndex, brief.aspectRatio, assets)
        ),
      });
      await tx.timedStoryboardRevision.create({
        data: {
          userId,
          scope,
          version: 1,
          document: JSON.parse(JSON.stringify(document)),
        },
      });
    }
  }
  return {
    screenplayId: screenplay.id,
    seriesId: series.id,
    assetIds: [...assets.values()],
    storyboardId: "standalone:" + runId,
    episodes,
  };
}
