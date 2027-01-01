/**
 * 视频（I2V）生成 Prompt 构建器
 *
 * 采用 Google Veo「五段式」公式并针对图生视频（I2V）重排：运镜优先、
 * 动作次之、氛围其后、连续性与音频指令收尾、负面词兜底。纯函数、无 LLM。
 *
 * 设计要点：
 * - 身份无关（identity-free）：身份前缀由 provider 单独 prepend，这里绝不内联，
 *   避免与 provider 双重注入。
 * - cameraMovement 在解析器里几乎恒为 null，所以运镜默认值由 shotType + emotion 派生。
 * - 刻意省略 colorPalette / composition：首帧已携带这两者，二次描述会导致片中色彩/光位漂移。
 * - 负面词区段必须纯 ASCII：服务端 contentSafetyMiddleware 会拦截中文敏感词
 *   （如「血腥」在 BLOCKED_KEYWORDS 中），中文负面词会导致请求自我 400。
 */

import { createLogger } from "@/lib/logger";
import { resolveDialogueDelivery } from "@/lib/dialogue-delivery";
import { normalizeShotType } from "@/lib/shot-type-normalize";
import { CAMERA_MOVEMENTS, type CameraMovement } from "./camera-movements";
import { normalizeCameraAngle, type CameraAngle } from "./camera-angles";
import { buildLimitedAnimationBlock } from "./limited-animation";
import { resolveStyleId } from "./style-packs";

const log = createLogger("prompts:video-prompt");

/** 视频场景 prompt 构建输入 */
export interface VideoScenePromptInput {
  /** 画面动作描述（中文，原样作为 Action 段） */
  description: string;
  /**
   * 运动节拍（中文，可选）：这一镜里"什么在动"。有值时 Action 段拼成
   * `${description}。${actionBeat}`（两段都中文），把静态画面描述补成运动指令。
   * 由解析层 LLM 或视频导演增强产出，禁止外貌描写/对白（喂前已内容安全过滤）。
   */
  actionBeat?: string | null;
  /** 项目风格：anime|realistic|comic|watercolor|cyberpunk|fantasy|3d|oil|sketch */
  style?: string | null;
  /** 景别：特写|近景|中景|全景|远景 */
  shotType?: string | null;
  /** 机位角度：eye-level|high-angle|low-angle|dutch-angle|over-the-shoulder|POV... */
  cameraAngle?: string | null;
  /** 运镜方向（解析器几乎恒为 null，缺省时按 shotType+emotion 派生） */
  cameraMovement?: string | null;
  /** 光线描述（DB 短字符串，直接透传） */
  lighting?: string | null;
  /** 情绪：neutral|happy|sad|angry|surprised|fear */
  emotion?: string | null;
  /**
   * 叙事节拍（批4，可选）：impact|reveal|emotional|calm。impact 时 Action 段
   * 追加高能动作短语（snappy anime motion），替代默认的平缓漂移感。
   */
  beatType?: string | null;
  /**
   * 氛围覆盖（英文短语，可选）：由视频导演增强产出。有值时替换「情绪派生的
   * 氛围短语」（ATMOSPHERE_MAP[emotion]），让 LLM 精调的氛围（如
   * "quiet dread before the storm"）取代粗粒度情绪映射。风格短句/光线不受影响。
   */
  atmosphereOverride?: string | null;
  /** 视频时长（秒）；>=10 时追加运动弧线 */
  duration?: number;
  /** FL 首尾帧模式（插值本身即运镜，不再叠加其他运镜） */
  hasLastFrame?: boolean;
  /** 按多个资产重新构图时不要求复刻第一张附图。 */
  referenceOnly?: boolean;
  /**
   * 本镜是否有对白（批3 引入）：有对白且景别为特写/近景/中景时，音频指令改为
   * 「角色自然口型开合（lip flap）」而非一刀切禁口型——闭嘴人物 + 画外配音是
   * 视频最大 AI 破绽。远景/无对白镜仍保持原「禁口型」文案（远景看不清嘴、无对白
   * 镜不该动嘴）。管线仍自叠 TTS 并丢弃模型音轨，故指令始终「no audible dialogue」。
   */
  hasDialogue?: boolean;
  /** 真实对白用于识别显式OS/VO；缺省保留旧hasDialogue兼容语义。 */
  dialogue?: string | null;
  /** 仅需要模型自带原声时设置。已有独立配音的镜头仍按原口型规则处理。 */
  nativeVoice?: { speaker?: string; narration?: string | null };
  /**
   * 半动（limited animation）纪律（C2，默认开启）。
   *
   * 动态漫主流形态即半动：人物只做微表情，大幅「动」由运镜 + 多层视差提供。
   * 这是成本最低的一致性方案——不给模型大幅重绘人物的机会，它就画不崩。
   * 规则块来自 `limited-animation.ts`（不重述外貌 / 微表情 / 视差 1.5:1:0.5 /
   * 视角 delta ≤30°）。
   *
   * 置 false 时完全不注入，prompt 与本次改动前逐字相同（廉价回滚）。
   * 明确 actionBeat、首尾帧或 impact 镜自动放宽微表情限制，避免冻结剧情动作。
   */
  limitedAnimation?: boolean;
}

