import { storyFields } from "@/lib/story-proposal";
import { audienceProfile } from "@/lib/screenplay/writing-agents";
import { chooseContinuityAssets } from "@/lib/assets/importance";
import { z } from "zod";
import type { Prisma } from "@prisma/client";
import {
  CreationBriefZ,
  MAX_CREATION_EPISODES,
  dialogueModeInstruction,
  type CreationBrief,
  type CreationOutput,
  type CreationRun,
} from "@/lib/creation-agent";
import { defaultWritingSettings } from "@/lib/screenplay/contracts";
import {
  saveCreationWritingEpisode,
  WritingStoreError,
} from "@/services/screenplay/store";
import { createAssetRecord } from "@/services/assets/store";
import { estimateSpeechSeconds } from "@/lib/shot-timing";
import { stableHash } from "@/lib/stable-hash";
import {
  timedDefaults,
  timedDocumentSchema,
  type TimedDocument,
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
    .max(MAX_CREATION_EPISODES),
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

export const CreationAssetsZ = CreationOutputZ.shape.assets;
type Tx = Prisma.TransactionClient;
type Result = NonNullable<CreationRun["result"]>;

// 只拆行首的明确声源。普通台词里的冒号和换人后的标签保留在原稿中。
function speechLabel(line: string, characters: string[]) {
  const match = line.match(/^\s*([^：:\r\n]{1,60}?)\s*[：:]\s*(?=\S)/u);
  if (!match) return;
  const label = match[1];
  const name = label.replace(/[（(][^（）()]*[)）]$/u, "").trim();
  if (
    characters.includes(name) ||
    /^(?:陌生来电者|来电人|旁白|画外音|VO|OS)$/iu.test(name) ||
    /[（(][^（）()]*(?:画外|免提|电话|旁白)[^（）()]*[)）]$/u.test(label)
  )
    return { label, prefix: match[0] };
}

export function creationSpeech(text: string, characters: string[]) {
  const dialogue = text.trim();
  const tag = speechLabel(dialogue.split("\n", 1)[0], characters);
  return {
    speaker: tag?.label ?? (dialogue ? characters[0] || "旁白" : ""),
    dialogue: dialogue.slice(tag?.prefix.length ?? 0),
  };
}

export function creationEpisodeText(
  episode: CreationOutput["episodes"][number]
) {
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

function episodeTimingEstimate(episode: CreationOutput["episodes"][number]) {
  const total = episode.shots.reduce((sum, shot) => sum + shot.duration, 0);
  // 同时兼容已保存的旧检查点。只在计时时去掉各行声源，不改动已保存的正文。
  const speech = episode.shots.reduce((sum, shot) => {
    const lines = shot.dialogue.split(/\r?\n/u).map((line) => {
      const tag = speechLabel(line, shot.characters);
      return line.slice(tag?.prefix.length ?? 0);
    });
    return sum + estimateSpeechSeconds(lines.join("\n"));
  }, 0);
  return { total, speech: Math.ceil(speech) };
}

export function creationEpisodeTimingNote(
  brief: CreationBrief,
  episode: CreationOutput["episodes"][number],
  index: number
) {
  const range = brief.secondsRange;
  if (!range) return;
  const { total, speech } = episodeTimingEstimate(episode);
  if (total >= range.min && total <= range.max && speech <= total) return;
  return `第 ${index + 1} 集镜头合计 ${total} 秒，口播估计约 ${speech} 秒。${speech > total ? "制作前请试读并核对镜头长度，可按需要延长或拆镜。" : "片长可随剧情调整，制作前请核对节奏。"}`;
}

export function creationEpisodeDurationIssue(
  brief: CreationBrief,
  episode: CreationOutput["episodes"][number],
  index: number
): string | null {
  if (brief.secondsRange) return null;
  const { total, speech } = episodeTimingEstimate(episode);
  const lower = Math.max(speech, brief.seconds - 5);
  const upper = brief.seconds + 10;
  if (total < lower || total > upper)
    return (
      "第 " +
      (index + 1) +
      " 集时长为 " +
      total +
      " 秒，目标 " +
      brief.seconds +
      " 秒，且口播至少需要 " +
      speech +
      " 秒"
    );
  return null;
}

function validateDuration(
  brief: CreationBrief,
  episode: CreationOutput["episodes"][number],
  index: number
) {
  const issue = creationEpisodeDurationIssue(brief, episode, index);
  if (issue) throw new Error(issue);
  return episode.shots.reduce((sum, shot) => sum + shot.duration, 0);
}

function buildStoryboardEpisode(
  episode: CreationOutput["episodes"][number],
  episodeIndex: number,
  aspectRatio: CreationBrief["aspectRatio"],
  assetIds: Map<string, string>,
  clipSec: number
): TimedEpisode {
  const options = { ...timedDefaults, aspect: aspectRatio, clipSec };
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

export function creationWritingSettings(
  brief: CreationBrief,
  configId = "",
  modelId = ""
) {
  const dialogueInstruction = dialogueModeInstruction(
    brief.dialogueMode ?? "normal"
  );
  const requirements = brief.requirements.slice(0, 20_000).trimEnd();
  const premise = requirements.slice(0, 1_900);
  const audience = brief.audience.slice(0, 1_900);
  const style = brief.style.slice(0, 50);
  const profile = audienceProfile(audience + " " + requirements);
  return {
    ...defaultWritingSettings("short_drama"),
    ...(profile && { writingAgentId: profile.id }),
    style,
    specification: {
      medium: "short_drama" as const,
      episodeCount: brief.episodeCount,
      targetEpisodeSeconds: brief.seconds,
      ...(brief.secondsRange && { secondsRange: brief.secondsRange }),
    },
    requirements,
    // 创作 Agent 只整理用户资料，不替用户虚构人物事实。
    // 这些字段让正式剧本工作区可继续编辑，具体设定仍由需求审核确认。
    storyBrief: {
      dialogueMode: brief.dialogueMode ?? "normal",
      coreIdea: premise,
      protagonistSituation: `主角处境：${premise}`.slice(0, 2_000),
      sellingPoints: `面向${audience}，用${style}呈现眼前冲突、人物选择和结尾回收。`,
      audience,
      background: premise,
      coreConflict: `核心矛盾：${premise}`.slice(0, 2_000),
      protagonistGoal:
        "主角要在眼前压力下做出一个可见选择，目标沿用作者需求并在骨架中具体化。",
      mainCharacters:
        "人物关系沿用作者需求，由骨架阶段补充每人的目标、恐惧和代价。",
      opposingForce:
        "阻力来自与主角目标冲突的人或现实压力，骨架阶段补充其眼前理由和行动。",
      developmentDirection:
        "沿当前需求推进选择、代价和后果，每一段都让局面发生变化。",
      emotionalPromise: `为${audience}提供有依据的情绪回报，避免无依据的狗血反转。`,
      storyType: "短剧",
      endingDirection:
        "结尾用一个可见动作回应开场问题，兑现当前需求中的情绪回报。",
      ...(brief.story && storyFields(brief.story)),
      creativeConstraints:
        "保留作者明确设定。作者没有说明的细节可以合理补充，并在交稿时列入‘我替你定的’；不能推翻作者说过或选过的内容。",
    },
    mustKeep:
      "保留用户明确提供的故事、人物关系、背景、结尾要求和必保剧情节点。",
    avoid: [
      "不得擅自增加核心人物、改变人物关系或推翻作者明确设定。未说明的细节可合理补充，并标为导演补充。",
      ...(brief.story?.angle?.avoid ?? []),
    ].join("\n"),
    expression: brief.story
      ? `${dialogueInstruction} 对白引爆矛盾，动作证明真心，反应收住情绪。每句话都应改变局面，避免旁白和重复解释。`
      : `${dialogueInstruction} 故事需求审核以当前版本和作者决定为依据。对白引爆矛盾，动作证明真心，反应收住情绪。每句话都应改变局面，避免旁白和重复解释。`,
    minimize: "减少重复解释、无行动价值的镜头和无法核对的专业断言。",
    aspectRatio: brief.aspectRatio,
    configId,
    modelId,
    wordsPerUnit: Math.max(100, Math.min(8_000, brief.seconds * 10)),
  };
}

/** 分步创作复用整剧建档逻辑，资产可早于分镜保存。 */
export async function persistCreationAssets(
  tx: Tx,
  userId: string,
  runId: string,
  selected: CreationOutput["assets"],
  origin?: { turnId: string; workspaceId: string; sourceBasis: string }
) {
  const assets = new Map<string, string>();
  for (const asset of CreationOutputZ.shape.assets.parse(selected)) {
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
      source: { kind: "creation_agent", runId, ...origin },
    });
    assets.set(key, id);
  }
  return assets;
}

/** 连续写作的分镜草稿与正式交接分开保存。首次归档只允许创建版本 1。 */
export async function persistCreationStoryboard(
  tx: Tx,
  userId: string,
  runId: string,
  document: TimedDocument
) {
  return tx.timedStoryboardRevision.create({
    data: {
      userId,
      scope: "standalone:" + runId,
      version: 1,
      document: JSON.parse(JSON.stringify(timedDocumentSchema.parse(document))),
    },
  });
}

export async function persistCreationArtifacts(
  tx: Tx,
  userId: string,
  runId: string,
  rawBrief: CreationBrief,
  rawOutput: CreationOutput,
  clipSec = timedDefaults.clipSec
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

  const settings = creationWritingSettings(brief);
  let screenplay: { id: string } | undefined;
  for (const [index, episode] of output.episodes.entries()) {
    const text = creationEpisodeText(episode);
    const saved = await saveCreationWritingEpisode(
      tx,
      userId,
      "creation:" + runId,
      {
        title: brief.title,
        settings,
        episodeNumber: index + 1,
        episodeTitle: episode.title,
        text,
      }
    );
    if (saved.text !== text)
      throw new WritingStoreError(
        `第${index + 1}集正文已编辑，请从剧本撰写打开当前稿继续制作`
      );
    screenplay = saved;
  }
  if (!screenplay) throw new Error("找不到已保存的剧本正文");

  // 稿件保留完整场面调度，只有需要跨镜复用的形象和关键物件进入资产库。
  output.assets = chooseContinuityAssets(
    output.assets,
    output.episodes.flatMap((episode) =>
      episode.shots.map((shot) => ({
        text: [shot.heading, shot.description, shot.cameraMovement].join(" "),
        characters: shot.characters,
        props: shot.props,
        location: shot.location,
        speaker: shot.dialogue ? shot.speaker : undefined,
      }))
    )
  );
  const assets = await persistCreationAssets(tx, userId, runId, output.assets);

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
        inputText: creationEpisodeText(episode),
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
      await persistCreationStoryboard(tx, userId, runId, {
        filename: brief.title + ".json",
        mode: "script",
        source: output.episodes.map(creationEpisodeText).join("\n\n"),
        options: { ...timedDefaults, aspect: brief.aspectRatio, clipSec },
        boards: output.episodes.map((item, itemIndex) =>
          buildStoryboardEpisode(
            item,
            itemIndex,
            brief.aspectRatio,
            assets,
            clipSec
          )
        ),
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
