import { SPEECH_RATE_PLAN } from "./speech-rate";
import {
  clipLimits,
  clipLimit,
  segmentShots,
  paceSchema,
} from "./segment-planning";
import {
  matchStoryboardAssets,
  storyboardAssetSetZ,
  type AssetSet,
} from "@/lib/assets/sets";
import { z } from "zod";
import {
  identitySchema,
  resolveIdentity,
  type EpisodeIdentity,
} from "./episode-identity";
import { estimateSpeechSeconds } from "./shot-timing";
import { resolveDialogueDelivery } from "./dialogue-delivery";
import { actorPlacement, propPlacement } from "./shot-continuity";
import { WRITING_TECHNIQUES } from "./screenplay/techniques";
import { TIMED_SOURCE_LIMIT } from "./screenplay/storyboard-source";
import {
  dialogueLineSchema,
  inspectDialogueLines,
  type DialogueLine,
} from "./dialogue-contract";

import {
  directionStateSchema,
  formatTimedDirectionCues,
  timedDirectionSchema,
  timedEvidenceLayersSchema,
  timedEvidenceSpace,
  type TimedDirection,
} from "./timed-storyboard-direction";

export const timedSkills = {
  standard: {
    label: "标准时间分镜",
    direction:
      "每镜只承担一项主要信息。先确立空间和视线，用可见动作承接因果并保护原声与原文。",
  },
  motion_comic: {
    label: "漫剧分镜",
    direction: WRITING_TECHNIQUES.motion_comic.draft,
  },
  seedance_15: {
    label: "即梦 SD2.0 · 真人 / 3D 漫 15 秒",
    direction:
      "按连续原文编排 15 秒生成段，在真人与 3D 漫中沿用已确认画风、站位、资产和声音，逐镜写自包含制作说明。",
  },
  live_drama: {
    label: "真人短剧分镜",
    direction: WRITING_TECHNIQUES.live_drama.draft,
  },
  commerce_story: {
    label: "带货剧情分镜",
    direction: WRITING_TECHNIQUES.commerce_story.draft,
  },
};
export const additionalTimedSkills = {
  continuity: {
    label: "空间与连戏",
    direction:
      "输出空间基准、进出方向、朝向、持物和段尾状态，重视轴线与听者反应。",
  },
  sound: {
    label: "对白与声音",
    direction:
      "明确同期声、画外声、电话、环境音与实际可配时长，保留必要反应停顿。",
  },
  commerce: {
    label: "商品演示复核",
    direction: WRITING_TECHNIQUES.commerce_story.review,
  },
};
/** 没有单独设计运镜或灯光时写入镜头的值。 */
export const FIXED_CAMERA = "static";
export const BASE_LIGHT = "沿用场景基础光";
const ASPECT_RULES = {
  "9:16": "竖屏，人物居中偏上，下方给字幕留空",
  "16:9": "横屏，看得清人物之间的位置",
  "1:1": "方形画面，人物居中，下方给字幕留空",
};
const ROUTE_RULES = {
  standard: "普通剧情，按事件推进切镜。",
  family_business:
    "家庭经营，对话关系和权责道具要看清，谁当家、钱和单据在谁手里用画面交代。",
  cinematic: "电影叙事，多用环境、反应和停顿说事，长镜可以多留。",
};
const RHYTHM_RULES = {
  standard:
    "标准，每分钟约 15–25 镜，对白之间留自然停顿，pauseMs 一般 300–600。",
  quick:
    "紧凑，每分钟约 22–32 镜，动作和对白尽量同时进行，pauseMs 一般不超过 300，不删台词和必要反应。",
  hold: "留白，每分钟约 8–14 镜，关键反应和空镜停久一点，pauseMs 一般 700–1500，不加新剧情。",
};
/** 分镜设置写给导演的要求。分镜页和创作 Agent 用同一份。 */
export function directorSettingsText(
  options: Pick<
    TimedOptions,
    | "route"
    | "rhythm"
    | "dynamic"
    | "camera"
    | "lighting"
    | "additional"
    | "aspect"
    | "clipSec"
  >
) {
  return [
    "【作者选的分镜设置】",
    `画幅：${ASPECT_RULES[options.aspect]}。`,
    `每段视频最长 ${options.clipSec} 秒。这是一次生成的整段视频，不是一个镜头，里面连着放几镜。同一场戏的相邻镜头动作、视线和声音要接得上，不为了拆而拆。`,
    `故事类型：${ROUTE_RULES[options.route]}`,
    `节奏：${RHYTHM_RULES[options.rhythm]}`,
    options.dynamic
      ? "加强动作：动作写出起势、接触和结果，幅度明显，走动和交接用跟拍或换机位表现，不加新动作。"
      : "",
    options.camera
      ? "设计运镜：按动作和情绪给每镜写具体运镜，不需要动时写固定。"
      : "仅固定机位，画面描述也不得加运镜。",
    options.lighting
      ? "补充灯光：写明主光从哪来、落在谁身上和明暗关系，同一场戏前后一致。"
      : "使用场景基础光，不变光，画面描述也不补充变光。",
    ...options.additional.map(
      (key) =>
        `${additionalTimedSkills[key].label}：${additionalTimedSkills[key].direction}`
    ),
  ]
    .filter(Boolean)
    .join("\n");
}
export const timedClipDurations = clipLimits;
const timedOptionsObject = z.object({
  skill: z.enum([
    "standard",
    "motion_comic",
    "seedance_15",
    "live_drama",
    "commerce_story",
  ]),
  additional: z.array(z.enum(["continuity", "sound", "commerce"])).max(3),
  presentation: z.enum(["realistic", "3d"]).optional(),
  custom: z.string().max(5000),
  extra: z.string().max(5000),
  route: z.enum(["standard", "family_business", "cinematic"]),
  clipSec: clipLimit,
  minSec: z.number().int().min(1).max(600),
  maxSec: z.number().int().min(1).max(600),
  rhythm: z.enum(["standard", "quick", "hold"]),
  aspect: z.enum(["9:16", "16:9", "1:1"]),
  lighting: z.boolean(),
  camera: z.boolean(),
  dynamic: z.boolean(),
});
export const timedOptionsSchema = timedOptionsObject.refine(
  (options) => options.minSec <= options.maxSec,
  "单集最短时长不能大于最长时长"
);
export const timedDirectorOptionsSchema = timedOptionsObject.pick({
  skill: true,
  presentation: true,
  additional: true,
  custom: true,
  extra: true,
  lighting: true,
  camera: true,
});
export type TimedDirectorOptions = z.infer<typeof timedDirectorOptionsSchema>;

export type TimedOptions = z.infer<typeof timedOptionsSchema>;
export const ASPECT_LABELS = {
  "9:16": "竖屏",
  "16:9": "横屏",
  "1:1": "方形",
} as const;
export const timedDefaults: TimedOptions = {
  skill: "standard",
  additional: ["continuity"],
  custom: "",
  extra: "",
  route: "standard",
  clipSec: 15,
  minSec: 60,
  maxSec: 80,
  rhythm: "standard",
  aspect: "9:16",
  lighting: true,
  camera: true,
  dynamic: false,
};