/** 景别 → 取景短语 */
const FRAMING_MAP: Record<string, string> = {
  特写: "Extreme close-up",
  近景: "Close-up",
  中景: "Medium shot",
  全景: "Full wide shot",
  远景: "Extreme wide establishing shot",
};

/**
 * 机位角度 → 取景修饰后缀。
 *
 * 键为 `camera-angles.ts` 的规范枚举值；查表前必须先过 `normalizeCameraAngle`，
 * 否则短剧创作路径产出的中文「低角度仰拍」全部 miss、静默返回空串——
 * 用户以为设计了仰拍压迫感，成片是平视。
 */
const ANGLE_MODIFIER_MAP: Record<CameraAngle, string> = {
  "low-angle": " from a low angle",
  "high-angle": " from a high angle",
  // 平视是镜头语言的**默认状态**，不是一种"效果"——专业分镜不会特意标注
  // "这镜是平视的"，就像不会标"这镜是正常速度的"。注入反而是噪音，占 prompt
  // 预算还可能让模型误以为需要强调。故留空串：归一成功但不产出修饰。
  "eye-level": "",
  "dutch-angle": " with a slight Dutch tilt",
  "over-the-shoulder": " with over-the-shoulder framing",
  pov: " from a POV perspective",
  "birds-eye": " from a bird's-eye view directly above",
  "worms-eye": " from an extreme worm's-eye view looking up",
};

// 运镜枚举已提取到叶子模块 camera-movements.ts（打破 video-prompt ↔
// limited-animation 的循环 import），此处重导出保持既有调用方零改动。
export { CAMERA_MOVEMENTS, type CameraMovement };

/** 运镜标识符 → 视频模型可理解的复合运镜短语（升级自旧 12 个单动词） */
const CAMERA_MOVEMENT_MAP: Record<string, string> = {
  static:
    "locked-off camera, fixed framing and perspective; subject motion follows the described action",
  zoom_in: "slow, smooth push-in that gradually tightens on the subject",
  zoom_out: "gentle pull-out revealing more of the surrounding environment",
  dolly_in: "slow dolly-in on the subject with background parallax",
  dolly_out: "steady dolly-out revealing scale",
  pan_left: "smooth pan to the left, sweeping across the scene",
  pan_right: "smooth pan to the right, sweeping across the scene",
  tilt_up: "slow upward tilt",
  tilt_down: "slow downward tilt",
  orbit: "slow arc shot orbiting the subject",
  tracking:
    "smooth tracking shot following the subject at a steady distance with motion parallax",
  handheld: "subtle handheld movement for a raw documentary feel",
  crane: "crane shot rising to reveal the full scale of the scene",
};

/**
 * 把运镜标识符（zoom_in/pan_left/...）转成视频模型可理解的复合运镜短语。
 * 未知值以下划线转空格降级；空值返回空串（调用方据此决定是否拼接）。
 */
export function describeCameraMovement(movement?: string | null): string {
  if (!movement) return "";
  return CAMERA_MOVEMENT_MAP[movement] ?? movement.replace(/_/g, " ");
}

