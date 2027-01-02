import { z } from "zod";
import { moveNames, poseNames } from "@/lib/director-stage-schema";
import { LOOK_KINDS } from "@/lib/assets/looks";
import type { CreationReceipt } from "@/lib/creation-conversation";

/** undone 表示这一步没做成，连着做几步时后面的不再做。 */
export type PageActionReceipt = CreationReceipt & { undone?: true };

export type PageActionContext = {
  userId: string;
  workspaceId: string;
  /** 作者本轮的原话。删除等不能撤回的操作只认原话。 */
  message: string;
  /** 作者正开着哪一集、哪一段。没说第几集时按它来。 */
  page?: {
    episode?: number;
    /** 视频页的第几段。 */
    clip?: number;
    /** 剪辑里从头数的第几段。 */
    cut?: number;
  };
  /** 在哪段对话里说的。拍完以后导演回到这里说结果。 */
  conversation?: { thread: string; sessionId?: string; runId: string };
  /** 前面几步改到哪了，显示给作者看。 */
  progress?: (activity: string) => Promise<void>;
};

/** 一个页面功能交给创作 Agent 用时的说明。界面和 Agent 调用同一个服务。 */
export type PageAction<S extends z.ZodObject = z.ZodObject> = {
  /** 作者怎么说时用它。 */
  when: string;
  /** 要从作者原话里取什么。 */
  needs: string;
  cost: "不花积分" | "用一次文字模型" | "用作者自己的文字模型";
  /** 只读的操作，作者在讨论时也能用。 */
  readOnly?: true;
  input: S;
  run: (
    context: PageActionContext,
    input: z.output<S>
  ) => Promise<PageActionReceipt>;
};

export const pageAction = <S extends z.ZodObject>(action: PageAction<S>) =>
  action as unknown as PageAction;

/** 写进导演提示词的工具说明。 */
export function describePageActions(actions: Record<string, PageAction>) {
  return Object.entries(actions)
    .map(
      ([name, action]) =>
        `${name}：${action.when}填 ${action.needs}。${action.cost}。`
    )
    .join("\n");
}

const text = z.string().trim().min(1);
const episode = z.number().int().min(1).max(300);

/** 参数形状单独列出，模型输出先过这一关，再交给服务。 */
export const screenplayActionInputs = {
  edit_story: z
    .object({
      title: text.max(60).optional(),
      protagonist: text.max(2000).optional(),
      goal: text.max(2000).optional(),
      obstacle: text.max(2000).optional(),
      ending: text.max(2000).optional(),
      idea: text.max(20000).optional(),
      must: text.max(5000).optional(),
    })
    .strict(),
  edit_settings: z
    .object({
      episodeCount: episode.optional(),
      episodeSeconds: z.number().int().min(10).max(7200).optional(),
      style: text.max(40).optional(),
      aspectRatio: z.enum(["9:16", "16:9", "1:1"]).optional(),
      addTags: z.array(text.max(60)).min(1).max(12).optional(),
      removeTags: z.array(text.max(60)).min(1).max(12).optional(),
      author: text.max(80).optional(),
      writingAgent: text.max(40).optional(),
    })
    .strict(),
  write_from_story: z.object({}).strict(),
  check_script: z.object({ episode: episode.optional() }).strict(),
  confirm_script: z.object({ episode: episode.optional() }).strict(),
  restore_script: z
    .object({
      episode: episode.optional(),
      version: z.number().int().positive().optional(),
    })
    .strict(),
  download_script: z
    .object({
      episode: episode.optional(),
      content: z.enum(["script", "skeleton", "plan"]).optional(),
      format: z.enum(["docx", "txt", "json"]).optional(),
    })
    .strict(),
  add_writing_calls: z.object({}).strict(),
  open_page_tool: z
    .object({
      tool: z.enum(["references", "authors", "skills", "model", "skeletons"]),
    })
    .strict(),
  delete_script: z.object({}).strict(),
};