type SourceLine = {
  line: number;
  text: string;
  kind: "action" | "speech";
  speaker?: string;
};
export type SourceScene = {
  id: string;
  location: string;
  characters: string[];
  props: string[];
  lines: SourceLine[];
};
export type SourceEpisode = {
  id: string;
  title: string;
  scenes: SourceScene[];
};
const words = (max = 200) => z.string().max(max);
const stringList = z.array(words()).max(100);
export const timedShotSchema = z.object({
  pace: paceSchema.optional(),
  id: words(),
  startMs: z.number().int().nonnegative(),
  endMs: z.number().int().positive(),
  sourceLine: z.number().int().positive().optional(),
  actionRefs: z
    .array(z.object({ line: z.number().int().positive(), text: words(4000) }))
    .max(12)
    .optional(),
  locked: z.boolean().optional(),
  measuredSpeechMs: z.number().int().positive().max(600000).optional(),
  visual: words(3000),
  action: words(4000).optional(),
  shotSize: words(),
  camera: words(),
  lighting: words(),
  speaker: words().optional(),
  speakerId: identitySchema.shape.id.optional(),
  castIdentities: z.array(identitySchema).max(100).optional(),
  dialogue: words(4000).optional(),
  // P0 逐句对白。旧稿仍可使用 dialogue，导入新稿时不得把多人对白压成静默。
  dialogueLines: z.array(dialogueLineSchema).max(30).optional(),
  sound: words(600).optional(),
  continuity: words(1200).optional(),
  direction: timedDirectionSchema.optional(),
  stateBefore: directionStateSchema.optional(),
  stateAfter: directionStateSchema.optional(),
  evidenceLayers: timedEvidenceLayersSchema.optional(),
  castReferences: z
    .array(
      z.object({
        name: words(100),
        look: words(350),
        voice: words(),
        seed: z.number().int().nonnegative(),
      })
    )
    .max(30)
    .optional(),
  generation: z
    .object({
      sceneSeed: z.number().int().nonnegative(),
      requestSeconds: z.number().int().min(3).max(5),
      aspect: z.enum(["9:16", "16:9", "1:1"]),
      reference: z.enum(["assets", "previous_tail"]),
    })
    .optional(),
});
export type TimedShot = z.infer<typeof timedShotSchema>;
export type TimedDialogueLine = DialogueLine;

/** 按规则排时间时写给作者的核对提醒，不是画面内容，不能进入视频提示词。 */
export const DRAFT_NOTES = {
  light: "沿用本场光源，变光须由动作或时空变化触发",
  start: "以本场起始状态建立轴线和物件位置。",
  anchor: "空间锚点待导演稿落位，复核出入口、朝向和互相视线。",
  opening: "按原文核对在场人物及持物。",
} as const;