/** 情绪 → 氛围短语（video-specific，短） */
const ATMOSPHERE_MAP: Record<string, string> = {
  happy: "warm, uplifting mood",
  sad: "melancholic, subdued mood",
  angry: "tense, charged atmosphere",
  surprised: "sudden, startling beat",
  fear: "ominous, suspenseful tension",
};

/**
 * 风格 → 视频专用短句（不复用图像端冗长 getStylePrefix，避免 morphing）。
 * 每个 style id 一条极简短句；画风包新增的 5 个 id 同样给短句，未命中的 id
 * 由调用方（line 253 的 `input.style ? map[input.style] : undefined`）自动省略。
 */
const VIDEO_STYLE_MAP: Record<string, string> = {
  anime: "consistent 2D anime aesthetic",
  realistic:
    "photorealistic cinematic film look, live-action, natural skin texture, real fabric, physically accurate lighting, natural physics",
  comic: "bold comic-book cel-shaded look",
  watercolor: "soft watercolor painterly motion",
  cyberpunk: "neon cyberpunk mood, high contrast",
  fantasy: "ethereal fantasy atmosphere",
  "3d": "polished 3D-rendered look",
  oil: "oil-painting texture in motion",
  sketch: "hand-drawn sketch aesthetic",
  // 画风包新增（Toonflow 改编）：短句化，保持「不 morphing」纪律
  anime90s: "retro 90s hand-drawn anime look, warm nostalgic tone",
  guofeng2d: "Chinese guofeng cel-shaded anime look, oriental elegance",
  anime3d: "cel-look 3D-rendered animation, warm healing tone",
  "guofeng-cyber": "guofeng-cyberpunk 3D render, oriental sci-fi mood",
  urban2d: "modern urban romance anime look, cool desaturated tone",
};

/** 通用负面词（纯 ASCII） */
const UNIVERSAL_NEGATIVES = [
  "on-screen text",
  "subtitles",
  "watermark",
  "extra limbs",
  "deformed hands",
  "face morphing",
  "flickering",
];

/** 情绪速度修饰：angry/surprised/fear 在特写/近景上偏快 */
const FAST_EMOTIONS = new Set(["angry", "surprised", "fear"]);

/**
 * 取景段（景别 + 角度修饰）。无 shotType → 空串。
 *
 * 精确未命中时先归一再重试：复合值（「大特写·急推」）与别名（「大全景」）此前
 * 直接返回空串——整个取景段从 prompt 里消失，视频完全丢失景别约束且无任何日志。
 */
function buildFraming(
  shotType?: string | null,
  cameraAngle?: string | null
): string {
  if (!shotType) return "";
  // 先归一再查表：短剧创作路径产出中文（"低角度仰拍"），解析路径产出英文，
  // 不归一则前者全部 miss、机位信息在视频端 100% 丢失。
  const normalizedAngle = normalizeCameraAngle(cameraAngle);
  const modifier = normalizedAngle ? ANGLE_MODIFIER_MAP[normalizedAngle] : "";
  if (cameraAngle?.trim() && !normalizedAngle) {
    log.warn("机位角度无法归一，本镜取景不含角度修饰", { cameraAngle });
  }

  const direct = FRAMING_MAP[shotType];
  if (direct) return `${direct}${modifier}`;

  const normalized = normalizeShotType(shotType);
  const mapped = normalized ? FRAMING_MAP[normalized] : undefined;
  if (mapped) return `${mapped}${modifier}`;

  log.warn("未识别的景别，取景段留空", { shotType, normalized });
  return "";
}