const shotAt = {
  episode: episode.optional(),
  scene: z.number().int().min(1).max(150),
  shot: z.number().int().min(1).max(500),
};
export const storyboardActionInputs = {
  storyboard_settings: z
    .object({
      episode: episode.optional(),
      aspect: z.enum(["9:16", "16:9", "1:1"]).optional(),
      clipSeconds: z.number().int().min(1).max(60).optional(),
      minSeconds: z.number().int().min(1).max(600).optional(),
      maxSeconds: z.number().int().min(1).max(600).optional(),
      rhythm: z.enum(["standard", "quick", "hold"]).optional(),
      camera: z.boolean().optional(),
      lighting: z.boolean().optional(),
      dynamic: z.boolean().optional(),
      note: text.max(2000).optional(),
    })
    .strict(),
  lock_shot: z.object({ ...shotAt, locked: z.boolean() }).strict(),
  check_storyboard: z.object({ episode: episode.optional() }).strict(),
  restore_storyboard: z
    .object({
      episode: episode.optional(),
      version: z.number().int().positive().optional(),
    })
    .strict(),
  download_storyboard: z
    .object({
      episode: episode.optional(),
      format: z.enum(["txt", "zip"]).optional(),
    })
    .strict(),
  open_storyboard_tool: z
    .object({
      episode: episode.optional(),
      tool: z.enum([
        "settings",
        "redo",
        "history",
        "search",
        "source",
        "assets",
        "code",
      ]),
    })
    .strict(),
};

const asset = { episode: episode.optional(), name: text.max(120) };
export const assetsActionInputs = {
  check_assets: z.object({ episode: episode.optional() }).strict(),
  edit_asset: z.object({ ...asset, change: text.max(1000) }).strict(),
  choose_asset_image: z
    .object({
      ...asset,
      number: z.number().int().min(1).max(20).optional(),
      image: text.max(60).optional(),
    })
    .strict(),
  rename_asset_image: z
    .object({
      ...asset,
      number: z.number().int().min(1).max(20).optional(),
      image: text.max(60).optional(),
      to: z.string().trim().max(40),
    })
    .strict(),
  set_asset_voice: z.object({ ...asset, voice: text.max(120) }).strict(),
  add_asset_look: z
    .object({ ...asset, kind: z.enum(LOOK_KINDS), look: text.max(300) })
    .strict(),
  open_assets_tool: z
    .object({
      episode: episode.optional(),
      name: text.max(120).optional(),
      tool: z.enum(["episode", "all", "upload", "looks", "sets", "import"]),
    })
    .strict(),
};

const clip = z.number().int().min(1).max(100);
const clipAsset = {
  episode: episode.optional(),
  clip: clip.optional(),
  name: text.max(120),
};
export const videoActionInputs = {
  check_video: z.object({ episode: episode.optional() }).strict(),
  use_clip_asset: z
    .object({ ...clipAsset, look: text.max(120).optional() })
    .strict(),
  drop_clip_asset: z.object(clipAsset).strict(),
  edit_clip_text: z
    .object({
      episode: episode.optional(),
      clip: clip.optional(),
      change: text.max(1000),
    })
    .strict(),
  clip_settings: z
    .object({
      episode: episode.optional(),
      clip: clip.optional(),
      every: z.boolean().optional(),
      seconds: z.number().int().min(1).max(60).optional(),
      aspect: z.enum(["9:16", "16:9", "1:1", "21:9", "4:3", "3:4"]).optional(),
      takes: z.number().int().min(1).max(4).optional(),
      model: text.max(120).optional(),
    })
    .strict(),
  shoot_clips: z
    .object({
      episode: episode.optional(),
      clips: z.array(clip).min(1).max(100).optional(),
      trial: z.boolean().optional(),
    })
    .strict(),
  use_takes: z
    .object({
      episode: episode.optional(),
      clip: clip.optional(),
      take: z.number().int().min(1).max(50).optional(),
    })
    .strict(),
  stage_clip: z
    .object({
      episode: episode.optional(),
      clip: clip.optional(),
      shot: clip.optional(),
      redo: z.boolean().optional(),
      who: text.max(100).optional(),
      move: z
        .enum(["closer", "farther", "left", "right", "beside", "swap"])
        .optional(),
      target: text.max(100).optional(),
      steps: z.number().min(0.2).max(6).optional(),
      face: text.max(100).optional(),
      pose: z.enum(poseNames).optional(),
      walk: z.boolean().optional(),
    })
    .strict(),
  stage_camera: z
    .object({
      episode: episode.optional(),
      clip: clip.optional(),
      shot: clip.optional(),
      subject: text.max(100).optional(),
      size: z
        .enum(["远景", "全景", "中景", "中近景", "近景", "特写", "大特写"])
        .optional(),
      zoom: z.enum(["closer", "farther"]).optional(),
      height: z
        .enum(["low", "eye", "high", "top", "lower", "higher"])
        .optional(),
      angle: z
        .enum(["front", "threeQuarter", "side", "back", "over"])
        .optional(),
      side: z.enum(["left", "right"]).optional(),
      mm: z.number().int().min(12).max(300).optional(),
      move: z.enum(moveNames).optional(),
      amount: z.number().min(0.3).max(2).optional(),
    })
    .strict(),
  open_video_tool: z
    .object({
      episode: episode.optional(),
      clip: clip.optional(),
      tool: z.enum([
        "page",
        "words",
        "stage",
        "shoot",
        "voices",
        "check",
        "blocking",
        "history",
        "import",
        "jimeng",
        "download",
        "defaults",
      ]),
    })
    .strict(),
};