export function timedSpeechDelivery(
  speaker: string | undefined,
  dialogue: string | undefined,
  visible: string[],
  cast: readonly EpisodeIdentity[] = []
) {
  if (!dialogue?.trim()) return "silent";
  if (/^(?:【|\[)?(?:旁白|解说)(?:】|\])?$/u.test(speaker ?? ""))
    return "narration";
  const actor = speaker?.replace(/[（(【\[].*$/u, "").trim();
  const identity = actor && resolveIdentity(actor, cast);
  if (
    /电话|画外|旁白|听筒|免提|心声|来电人|隔门|客服|独白/iu.test(
      speaker ?? ""
    ) ||
    resolveDialogueDelivery(speaker ? speaker + "：" + dialogue : dialogue) !==
      "onscreen" ||
    (actor &&
      !(identity
        ? visible.some(
            (name) => resolveIdentity(name, cast)?.id === identity.id
          )
        : visible.includes(actor)))
  )
    return "offscreen";
  return "onscreen";
}

export function timedSpeechBudgetMs(
  shot: Pick<TimedShot, "dialogue" | "measuredSpeechMs"> & {
    dialogueLines?: TimedShot["dialogueLines"];
  },
  speed?: number
) {
  if (shot.measuredSpeechMs && (shot.dialogue || shot.dialogueLines?.length))
    return shot.measuredSpeechMs;
  if (shot.dialogueLines?.length) {
    const end = Math.max(...shot.dialogueLines.map((line) => line.endMs));
    const start = Math.min(...shot.dialogueLines.map((line) => line.startMs));
    if (end > start) return end - start;
  }
  if (!shot.dialogue) return 0;
  const punctuation = (shot.dialogue.match(/[，、,：:；;。？！?!…]/gu) ?? [])
    .length;
  const seconds = estimateSpeechSeconds(shot.dialogue);
  return (
    shot.measuredSpeechMs ??
    Math.ceil(
      (speed ? (seconds * SPEECH_RATE_PLAN) / speed : seconds) * 1000 +
        punctuation * 130
    )
  );
}

// performanceMs 只预算必须独立看完的表演，能与对白同时发生的动作不重复计时。
export function beatDurationMs(
  speechMs: number,
  performanceMs: number,
  pauseMs: number
) {
  return Math.max(1000, speechMs + performanceMs) + pauseMs;
}
export function beatSummary(board: TimedEpisode) {
  const scenes = board.scenes.map((scene, n) => {
    const shots = scene.segments.flatMap((g) => g.shots);
    const ms = shots.reduce((sum, s) => sum + s.endMs - s.startMs, 0);
    const measured = shots.filter((s) => s.measuredSpeechMs).length;
    const pair = shots.findIndex(
      (s, i) =>
        i > 0 &&
        !s.locked &&
        !shots[i - 1].locked &&
        (!s.dialogue || !shots[i - 1].dialogue) &&
        s.endMs - shots[i - 1].startMs <= board.options.clipSec * 1000
    );
    const longest = shots
      .filter((s) => s.dialogue)
      .sort((a, b) => b.dialogue!.length - a.dialogue!.length)[0];
    return {
      n: n + 1,
      ms,
      measured,
      pair,
      longest,
      purpose: scene.scenePurpose,
    };
  });
  const over = board.durationMs - board.options.maxSec * 1000;
  const under = board.options.minSec * 1000 - board.durationMs;
  const byLength = scenes.slice().sort((a, b) => b.ms - a.ms);
  const merge = byLength.find((s) => s.pair > 0);
  const talk = byLength.find((s) => s.longest);
  const solutions =
    over > 0
      ? [
          merge &&
            "可合并第" +
              merge.n +
              "场第" +
              merge.pair +
              "、" +
              (merge.pair + 1) +
              "镜，减少重复起落，保留动作节拍。",
          talk &&
            "可回剧本核对第" +
              talk.n +
              "场「" +
              talk.longest!.dialogue!.slice(0, 40) +
              "」，考虑用人物动作传达。当前台词未改。",
          !merge &&
            !talk &&
            "可缩短第" + byLength[0].n + "场的空镜停留，或延长目标时长。",
        ].filter((s): s is string => !!s)
      : [];
  return {
    scenes,
    solutions,
    delta:
      over > 0
        ? "超出目标 " + over / 1000 + " 秒"
        : under > 0
          ? "距目标还差 " + under / 1000 + " 秒"
          : "在目标范围内",
  };
}

export function assertTimedCues(
  shot: Pick<
    TimedShot,
    | "id"
    | "speaker"
    | "speakerId"
    | "castIdentities"
    | "dialogue"
    | "dialogueLines"
    | "measuredSpeechMs"
  >,
  direction: TimedDirection,
  durationMs: number,
  minimumSpeechMs = timedSpeechBudgetMs(shot, direction.speechRate)
) {
  const cast = shot.castIdentities ?? [];
  const canonical = (name: string) => resolveIdentity(name, cast)?.name ?? name;
  if (shot.dialogueLines?.length) {
    const lineIssues = inspectDialogueLines(shot.dialogueLines, {
      durationMs,
      cast,
      visible: direction.characters.map(({ name }) => name),
    });
    if (lineIssues.length)
      throw new Error(
        `${shot.id} 逐句对白核对失败：${lineIssues
          .map((item) => item.message)
          .join("；")}`
      );
  }
  if (
    shot.speakerId &&
    (!shot.dialogue ||
      resolveIdentity(shot.speaker ?? "", cast)?.id !== shot.speakerId)
  )
    throw new Error(
      `${shot.id} 的说话人编号与原署名不一致，请重新核对人物档案。`
    );
  const visible = direction.characters.map(({ name }) => canonical(name));
  const actors = direction.acting?.map(({ name }) => canonical(name)) ?? [];
  if (
    new Set(actors).size !== actors.length ||
    actors.some((name) => !visible.includes(name))
  )
    throw new Error(`${shot.id} 表演指导须对应本镜出镜角色且每人只登记一次。`);
  const audio = direction.audio;
  if (!audio) return;
  if (
    audio.delivery !==
    timedSpeechDelivery(shot.speaker, shot.dialogue, visible, cast)
  )
    throw new Error(
      `${shot.id} 声源与原稿或说话者出镜情况不一致。请核对电话、旁白和反应镜。`
    );
  const { speechStartMs: start, speechEndMs: end } = audio;
  if (start === undefined && end === undefined) return;
  if (
    audio.delivery === "silent" ||
    start === undefined ||
    end === undefined ||
    end <= start ||
    end > durationMs ||
    end - start < minimumSpeechMs ||
    end - start + direction.pauseMs > durationMs
  )
    throw new Error(
      `${shot.id} 的对白时间窗不完整、超出镜长或放不下口播和停顿，请保留原句并重排。`
    );
}
const segmentSchema = z.object({
  id: words(),
  startMs: z.number().int().nonnegative(),
  endMs: z.number().int().positive(),
  shots: z.array(timedShotSchema).min(1).max(150),
  hook: words().optional(),
  function: words().optional(),
  blocking: words(500).optional(),
});
export const timedEpisodeSchema = z.object({
  episodeId: words(),
  title: words(),
  assetSet: storyboardAssetSetZ.optional(),
  durationMs: z.number().int().positive().max(14_400_000),
  options: timedOptionsSchema,
  directorOptions: timedDirectorOptionsSchema.optional(),
  directionSkills: z
    .array(z.object({ id: z.string(), version: z.string(), label: z.string() }))
    .optional(),
  warnings: z.array(words(400)).max(150),
  scenes: z
    .array(
      z.object({
        id: words(),
        location: words(),
        characters: stringList,
        props: stringList,
        assetIds: z.array(z.string().min(1).max(160)).optional(),
        anchor: words(1500),
        opening: words(1500),
        axis: words().optional(),
        initialState: directionStateSchema.optional(),
        intentCoverage: z
          .object({
            intentHash: z.string().regex(/^[a-f0-9]{64}$/),
            shots: z
              .array(
                z.object({
                  id: words(),
                  visible: z.array(z.number().int().min(1).max(8)).max(8),
                })
              )
              .min(1)
              .max(150),
          })
          .optional(),
        propAssets: z
          .array(z.object({ name: words(), assetId: words(160) }))
          .optional(),
        timingRationale: words().optional(),
        scenePurpose: z
          .object({
            understand: words(400),
            visibleAction: words(400),
            change: words(400),
          })
          .optional(),
        reviewAfterEdit: z.boolean().optional(),
        segments: z.array(segmentSchema).min(1).max(150),
      })
    )
    .min(1)
    .max(150),
});
export type TimedEpisode = z.infer<typeof timedEpisodeSchema>;
export type TimedScene = TimedEpisode["scenes"][number];
export type TimedSegment = TimedScene["segments"][number];

function episodeNumber(value: string) {
  if (/^\d+$/.test(value)) return String(Number(value));
  const digits = "零一二三四五六七八九";
  const [tens, units] = value.split("十");
  if (units === undefined) return String(digits.indexOf(tens));
  return String(
    (tens ? digits.indexOf(tens) : 1) * 10 + (units ? digits.indexOf(units) : 0)
  );
}

// 制作核验说明单独成行。对白和动作中提到同样的字眼仍是剧本内容。
export function isProductionNote(line: string) {
  return /^(?:【(?:制作注|拍摄注)】|(?:制作注|拍摄注)(?:\s*[（(][^）)]*[）)])?\s*[：:])/u.test(
    line.trim()
  );
}

export function parseTraditionalScript(source: string): {
  episodes: SourceEpisode[];
  issues: string[];
} {
  const episodes: SourceEpisode[] = [];
  const issues: string[] = [];
  let episode: SourceEpisode | undefined;
  let scene: SourceScene | undefined;
  let inStoryboardAppendix = false;
  const openEpisode = (id: string, title: string) => {
    if (episodes.some((entry) => entry.id === id)) {
      issues.push(`重复集号 ${id}，请确认原文的章节标题。`);
      id = `${id}-${episodes.length + 1}`;
    }
    episode = { id, title, scenes: [] };
    episodes.push(episode);
    scene = undefined;
    return episode;
  };
  const openScene = (id: string, location = "") => {
    const owner = episode ?? openEpisode("1", "第一集");
    if (owner.scenes.some((entry) => entry.id === id)) {
      issues.push(`第 ${owner.id} 集重复场号 ${id}，已分开保留。`);
      id = `${id}-${owner.scenes.length + 1}`;
    }
    const next = { id, location, characters: [], props: [], lines: [] };
    owner.scenes.push(next);
    scene = next;
    return next as SourceScene;
  };
  const assetNames = (value: string) => [
    ...new Set(
      value
        .replace(/[。；;]+$/, "")
        .split(/[、，,；;]/)
        .map((name) => name.trim())
        .filter(Boolean)
    ),
  ];
  const headingPattern =
    /^(?:第\s*([\d零一二三四五六七八九十]+)\s*[集章]|(?:EP|Episode)\s*0*(\d+))(?=$|\s|[：:、.-])/i;
  const rows = source.replace(/^\ufeff/, "").split(/\r\n|\n|\r/);
  // 首个集标题前的剧名、梗概和人物表不是正文，不能单独排成一集。
  // 出现场号或动作行时说明正文已经开始，照常保留。
  const firstHeading = rows.findIndex((raw) => headingPattern.test(raw.trim()));
  const front = rows.slice(0, Math.max(0, firstHeading)).map((r) => r.trim());
  const skipFront =
    front.some(Boolean) &&
    !front.some(
      (text) =>
        text.startsWith("△") || /^(?:场\s*)?\d+[-–—]\d+(?:\s|$)/u.test(text)
    );
  if (skipFront)
    issues.push(
      `第 ${firstHeading + 1} 行“${rows[firstHeading].trim().slice(0, 20)}”之前的内容按剧名和说明处理，没有排入分镜。`
    );
  rows.forEach((raw, index) => {
    const text = raw.trim();
    if (!text || (skipFront && index < firstHeading)) return;
    const heading = text.match(headingPattern);
    if (heading) {
      openEpisode(episodeNumber(heading[1] ?? heading[2]), text);
      inStoryboardAppendix = false;
      return;
    }
    // 分镜附录只供制作参考。逐行跳过可保留真实对白和动作的原文行号。
    if (/^【(?:AI真人视频生成)?分镜提示词】$/u.test(text))
      inStoryboardAppendix = true;
    if (inStoryboardAppendix || isProductionNote(text)) return;
    // 连续写作的集首清单属于全集，不把清单当成对白或套到每一场。
    if (
      (!scene && /^(?:预计时长|出场人物|主要道具)\s*[：:]/u.test(text)) ||
      /^第\s*[\d零一二两三四五六七八九十]+\s*集完[。！!]?$/u.test(text)
    )
      return;
    const sceneHeading = text.match(/^(?:场\s*)?(\d+[-–—]\d+)(?:\s+(.+))?$/u);
    if (sceneHeading) {
      if (!episode)
        openEpisode(
          sceneHeading[1].split(/[-–—]/)[0],
          `第 ${sceneHeading[1].split(/[-–—]/)[0]} 集`
        );
      openScene(sceneHeading[1], sceneHeading[2] ?? "");
      return;
    }
    const current = scene ?? openScene(`${episode?.id ?? "1"}-1`);
    if (/^(?:出场)?(人物|角色|场景|道具)\s*[：:]/u.test(text)) {
      for (const field of text.split(
        /[。；;]\s*(?=(?:出场)?(?:人物|角色|场景|道具)\s*[：:])/u
      )) {
        const match = field.match(
          /^(?:出场)?(人物|角色|场景|道具)\s*[：:]\s*(.*)$/u
        );
        if (!match) continue;
        if (match[1] === "场景") current.location = match[2];
        else if (match[1] === "道具") current.props = assetNames(match[2]);
        else current.characters = assetNames(match[2]);
      }
      return;
    }
    const speech = text.match(/^([^：:△\n]{1,64})[：:]\s*(.+)$/);
    // 冒号前已经是一整句话时，它是叙述，不是说话人的名字。
    if (
      speech &&
      !/[。！？!?；;]|，.{6,}/u.test(speech[1].replace(/[（(【\[].*$/u, ""))
    ) {
      current.lines.push({
        line: index + 1,
        text: speech[2],
        kind: "speech",
        speaker: speech[1].trim(),
      });
      return;
    }
    current.lines.push({
      line: index + 1,
      text: text.replace(/^△\s*/, ""),
      kind: "action",
    });
    if (!text.startsWith("△") && !/^【画面骤黑】$/u.test(text))
      issues.push(`第 ${index + 1} 行按动作或场面说明保留，请核对归属。`);
  });
  for (const item of episodes) {
    if (!item.scenes.some((entry) => entry.lines.length))
      issues.push(`${item.title}没有可拍内容。`);
    for (const entry of item.scenes.filter((value) => !value.location))
      issues.push(`${entry.id} 缺少明确地点。`);
  }
  if (!episodes.length) issues.push("没有可导入的剧本内容。");
  return { episodes, issues };
}

const interactiveSchema = z.object({
  start: words(),
  nodes: z
    .array(
      z.object({
        id: z.string().min(1).max(80),
        script: z.string().min(1).max(60000),
        choices: z
          .array(
            z.object({
              text: words(),
              target: words(),
              condition: words(800).optional(),
            })
          )
          .max(30)
          .default([]),
      })
    )
    .min(1)
    .max(100),
});
export function parseInteractiveScript(source: string) {
  const graph = interactiveSchema.parse(JSON.parse(source));
  const issues: string[] = [];
  const visited = new Set<string>();
  const active = new Set<string>();
  const nodes = new Map(graph.nodes.map((node) => [node.id, node]));
  if (nodes.size !== graph.nodes.length)
    throw new Error("互动剧本存在重复节点 ID");
  const walk = (id: string) => {
    if (active.has(id)) {
      issues.push(`互动路径存在循环 ${id}，路径时长待定。`);
      return;
    }
    if (visited.has(id) || !nodes.has(id)) return;
    visited.add(id);
    active.add(id);
    for (const choice of nodes.get(id)!.choices) walk(choice.target);
    active.delete(id);
  };
  walk(graph.start);
  if (!nodes.has(graph.start)) issues.push(`入口节点 ${graph.start} 不存在。`);
  const episodes = graph.nodes.map((node) => {
    for (const choice of node.choices)
      if (!nodes.has(choice.target))
        issues.push(`${node.id} 指向未知节点 ${choice.target}。`);
    if (!visited.has(node.id)) issues.push(`节点 ${node.id} 从入口不可达。`);
    const parsed = parseTraditionalScript(node.script);
    issues.push(...parsed.issues.map((issue) => `${node.id} · ${issue}`));
    return {
      id: node.id,
      title: `节点 ${node.id}`,
      scenes: parsed.episodes.flatMap((episode) =>
        episode.scenes.map((scene) => ({
          ...scene,
          id: `${node.id}/${scene.id}`,
        }))
      ),
    };
  });
  return {
    episodes,
    issues,
    choices: Object.fromEntries(
      graph.nodes.map((node) => [node.id, node.choices])
    ),
  };
}

function speechParts(
  text: string,
  cap: number,
  directorCuts = false
): string[] {
  const limit = directorCuts ? Math.min(cap, 4500) : cap;
  const fits = (value: string) =>
    estimateSpeechSeconds(value) * 1000 + 900 <= limit &&
    (!directorCuts ||
      Array.from(value.replace(/[\s\p{P}]/gu, "")).length <= 25);
  if (fits(text)) return [text];
  const clauses = text.match(
    /[^，。；、！？…,.!?;]+[，。；、！？…,.!?;]*|[，。；、！？…,.!?;]+/g
  ) ?? [text];
  const pieces = directorCuts
    ? clauses.flatMap((clause) => {
        if (fits(clause)) return [clause];
        const pieces: string[] = [];
        let current = "";
        for (const character of clause) {
          if (current && !fits(current + character)) {
            pieces.push(current);
            current = "";
          }
          current += character;
        }
        if (current) pieces.push(current);
        return pieces;
      })
    : clauses;
  const parts: string[] = [];
  let previous = "";
  for (const clause of pieces) {
    if (previous && !fits(previous + clause)) {
      parts.push(previous);
      previous = "";
    }
    previous += clause;
  }
  if (previous) parts.push(previous);
  return parts;
}

function visualActionParts(text: string): string[] {
  return (
    text.match(/[^。！？]+[。！？]*[”’」』"]?|[。！？]+[”’」』"]?/g) ?? [text]
  );
}

export function timedDurationWarning(
  durationMs: number,
  { minSec, maxSec }: Pick<TimedOptions, "minSec" | "maxSec">
) {
  if (durationMs > maxSec * 1000)
    return `分镜估时 ${durationMs / 1000} 秒，超出目标上限 ${(durationMs - maxSec * 1000) / 1000} 秒。`;
  if (durationMs < minSec * 1000)
    return `分镜估时 ${durationMs / 1000} 秒，比目标下限少 ${(minSec * 1000 - durationMs) / 1000} 秒。`;
  return undefined;
}

export function isTimedDurationWarning(message: string) {
  return /^(分镜估时 |本章长于目标上限|本章短于目标下限|原文节拍长于|当前节拍短于)/.test(
    message
  );
}

function planShotParts(
  scenes: SourceScene[],
  options: TimedOptions,
  fitDuration: boolean,
  directorCuts: boolean
) {
  const cap = options.clipSec * 1000;
  const hold =
    options.rhythm === "hold" || options.route === "cinematic"
      ? 700
      : options.rhythm === "quick"
        ? 250
        : 450;
  const plans = scenes.map((scene) =>
    scene.lines.flatMap((line) => {
      const spoken = line.kind === "speech";
      const parts = spoken
        ? speechParts(line.text, cap, directorCuts)
        : visualActionParts(line.text);
      return parts.map((part) => {
        const punctuation = (part.match(/[，、,：:；;。？！?!…]/g) ?? [])
          .length;
        const baseMs = spoken
          ? estimateSpeechSeconds(part) * 1000 + punctuation * 130
          : 2500 + Array.from(part).length * 50;
        const duration = (pause: number) =>
          Math.min(
            cap,
            Math.max(2000, Math.ceil((baseMs + pause) / 100) * 100)
          );
        return {
          line,
          part,
          spoken,
          duration: duration(
            !spoken && options.dynamic && hold === 450 ? 250 : hold
          ),
          shortest: duration(250),
          longest: duration(700),
          speechOverCap: spoken && baseMs + hold > cap,
        };
      });
    })
  );
  if (!fitDuration) return plans;

  const shots = plans.flat();
  const preferred = shots.reduce((total, shot) => total + shot.duration, 0);
  const target = Math.min(
    options.maxSec * 1000,
    Math.max(options.minSec * 1000, preferred)
  );
  if (target === preferred) return plans;

  const shortening = target < preferred;
  const flex = shots.map((shot) =>
    shortening ? shot.duration - shot.shortest : shot.longest - shot.duration
  );
  const totalFlex = flex.reduce((total, available) => total + available, 0);
  if (!totalFlex) return plans;

  // 按镜头的可用停顿占比分配，累计取整使 100ms 时间码的总和精确命中可达目标。
  const fraction = Math.min(1, Math.abs(target - preferred) / totalFlex);
  let used = 0;
  let adjusted = 0;
  shots.forEach((shot, index) => {
    used += flex[index];
    const nextAdjustment = Math.round((used * fraction) / 100) * 100;
    shot.duration += (shortening ? -1 : 1) * (nextAdjustment - adjusted);
    adjusted = nextAdjustment;
  });
  return plans;
}

export function buildTimedEpisode(
  episode: SourceEpisode,
  options: TimedOptions,
  assetSet?: AssetSet,
  { fitDuration = true, directorCuts = false } = {}
): TimedEpisode {
  timedOptionsSchema.parse(options);
  const warnings = new Set<string>();
  const cap = options.clipSec * 1000;
  const sourceScenes = episode.scenes.filter((scene) => scene.lines.length);
  const shotParts = planShotParts(
    sourceScenes,
    options,
    fitDuration,
    directorCuts
  );
  let cursor = 0;
  const scenes = sourceScenes.map((scene, sceneIndex) => {
    const segments: TimedSegment[] = [];
    const speakers = scene.lines.flatMap((line) =>
      line.speaker && !/旁白|口播|OS|VO/u.test(line.speaker)
        ? [line.speaker.replace(/[（(].*$/, "")]
        : []
    );
    const characters = [...new Set([...scene.characters, ...speakers])];
    let open: TimedSegment | undefined;
    let shotIndex = 0;
    let lastAction = "";
    let previousSpeaker = "";
    for (const { line, part, spoken, duration, speechOverCap } of shotParts[
      sceneIndex
    ]) {
      if (speechOverCap)
        warnings.add(
          `${scene.id} 第 ${line.line} 行对白超出段长，确认断句或外置声轨。`
        );
      if (!open || cursor + duration - open.startMs > cap) {
        open = {
          id: `${scene.id}/G${segments.length + 1}`,
          startMs: cursor,
          endMs: cursor,
          shots: [],
        };
        segments.push(open);
      }
      const offscreen =
        spoken && /电话|画外|旁白|OS|VO/iu.test(line.speaker ?? "");
      const actor = line.speaker?.replace(/[（(].*$/u, "").trim();
      const changeSpeaker = spoken && actor !== previousSpeaker;
      const shotSize = spoken
        ? offscreen
          ? "听者近景"
          : changeSpeaker
            ? "中近景"
            : "近景"
        : shotIndex
          ? "中景 / 按动作取景"
          : "场景建立";
      const framing =
        options.aspect === "9:16"
          ? "竖屏，人物居中，下方给字幕留空"
          : options.aspect === "1:1"
            ? "方形画面，人物居中，下方给字幕留空"
            : "横屏，看得清人物之间的位置";
      const focus =
        options.skill === "commerce_story"
          ? "商品与操作区域可读"
          : options.skill === "motion_comic"
            ? "动作轮廓与关键姿态清晰"
            : options.route === "family_business"
              ? "对话关系与权责道具可读"
              : framing;
      const others = characters.filter((name) => name !== actor);
      const listener =
        others.length === 1
          ? others[0]
          : others.find((name) => name === previousSpeaker);
      const visual = spoken
        ? `${offscreen ? "画面给正在听的人，说话的人不出现" : `${actor}${listener ? `对${listener}` : ""}说话，看清表情和口型`}。${focus}。`
        : part;
      open.shots.push({
        id: `${scene.id}/S${++shotIndex}`,
        startMs: cursor,
        endMs: cursor + duration,
        sourceLine: line.line,
        visual,
        shotSize,
        camera:
          options.camera && !spoken
            ? options.dynamic
              ? "tracking"
              : "static"
            : "static",
        lighting: options.lighting ? DRAFT_NOTES.light : BASE_LIGHT,
        ...(spoken
          ? {
              speaker: line.speaker,
              dialogue: part,
              sound: offscreen ? "独立画外声轨" : "对白独立声轨",
            }
          : { action: part, sound: "保留与可见动作匹配的环境声与动作声" }),
        continuity: lastAction
          ? `承接上一动作：${lastAction.slice(0, 250)}`
          : DRAFT_NOTES.start,
      });
      cursor += duration;
      open.endMs = cursor;
      if (!spoken) lastAction = part;
      if (spoken) previousSpeaker = actor ?? "";
    }
    return {
      id: scene.id,
      location: scene.location || "地点待核对",
      characters,
      props: scene.props,
      ...(assetSet
        ? {
            assetIds: matchStoryboardAssets(
              assetSet,
              { location: scene.location, characters, props: scene.props },
              scene.lines
                .filter((line) => line.kind === "action")
                .map((line) => line.text)
                .join("\n")
            ).map(({ assetId }) => assetId),
          }
        : {}),
      anchor: DRAFT_NOTES.anchor,
      opening:
        scene.lines
          .find((line) => line.kind === "action")
          ?.text.slice(0, 1500) ?? DRAFT_NOTES.opening,
      segments:
        options.skill === "seedance_15"
          ? segments
          : segmentShots(
              scene.id,
              segments.flatMap((s) => s.shots),
              options.clipSec
            ),
    };
  });
  if (!scenes.length) throw new Error(`${episode.title}没有可拍内容`);
  const durationWarning = timedDurationWarning(cursor, options);
  if (durationWarning) warnings.add(durationWarning);
  return {
    episodeId: episode.id,
    title: episode.title,
    ...(assetSet ? { assetSet: { id: assetSet.id, name: assetSet.name } } : {}),
    durationMs: cursor,
    options,
    scenes,
    warnings: [...warnings],
  };
}

export function assertBoardTiming(board: TimedEpisode) {
  let cursor = 0;
  const sceneIds = new Set<string>();
  const shotIds = new Set<string>();
  for (const scene of board.scenes) {
    if (sceneIds.has(scene.id)) throw new Error(`重复场次 ${scene.id}`);
    sceneIds.add(scene.id);
    const segmentIds = new Set<string>();
    for (const segment of scene.segments) {
      if (segmentIds.has(segment.id))
        throw new Error(`重复生成段 ${segment.id}`);
      segmentIds.add(segment.id);
      if (
        segment.startMs !== cursor ||
        segment.endMs - segment.startMs > board.options.clipSec * 1000
      )
        throw new Error(`${segment.id} 时间码或段长无效`);
      for (const shot of segment.shots) {
        if (shotIds.has(shot.id)) throw new Error(`重复镜头 ${shot.id}`);
        shotIds.add(shot.id);
        if (shot.startMs !== cursor || shot.endMs <= shot.startMs)
          throw new Error(`${shot.id} 时间码间断、重叠或倒序`);
        if (shot.direction)
          assertTimedCues(shot, shot.direction, shot.endMs - shot.startMs);
        cursor = shot.endMs;
      }
      if (segment.endMs !== cursor)
        throw new Error(`${segment.id} 时间合计不匹配`);
    }
  }
  if (board.durationMs !== cursor) throw new Error("章节总时长与镜头不匹配");
}

function splitCsv(raw: string): string[][] {
  const rows: string[][] = [[]];
  let field = "";
  let quoted = false;
  for (let index = 0; index < raw.length; index++) {
    const char = raw[index];
    if (char === '"') {
      if (quoted && raw[index + 1] === '"') {
        field += '"';
        index++;
      } else if (quoted || !field) quoted = !quoted;
      else field += char;
    } else if (!quoted && (char === "," || char === "\n" || char === "\r")) {
      rows.at(-1)!.push(field.trim());
      field = "";
      if (char !== ",") {
        if (char === "\r" && raw[index + 1] === "\n") index++;
        rows.push([]);
      }
    } else field += char;
  }
  if (quoted) throw new Error("CSV 存在未结束的引号");
  rows.at(-1)!.push(field.trim());
  return rows.filter((row) => row.some(Boolean));
}

function csvTime(text: string) {
  if (!/^\d+(?:\.\d{1,3})?$/.test(text))
    throw new Error("分镜表时间须为以秒计的非负数字");
  return Math.round(Number(text) * 1000);
}

const csvCell = (value: string | number) =>
  /[",\n\r]/.test(String(value))
    ? `"${String(value).replace(/"/g, '""')}"`
    : String(value);
/** 开头的标记让 Excel 按中文读取。 */
const csvText = (rows: Array<Array<string | number>>) =>
  `\ufeff${rows.map((row) => row.map(csvCell).join(",")).join("\r\n")}\r\n`;

/** 分镜表格，列名和上传时认的一致，改完可以再传回来。 */
export function boardTableCsv(boards: TimedEpisode[]) {
  return csvText([
    [
      "集",
      "场次",
      "场景",
      "开始",
      "结束",
      "景别",
      "运镜",
      "光线",
      "画面",
      "说话人",
      "台词",
    ],
    ...boards.flatMap((board) =>
      board.scenes.flatMap((scene) =>
        scene.segments.flatMap(({ shots }) =>
          shots.map((shot) => [
            board.episodeId,
            scene.id,
            scene.location,
            shot.startMs / 1000,
            shot.endMs / 1000,
            shot.shotSize ?? "",
            shot.camera === "static" ? "固定机位" : (shot.camera ?? ""),
            shot.lighting ?? "",
            shot.visual,
            shot.dialogue ? (shot.speaker ?? "") : "",
            shot.dialogue ?? "",
          ])
        )
      )
    ),
  ]);
}

/** 要准备的人物、场景、道具和声音，一行一样。 */
export function timedAssetsCsv(boards: TimedEpisode[]) {
  return csvText([
    ["类型", "名称", "出现在哪几场"],
    ...exportTimedAssets(boards).map(({ kind, name, scenes }) => [
      kind,
      name,
      scenes.join("、"),
    ]),
  ]);
}

export function parseBoardTable(raw: string): TimedEpisode[] {
  raw = raw.trim();
  if (/^[\[{]/.test(raw)) {
    const data = JSON.parse(raw);
    const boards = z
      .array(timedEpisodeSchema)
      .min(1)
      .max(100)
      .parse(Array.isArray(data) ? data : data.boards);
    if (new Set(boards.map((entry) => entry.episodeId)).size !== boards.length)
      throw new Error("分镜表包含重复集号");
    boards.forEach(assertBoardTiming);
    return boards;
  }
  const [header, ...rows] = splitCsv(raw);
  const required = ["集", "场次", "场景", "开始", "结束", "画面"];
  if (!header || !rows.length || required.some((key) => !header.includes(key)))
    throw new Error(`CSV 请提供 ${required.join("、")} 列`);
  const episodes = new Map<string, TimedEpisode>();
  for (const row of rows) {
    const field = (name: string) => row[header.indexOf(name)] ?? "";
    const episodeId = field("集"),
      sceneId = field("场次"),
      location = field("场景");
    const startMs = csvTime(field("开始")),
      endMs = csvTime(field("结束"));
    const visual = field("画面"),
      speaker = field("说话人"),
      dialogue = field("台词");
    if (!episodeId || !sceneId || !location || !visual)
      throw new Error("CSV 存在空集号、场号、场景或画面");
    const board = episodes.get(episodeId) ?? {
      episodeId,
      title: `第 ${episodeId} 集`,
      durationMs: 0,
      options: { ...timedDefaults, clipSec: 30 as const },
      warnings: ["导入表未绑定原稿，反向结果为整理稿。"],
      scenes: [],
    };
    episodes.set(episodeId, board);
    let scene = board.scenes.at(-1);
    if (scene?.id !== sceneId) {
      scene = {
        id: sceneId,
        location,
        characters: [],
        props: [],
        anchor: "导入表未指定",
        opening: visual,
        segments: [],
      };
      board.scenes.push(scene);
    }
    const id = `${sceneId}/S${scene.segments.length + 1}`;
    const shot = {
      id,
      startMs,
      endMs,
      visual,
      shotSize: field("景别"),
      camera: field("运镜"),
      lighting: field("光线"),
      action: visual,
      ...(dialogue ? { speaker: speaker || "说话人待核对", dialogue } : {}),
    };
    scene.segments.push({
      id: `${sceneId}/G${scene.segments.length + 1}`,
      startMs,
      endMs,
      shots: [shot],
    });
    board.durationMs = endMs;
  }
  const boards = z
    .array(timedEpisodeSchema)
    .max(100)
    .parse([...episodes.values()]);
  boards.forEach(assertBoardTiming);
  return boards;
}

export function planFromStoryboard(
  board: TimedEpisode,
  source?: SourceEpisode
): string {
  if (source)
    return [
      source.title,
      ...source.scenes.map((scene) =>
        [
          scene.id,
          `场景：${scene.location || "待核对"}`,
          `人物：${scene.characters.join("、")}`,
          `道具：${scene.props.join("、")}`,
          ...scene.lines.map((line) =>
            line.kind === "speech"
              ? `${line.speaker}：${line.text}`
              : `△${line.text}`
          ),
        ].join("\n")
      ),
    ].join("\n\n");
  return [
    board.title,
    ...board.scenes.map((scene) =>
      [
        scene.id,
        `场景：${scene.location}`,
        `人物：${scene.characters.join("、")}`,
        `道具：${scene.props.join("、")}`,
        ...scene.segments.flatMap((segment) =>
          segment.shots.flatMap((shot) =>
            [
              shot.action || (!shot.dialogue && shot.visual)
                ? `△${shot.action || shot.visual}`
                : "",
              shot.dialogue
                ? `${shot.speaker || "说话人待核对"}：${shot.dialogue}`
                : "",
            ].filter(Boolean)
          )
        ),
      ].join("\n")
    ),
  ].join("\n\n");
}

/** 给作者看的时长，例如“1 分 20 秒”。 */
export function spokenTime(ms: number) {
  const total = Math.round(ms / 1000);
  const rest = total % 60;
  return total < 60
    ? `${total} 秒`
    : `${Math.floor(total / 60)} 分${rest ? ` ${rest} 秒` : "钟"}`;
}

export function storyboardTime(ms: number) {
  const minutes = Math.floor(ms / 60000);
  const seconds = ((ms % 60000) / 1000).toFixed(3).replace(/\.?0+$/, "");
  return `${String(minutes).padStart(2, "0")}:${Number(seconds) < 10 ? "0" : ""}${seconds || "0"}`;
}

export function timedShotDirectionVisual(shot: TimedShot) {
  const direction = shot.direction;
  if (!direction) return shot.visual;
  const framing = direction.characters
    .map(({ name, framing }) => `${name} ${framing}`)
    .join("，");
  // 只投射本镜可见的状态。旧分镜继续使用原有描述，避免改变历史制作副本的校验值。
  const cues = formatTimedDirectionCues(direction);
  const boundary = (state: TimedShot["stateBefore"]) => {
    if (!state) return "";
    return [
      ...state.characters
        .filter((actor) =>
          direction.characters.some((c) => c.name === actor.name)
        )
        .map((actor) => `${actor.name} ${actorPlacement(actor)}`),
      ...state.props
        .filter((prop) => direction.props.includes(prop.name))
        .map((prop) => `${prop.name} ${propPlacement(prop)}`),
    ].join("。");
  };
  const before = cues && boundary(shot.stateBefore);
  const after = cues && boundary(shot.stateAfter);
  return [
    shot.visual,
    `机位 ${direction.cameraPosition}。焦点 ${direction.focus}。`,
    framing && `构图 ${framing}。`,
    ...(shot.castReferences ?? []).map(
      ({ name, look }) => `${name}外观 ${look}。`
    ),
    shot.stateBefore &&
      `空间与陈设 ${shot.stateBefore.background}。光源 ${shot.stateBefore.light}。`,
    before && `入镜 ${before}。`,
    after && before !== after && `镜末 ${after}。`,
    ...(before ? [] : (shot.stateBefore?.props ?? []))
      .filter(({ name }) => direction.props.includes(name))
      .map(
        ({ name, position, state, holder }) =>
          `${name} ${position}，${state}${holder ? `，由${holder}持有` : ""}。`
      ),
    direction.motion && `运镜幅度 ${direction.motion}。`,
    cues,
    timedEvidenceSpace(shot.evidenceLayers),
    shot.generation &&
      "避免人体变形、多手多脚、面部扭曲、文字水印、鱼眼和血腥。",
  ]
    .filter(Boolean)
    .join("\n");
}

export function timedEvidenceManifest(boards: TimedEpisode[]) {
  return boards.flatMap((board) =>
    board.scenes.flatMap((scene) =>
      scene.segments.flatMap((segment) =>
        segment.shots.flatMap((shot) =>
          (shot.evidenceLayers ?? []).map((layer) => ({
            ...layer,
            episodeId: board.episodeId,
            sceneId: scene.id,
            segmentId: segment.id,
            shotId: shot.id,
            episodeStartMs: shot.startMs + layer.startMs,
            episodeEndMs: shot.startMs + layer.endMs,
          }))
        )
      )
    )
  );
}

export function timedEpisodeText(board: TimedEpisode) {
  const line = (shot: TimedShot) =>
    [
      `${storyboardTime(shot.startMs)}–${storyboardTime(shot.endMs)}  ${shot.id}${shot.sourceLine ? ` · 原文第 ${shot.sourceLine} 行` : ""}`,
      [
        shot.shotSize,
        shot.camera === "static" ? "固定机位" : shot.camera,
        shot.lighting,
      ]
        .filter(Boolean)
        .join(" · "),
      timedShotDirectionVisual(shot),
      shot.direction &&
        `导演意图 ${shot.direction.intent} · 景别理由 ${shot.direction.framingReason}\n主体动作 ${shot.direction.performance}`,
      ...(shot.evidenceLayers ?? []).map(
        (layer) =>
          `证据文字图层 · ${layer.prop} · ${layer.assetId} · 镜内 ${layer.startMs}–${layer.endMs}ms · 原文第 ${layer.sourceLine} 行\n${layer.text}`
      ),
      shot.generation &&
        `生成建议 ${shot.generation.aspect} · ${shot.generation.requestSeconds}s · 场景种子 ${shot.generation.sceneSeed} · ${shot.generation.reference === "previous_tail" ? "上镜尾帧" : "本镜参考资产"}`,
      ...(shot.castReferences ?? []).map(
        ({ name, voice, seed }) => `${name}音色 ${voice} · 角色种子 ${seed}`
      ),
      shot.dialogue ? `${shot.speaker}：${shot.dialogue}` : "",
      shot.sound ? `声音 ${shot.sound}` : "",
      shot.continuity ? `连戏 ${shot.continuity}` : "",
    ]
      .filter(Boolean)
      .join("\n");
  return [
    `${board.title} · ${board.durationMs / 1000}s`,
    ...board.warnings,
    ...board.scenes.map((scene) =>
      [
        scene.id + "  " + scene.location,
        `人物 ${scene.characters.join("、")}`,
        `道具 ${scene.props.join("、")}`,
        `空间锚点 ${scene.anchor}`,
        `初始状态 ${scene.opening}`,
        ...(scene.axis ? [`空间轴线 ${scene.axis}`] : []),
        ...(scene.timingRationale ? [`场次预算 ${scene.timingRationale}`] : []),
        ...scene.segments.map((segment) =>
          [
            `${segment.id} · 生成段 ${(segment.endMs - segment.startMs) / 1000}s · ${storyboardTime(segment.startMs)}–${storyboardTime(segment.endMs)}`,
            ...[segment.hook, segment.function, segment.blocking].filter(
              Boolean
            ),
            ...segment.shots.map(line),
          ].join("\n\n")
        ),
      ].join("\n\n")
    ),
  ].join("\n\n");
}

export function exportTimedAssets(boards: TimedEpisode[]) {
  const assets = new Map<
    string,
    { kind: string; name: string; scenes: string[]; status: "待绑定" }
  >();
  for (const board of boards)
    for (const scene of board.scenes) {
      const add = (kind: string, name: string) => {
        const key = `${kind}/${name}`;
        const entry = assets.get(key) ?? {
          kind,
          name,
          scenes: [],
          status: "待绑定" as const,
        };
        if (!entry.scenes.includes(scene.id)) entry.scenes.push(scene.id);
        assets.set(key, entry);
      };
      if (scene.location !== "地点待核对") add("场景", scene.location);
      scene.characters.forEach((name) => add("人物", name));
      scene.props.forEach((name) => add("道具", name));
      for (const shot of scene.segments.flatMap((segment) => segment.shots))
        if (shot.speaker && shot.dialogue)
          add("音色", shot.speaker.replace(/[（(].*$/, ""));
    }
  return [...assets.values()];
}

export function searchTimedStoryboard(
  episodes: SourceEpisode[],
  boards: TimedEpisode[],
  query: string
) {
  const term = query.trim().toLocaleLowerCase();
  if (!term) return [];
  const has = (text: string) => text.toLocaleLowerCase().includes(term);
  const found = episodes.flatMap((episode) =>
    episode.scenes.flatMap((scene) =>
      scene.lines
        .filter((line) => has(`${line.speaker ?? ""}${line.text}`))
        .map((line) => ({
          episodeId: episode.id,
          sceneId: scene.id,
          kind: "原文",
          text: line.text,
          id: `line-${line.line}`,
        }))
    )
  );
  for (const board of boards)
    for (const scene of board.scenes)
      for (const segment of scene.segments)
        for (const shot of segment.shots) {
          if (
            has(
              `${scene.location} ${shot.speaker ?? ""} ${shot.dialogue ?? ""} ${shot.visual}`
            )
          )
            found.push({
              episodeId: board.episodeId,
              sceneId: scene.id,
              kind: "镜头",
              text: shot.dialogue ?? shot.visual,
              id: shot.id,
            });
        }
  return found.slice(0, 100);
}

export const storyboardMode = z.enum(["script", "interactive", "table"]);
export type StoryboardMode = z.infer<typeof storyboardMode>;
export const timedDocumentSchema = z.object({
  directionSkills: z
    .array(z.object({ id: z.string(), version: z.string(), label: z.string() }))
    .optional(),
  mode: storyboardMode,
  source: z
    .string()
    .max(TIMED_SOURCE_LIMIT)
    .refine((source) => !source.includes("\0")),
  filename: z.string().max(200),
  screenplay: z
    .object({
      workspaceId: z.string().regex(/^[a-z0-9_-]{1,100}$/i),
      unitKey: z.string().min(1).max(160),
      revisionId: z.string().regex(/^[a-z0-9_-]{1,100}$/i),
      revisionNumber: z.number().int().positive(),
      production: z
        .object({
          contentHash: z.string().max(128),
          dependenciesHash: z.string().max(128),
          requirementsRevisionId: z.string().max(128).nullable(),
          planRevisionId: z.string().max(128).nullable(),
          storyboardSourceHash: z.string().regex(/^[a-f0-9]{64}$/),
        })
        .optional(),
      style: z.string().max(100),
      configId: z.string().max(128),
      modelId: z.string().max(200),
    })
    .optional(),
  sourceBasis: z
    .string()
    .regex(/^[a-f0-9]{64}$/)
    .optional(),
  // 候选采用后才写入的 Muse 执行层，保留在同一分镜版本中供并排核对和制作读取。
  museExecution: z.array(z.any()).max(150).optional(),
  revisionCandidateId: z.string().max(160).optional(),
  assetSet: storyboardAssetSetZ.optional(),
  options: timedOptionsSchema,
  boards: z.array(timedEpisodeSchema).max(100),
});
export type TimedDocument = z.infer<typeof timedDocumentSchema>;
export const emptyTimedDocument: TimedDocument = {
  mode: "script",
  source: "",
  filename: "",
  options: timedDefaults,
  boards: [],
};

export function storyboardSource(document: TimedDocument) {
  if (document.mode === "table")
    return {
      episodes: [] as SourceEpisode[],
      issues: document.boards.length ? ["导入表未校验原稿来源。"] : [],
      choices: {} as ReturnType<typeof parseInteractiveScript>["choices"],
    };
  if (!document.source.trim()) return { episodes: [], issues: [], choices: {} };
  if (document.mode === "interactive")
    return parseInteractiveScript(document.source);
  return { ...parseTraditionalScript(document.source), choices: {} };
}

export function validateStoryboardDocument(document: TimedDocument) {
  const ids = new Set<string>();
  const sources = new Map(
    storyboardSource(document).episodes.map((episode) => [episode.id, episode])
  );
  for (const board of document.boards) {
    assertBoardTiming(board);
    if (ids.has(board.episodeId)) throw new Error("存在重复集号");
    ids.add(board.episodeId);
    if (document.mode === "table") continue;
    const episode = sources.get(board.episodeId);
    if (!episode) throw new Error(`${board.title}缺少对应原稿`);
    const sourceScenes = episode.scenes.filter((scene) => scene.lines.length);
    if (
      board.scenes.length !== sourceScenes.length ||
      board.scenes.some((scene, index) => scene.id !== sourceScenes[index].id)
    )
      throw new Error(`${board.title} 的场次或原文顺序有变化`);
    for (const [index, sourceScene] of sourceScenes.entries()) {
      const scene = board.scenes[index];
      const shots = scene.segments.flatMap((segment) => segment.shots);
      const known = new Map(sourceScene.lines.map((line) => [line.line, line]));
      let precedingLine = 0;
      for (const shot of shots) {
        if (
          shot.dialogue &&
          (!shot.sourceLine || known.get(shot.sourceLine)?.kind !== "speech")
        )
          throw new Error(`${shot.id} 没有可核对的对白来源`);
        const refs = [
          shot.sourceLine,
          ...(shot.actionRefs?.map(({ line }) => line) ?? []),
        ].filter((line): line is number => line !== undefined);
        if (refs.some((line) => !known.has(line)))
          throw new Error(`${shot.id} 的原文定位无效`);
        for (const layer of shot.evidenceLayers ?? []) {
          if (
            !known.get(layer.sourceLine)?.text.includes(layer.text) ||
            !refs.includes(layer.sourceLine) ||
            !shot.direction?.props.includes(layer.prop) ||
            !scene.propAssets?.some(
              ({ name, assetId }) =>
                name === layer.prop && assetId === layer.assetId
            ) ||
            shot.visual.includes(layer.text)
          )
            throw new Error(`${shot.id} 的证据文字、原文定位或道具绑定不一致`);
        }
        if (shot.sourceLine !== undefined) {
          if (shot.sourceLine < precedingLine)
            throw new Error(`${shot.id} 的事件顺序有变化`);
          precedingLine = shot.sourceLine;
        }
      }
      for (const source of sourceScene.lines) {
        const matching = shots.filter(
          (shot) => shot.sourceLine === source.line
        );
        const references = shots.flatMap(
          (shot) =>
            shot.actionRefs?.filter((ref) => ref.line === source.line) ?? []
        );
        const projected = matching
          .map((shot) =>
            source.kind === "speech"
              ? shot.speaker === source.speaker
                ? shot.dialogue
                : ""
              : shot.action
          )
          .join("");
        const covered =
          source.kind === "action" && references.length
            ? references.every((ref) => ref.text === source.text)
            : matching.length > 0 && projected === source.text;
        if (!covered)
          throw new Error(`${sourceScene.id} 第 ${source.line} 行与原文不一致`);
      }
    }
  }
}