/** 运镜段：FL 模式 / 显式 cameraMovement / 按 shotType+emotion 派生 三分支。 */
function buildCameraMove(input: VideoScenePromptInput): string {
  // a) FL 首尾帧模式：插值本身即运镜。此前直接覆盖运镜、丢弃导演的 13 值枚举意图；
  //    改为把导演/DB 的运镜短语并入 FL 文案（"...with {运镜}"），让运镜意图存活；
  //    无显式运镜时回落纯插值文案（旧行为）。
  if (input.hasLastFrame) {
    const base =
      "Smooth continuous camera motion that begins on the first frame and seamlessly transitions to end on the final frame";
    const movement = input.cameraMovement
      ? describeCameraMovement(input.cameraMovement)
      : "";
    return movement ? `${base}, with ${movement}` : base;
  }

  // b) 显式 cameraMovement
  if (input.cameraMovement) {
    return describeCameraMovement(input.cameraMovement);
  }

  // c) cameraMovement 为空（常态）：按 shotType 派生默认运镜。
  //    景别先归一——下方是 === 精确比较，复合值/别名会全部落到「无 shotType」
  //    的兜底漂移文案上，特写该有的推进感丢失。
  const shotType = normalizeShotType(input.shotType);
  const { emotion } = input;
  const fast = emotion ? FAST_EMOTIONS.has(emotion) : false;

  if (shotType === "特写" || shotType === "近景") {
    return fast
      ? "quick, decisive push-in"
      : "slow, smooth push-in, building intimacy";
  }
  if (shotType === "中景") {
    return fast
      ? "steady tracking shot with subtle handheld energy"
      : "slow dolly-in toward the subject";
  }
  if (shotType === "全景" || shotType === "远景") {
    return "slow, cinematic pull-out revealing the environment";
  }
  // 无 shotType
  return "gentle, slow camera drift with subtle in-scene motion";
}

/** 连续性段（固定）：FL 模式与普通 I2V 文案不同。 */
function buildContinuity(
  hasLastFrame?: boolean,
  styleId?: string,
  referenceOnly?: boolean
): string {
  const continuity = hasLastFrame
    ? "Maintain character and setting continuity across the transition"
    : referenceOnly
      ? "Compose a new opening shot from the assigned references, keeping each person, wardrobe, location and lighting consistent"
      : "Maintain the exact character appearance, outfit, and setting from the first frame; consistent lighting throughout";
  if (styleId !== "realistic") return continuity;
  return `${continuity}; preserve the live-action photo-grade appearance, natural skin texture, real fabric and physically accurate lighting`;
}

/** 无对白 / 远景镜的音频指令：禁口型（管线自叠 TTS 并丢弃模型音轨）。 */
const AUDIO_DIRECTIVE_SILENT =
  "No spoken dialogue, no lip-sync, ambient sound only";

/**
 * 有对白且景别看得清嘴（特写/近景/中景）的音频指令：角色自然口型开合（lip flap）。
 *
 * 漫剧行业标准是「模糊的动漫式口型开合」（对不上音素但嘴在动），不是音素级精确唇
 * 同步——闭嘴人物 + 画外配音才是第一视觉 AI 破绽。仍声明「no audible dialogue」，
 * 因管线自叠 TTS、丢弃模型音轨。
 */
const AUDIO_DIRECTIVE_LIP_FLAP =
  "Character speaks with natural anime-style mouth movement (lip flap), no audible dialogue, ambient sound only";

/** 看得清嘴的景别（特写/近景/中景）：这些景别有对白才输出 lip flap。 */
const LIP_FLAP_SHOT_TYPES = new Set(["特写", "近景", "中景"]);

/**
 * 音频指令：有对白 + 景别看得清嘴 → lip flap；否则禁口型。
 * FL 首尾帧模式不特殊处理（插值本身不涉及口型，沿用景别判据）。
 */
function buildAudioDirective(input: VideoScenePromptInput): string {
  if (input.nativeVoice) {
    const dialogue = input.dialogue?.trim();
    const narration = input.nativeVoice.narration?.trim();
    const speaker = input.nativeVoice.speaker?.trim();
    const lines = [
      dialogue && `剧本对白\n${dialogue}`,
      narration && narration !== dialogue && `旁白\n${narration}`,
    ].filter(Boolean);
    if (lines.length) {
      const visible = resolveDialogueDelivery(dialogue) === "onscreen";
      return [
        "生成清晰可听的中文原声人声与现场环境音，按原句和顺序表演，逐字保留台词，不增删、不改写，不念角色名标签、括号提示、声源标记或动作说明。不加配乐、字幕。",
        speaker &&
          dialogue &&
          `对白角色为${speaker}，用符合画面中本人年龄和性别的声音说普通话。`,
        visible &&
          "仅当面说话的角色自然发声，嘴型同步，听者不跟读。说话时看着对方，不看镜头，画面写明对镜头说话的除外。",
        "OS、心声、VO、画外音和旁白保留可听人声，画中人物不做口型。",
        ...lines,
      ]
        .filter(Boolean)
        .join("\n");
    }
  }
  const normalizedShotType = normalizeShotType(input.shotType);
  const shotVisible = normalizedShotType
    ? LIP_FLAP_SHOT_TYPES.has(normalizedShotType)
    : false;
  const onscreen =
    input.dialogue !== undefined
      ? resolveDialogueDelivery(input.dialogue) === "onscreen"
      : input.hasDialogue;
  if (!onscreen || !shotVisible) return AUDIO_DIRECTIVE_SILENT;
  return input.style && resolveStyleId(input.style) === "realistic"
    ? "Natural live-action speech articulation for the visible speaker only, no audible dialogue, ambient sound only"
    : AUDIO_DIRECTIVE_LIP_FLAP;
}