const someClips = z
  .object({
    episode: episode.optional(),
    clips: z.array(clip).min(1).max(100).optional(),
  })
  .strict();
export const stageActionInputs = {
  stage_scene: z
    .object({
      episode: episode.optional(),
      clip: clip.optional(),
      shot: clip.optional(),
      words: text.max(500),
    })
    .strict(),
  check_cuts: z
    .object({
      episode: episode.optional(),
      clips: z.array(clip).min(1).max(100).optional(),
    })
    .strict(),
  fix_cuts: z
    .object({
      episode: episode.optional(),
      clips: z.array(clip).min(1).max(100).optional(),
    })
    .strict(),
};

export const reviewActionInputs = {
  review_clips: someClips,
  apply_review: someClips,
};

const toggle = z.enum(["on", "off"]);
const seconds = z.number().min(0).max(3600);
const percent = z.number().min(0).max(100).optional();
export const editActionInputs = {
  check_edit: z.object({ episode: episode.optional() }).strict(),
  fill_edit: z.object({ episode: episode.optional() }).strict(),
  edit_clip: z
    .object({
      episode: episode.optional(),
      clip: z.number().int().min(1).max(500).optional(),
      cutStart: seconds.optional(),
      cutEnd: seconds.optional(),
      speed: z.number().min(0.25).max(4).optional(),
      subtitle: z.string().trim().max(500).optional(),
      filter: z
        .enum([
          "none",
          "bw",
          "vivid",
          "sepia",
          "cold",
          "warm",
          "vignette",
          "blur",
          "oldfilm",
          "sharpen",
          "vintage",
          "tealorange",
          "dreampurple",
        ])
        .optional(),
      sound: text.max(40).optional(),
      soundAt: seconds.optional(),
      bigWords: z.boolean().optional(),
      moveTo: z.number().int().min(1).max(500).optional(),
      copy: z.boolean().optional(),
      remove: z.boolean().optional(),
    })
    .strict(),
  edit_style: z
    .object({
      episode: episode.optional(),
      music: z
        .enum([
          "off",
          "calm",
          "tension",
          "upbeat",
          "suspense",
          "epic",
          "sad",
          "romance",
        ])
        .optional(),
      musicVolume: z
        .union([z.number().min(0).max(100), z.enum(["lower", "higher"])])
        .optional(),
      subtitleSize: z.enum(["small", "normal", "large", "huge"]).optional(),
      subtitlePosition: z.enum(["top", "middle", "bottom"]).optional(),
      opening: toggle.optional(),
      ending: toggle.optional(),
      grade: z
        .enum(["off", "warm-nostalgic", "cold-steel", "vivid-anime"])
        .optional(),
      transition: z.enum(["none", "fade", "fadeblack", "fadewhite"]).optional(),
    })
    .strict(),
  export_film: z
    .object({
      episode: episode.optional(),
      quality: z.enum(["1080p", "720p", "480p"]).optional(),
      subtitles: z.boolean().optional(),
      audio: z.boolean().optional(),
      format: z.enum(["mp4", "webm"]).optional(),
      anyway: z.boolean().optional(),
    })
    .strict(),
  record_performance: z
    .object({
      episode: episode.optional(),
      completedPercent: percent,
      threeSecondPercent: percent,
      averageWatchSeconds: seconds.optional(),
      interactionPercent: percent,
      sharePercent: percent,
      points: z
        .array(
          z.object({
            second: seconds.int(),
            percent: z.number().min(0).max(100),
          })
        )
        .max(120)
        .optional(),
      change: z.string().trim().max(500).optional(),
    })
    .strict(),
  open_edit_tool: z
    .object({
      episode: episode.optional(),
      tool: z.enum([
        "page",
        "upload",
        "bgm",
        "stickers",
        "watermark",
        "cover",
        "disclosure",
        "draft",
        "delivery",
        "exports",
        "data",
      ]),
    })
    .strict(),
};

export const modelActionInputs = {
  choose_model: z
    .object({
      kind: z.enum(["text", "image", "video"]),
      model: text.max(80).optional(),
    })
    .strict(),
};