/** 负面词段（纯 ASCII）：通用列表 + 按风格分支，合并后上限 9 条。 */
function buildNegatives(style?: string | null): string {
  const negatives = [...UNIVERSAL_NEGATIVES];
  const styleId = resolveStyleId(style);
  if (styleId === "anime" || styleId === "comic" || styleId === "watercolor") {
    negatives.push("photorealistic rendering", "live-action look");
  } else if (styleId === "realistic") {
    negatives.push("cartoon", "anime", "plastic texture");
  }
  return `Avoid: ${negatives.slice(0, 9).join(", ")}`;
}

/**
 * 长度上限（字符）。超限时按优先级丢弃整段。
 *
 * 半动纪律块（C2）约 700 字符，四块全开会顶掉原有 900 上限，故开启半动时
 * 上限抬到 1800——现代视频模型（Veo / Kling / Seedance）对这个量级的指令
 * 无压力，而半动纪律正是一致性的主力，不能被长度守卫悄悄丢掉。
 * 未开启半动时沿用 900（零回归）。
 */
const LENGTH_LIMIT = 900;
const LENGTH_LIMIT_LIMITED_ANIMATION = 1800;

/**
 * 构建统一的视频场景 prompt。
 *
 * 段落顺序（Veo 五段式，I2V 适配）：
 * ① 运镜（取景 + 机位）② 动作（原中文 description）③ 氛围（情绪 + 风格 + 光线）
 * ④ 运动弧线（duration>=10 且非 FL）⑤ 连续性 ⑥ 半动纪律（C2，默认开启）
 * ⑦ 音频指令 ⑧ 负面词
 *
 * 空段跳过；用 ". " 连接；末尾以负面词句收尾。
 * 超长时按 lighting → atmosphere → arc → style 短句 优先级丢弃整段
 * （绝不丢 description/运镜/连续性/半动纪律/音频/负面词，绝不中途截断）。
 * 长度上限：开启半动时 1800，否则 900（见 LENGTH_LIMIT*）。
 */
export function buildVideoScenePrompt(input: VideoScenePromptInput): string {
  const styleId = resolveStyleId(input.style);
  const framing = buildFraming(input.shotType, input.cameraAngle);
  const cameraMove = buildCameraMove(input);
  // 取景 + 运镜合成运镜段（取景可空）
  const cinematography = [framing, cameraMove].filter(Boolean).join(", ");

  // Action 段：description 打底；有 actionBeat 时中文拼接补成运动指令
  // （静态画面 + 运动节拍 → 视频模型可执行的动作描述）。
  // impact 节拍镜追加高能动作指令（批4）：对抗视频模型默认的 slow/gentle 漂移感，
  // 让打击/爆发镜真的「打得动」。
  const actionBeat = input.actionBeat?.trim();
  const baseAction = input.description.trim();
  const impactClause =
    input.beatType === "impact"
      ? styleId === "realistic"
        ? " Dynamic live-action movement with realistic physical impact."
        : " Dynamic anime action with snappy, forceful motion."
      : "";
  const action =
    (actionBeat ? `${baseAction}。${actionBeat}` : baseAction) + impactClause;

  // 氛围：导演增强的 atmosphereOverride 优先，否则回落情绪派生映射。
  const overrideAtmosphere = input.atmosphereOverride?.trim();
  const atmosphere =
    overrideAtmosphere ||
    (input.emotion ? ATMOSPHERE_MAP[input.emotion] : undefined);
  const styleClause = input.style ? VIDEO_STYLE_MAP[styleId] : undefined;
  const lighting = input.lighting?.trim() || undefined;

  const arc =
    typeof input.duration === "number" &&
    input.duration >= 10 &&
    !input.hasLastFrame
      ? "Beginning steady, then gradually intensifying the movement toward the end"
      : undefined;

  const continuity = buildContinuity(
    input.hasLastFrame,
    styleId,
    input.referenceOnly
  );
  const audioDirective = buildAudioDirective(input);
  const negatives = buildNegatives(input.style);

  // 明确动作必须优先于微表情模板：取物/走位不一定是 impact，不能被半动规则冻结。
  const hasAuthoredMotion = Boolean(
    actionBeat || input.hasLastFrame || input.beatType === "impact"
  );
  const performance = hasAuthoredMotion
    ? "Execute only the described subject action in order, with clear contact and a readable ending pose; preserve spatial relationships and prop continuity. Do not substitute camera movement for the described subject action"
    : "";
  // 半动纪律（C2）：默认开启，但明确动作镜放宽微表情限制；
  // FL 首尾帧模式跳过视差与视角 delta（两端关键帧已钉死角度，插值自带位移，
  // 再叠视差指令会与插值打架）。
  const limitedAnimationEnabled = input.limitedAnimation !== false;
  const limitedAnimation = limitedAnimationEnabled
    ? buildLimitedAnimationBlock({
        allowAppearanceRestatement: input.referenceOnly,
        allowLargeMotion: hasAuthoredMotion,
        skipParallax: input.hasLastFrame || input.cameraMovement === "static",
        skipCameraDelta: input.hasLastFrame,
      })
    : "";

  // 组装氛围段的辅助：从三个可选片段（可被长度守卫单独丢弃）拼出逗号串。
  // 氛围段落作为句子开头，故首字母大写（映射值为小写，如 melancholic → Melancholic）。
  const assembleAmbiance = (
    keepAtmosphere: boolean,
    keepStyle: boolean,
    keepLighting: boolean
  ): string => {
    const parts: string[] = [];
    if (keepAtmosphere && atmosphere) parts.push(atmosphere);
    if (keepStyle && styleClause) parts.push(styleClause);
    if (keepLighting && lighting) parts.push(lighting);
    const joined = parts.join(", ");
    return joined ? joined.charAt(0).toUpperCase() + joined.slice(1) : "";
  };

  // 组装整段：氛围三片段的保留开关由长度守卫控制
  const assemble = (
    keepLighting: boolean,
    keepAtmosphere: boolean,
    keepArc: boolean,
    keepStyle: boolean
  ): string => {
    const ambiance = assembleAmbiance(keepAtmosphere, keepStyle, keepLighting);
    const sections = [
      cinematography,
      action,
      performance,
      ambiance,
      keepArc ? arc : undefined,
      continuity,
      // 半动纪律紧跟连续性段：两者同属「别把人画崩」的一致性指令，相邻更易被遵循
      limitedAnimation,
      audioDirective,
      negatives,
    ].filter((s): s is string => Boolean(s && s.trim()));
    // 各段以 ". " 连接，整体以句号收尾（每段读作完整句子）
    return sections.length > 0 ? `${sections.join(". ")}.` : "";
  };

  // 长度守卫：按 lighting → atmosphere → arc → style 优先级逐个丢弃整段
  const dropOrder: Array<[boolean, boolean, boolean, boolean]> = [
    [true, true, true, true], // 全保留
    [false, true, true, true], // 丢 lighting
    [false, false, true, true], // 再丢 atmosphere
    [false, false, false, true], // 再丢 arc
    [false, false, false, false], // 再丢 style 短句
  ];

  const lengthLimit = limitedAnimation
    ? LENGTH_LIMIT_LIMITED_ANIMATION
    : LENGTH_LIMIT;

  let result = assemble(true, true, true, true);
  for (const [keepLighting, keepAtmosphere, keepArc, keepStyle] of dropOrder) {
    result = assemble(keepLighting, keepAtmosphere, keepArc, keepStyle);
    if (result.length <= lengthLimit) break;
  }

  return result;
}
