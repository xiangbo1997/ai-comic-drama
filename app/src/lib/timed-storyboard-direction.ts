import { z } from "zod";
import { dialogueLineSchema } from "./dialogue-contract";

const detail = (max = 200) => z.string().trim().min(1).max(max);
const name = detail(100);
/** 模型常把画面侧写成“画左”“画右前景”，只认含义明确的写法，其他仍报错。 */
export const normalizeScreenSide = (value: unknown) => {
  if (typeof value !== "string") return value;
  const sides = [
    ["left", /画面?左|^左侧?$/u],
    ["right", /画面?右|^右侧?$/u],
    ["center", /画面?(?:正中|中)|^(?:正中|中间|居中|中央)$/u],
    ["out", /画外|^不在画面/u],
  ] as const;
  const found = sides.filter(([, pattern]) => pattern.test(value.trim()));
  return found.length === 1 ? found[0][0] : value;
};
const characterState = z.object({
  movementReason: detail().optional(),
  // 新版状态可分别记录演员自身左右手，缺失表示待核，空数组表示有明确空手证据。
  leftHand: z.union([detail(300), z.array(detail(160)).max(50)]).optional(),
  rightHand: z.union([detail(300), z.array(detail(160)).max(50)]).optional(),
  characterId: detail(160).optional(),
  anchorId: detail(160).optional(),
  screenSide: z
    .preprocess(normalizeScreenSide, z.enum(["left", "center", "right", "out"]))
    .optional(),
  costumeId: detail(160).optional(),
  // 人物身份参考和同场服装参考分开登记，均为素材版本 ID。
  identityReferenceIds: z.array(detail(160)).max(20).optional(),
  costumeReferenceIds: z.array(detail(160)).max(20).optional(),
  lookRevisionId: detail(160).optional(),
  appearanceState: detail(500).optional(),
  name,
  instanceId: detail(160).optional(),
  position: detail(),
  facing: detail(),
  gaze: detail(),
  gazeTarget: name.optional(),
  pose: detail(),
});
const propState = z.object({
  movementReason: detail().optional(),
  // 旧单人字段保留。共持时同一实例只出现一次，分别登记每人的持物手。
  holders: z
    .array(z.object({ name, hand: z.enum(["left", "right", "both"]) }))
    .max(8)
    .optional(),
  name,
  instanceId: detail(160).optional(),
  holder: name.nullable(),
  position: detail(),
  state: detail(),
  hand: z.enum(["left", "right", "both", "none", "unknown"]).optional(),
  orientation: detail().optional(),
  isOpen: z.boolean().optional(),
  inUse: z.boolean().optional(),
  handover: z.boolean().optional(),
});
const layers = z
  .array(
    z.object({
      prop: name,
      sourceLine: z.number().int().positive(),
      text: detail(500),
      x: z.number().min(0).max(1),
      y: z.number().min(0).max(1),
      width: z.number().min(0.2).max(1),
      height: z.number().min(0.08).max(1),
      startMs: z.number().int().nonnegative(),
      endMs: z.number().int().positive(),
    })
  )
  .max(8);

export const directionStateSchema = z.object({
  // 仅新版本状态启用更严格的摄影与手部核对，旧稿继续兼容。
  continuityVersion: z.literal(2).optional(),
  locationId: detail(160).optional(),
  continuityGroupId: detail(160).optional(),
  resetReason: detail().optional(),
  axisChangeReason: detail().optional(),
  characters: z.array(characterState).max(50),
  props: z.array(propState).max(50),
  light: detail(),
  background: detail(400),
});

const beatLabels = {
  conflict: "冲突",
  outburst: "情绪爆发",
  reveal: "信息揭示",
  prop: "关键道具",
  reversal: "反转",
  suspense: "悬念",
  reaction: "人物反应",
  setup: "铺垫",
};
const deliveryLabels = {
  onscreen: "画内对白，仅说话者对口型",
  offscreen: "画外声，听者不对口型",
  narration: "旁白，画内人物不对口型",
  silent: "无对白",
};

// 旧稿可以逐项补齐。时间窗是镜内相对时间，不能直接当作成片时码。
export const timedDirectionCuesSchema = z.object({
  beat: z
    .enum([
      "conflict",
      "outburst",
      "reveal",
      "prop",
      "reversal",
      "suspense",
      "reaction",
      "setup",
    ])
    .optional(),
  cutReason: detail().optional(),
  acting: z
    .array(
      z.object({
        name,
        emotion: detail(80),
        emotion_intensity: z.number().min(0).max(1),
        facial_expression: detail(),
        eye_direction: detail(),
        body_language: detail(),
        speaking_style: detail(),
        movement_speed: detail(80),
        emotional_transition: detail(),
      })
    )
    .max(30)
    .optional(),
  audio: z
    .object({
      delivery: z.enum(["onscreen", "offscreen", "narration", "silent"]),
      ambient: detail(),
      sfx: detail(),
      music: detail(),
      speechStartMs: z.number().int().nonnegative().optional(),
      speechEndMs: z.number().int().positive().optional(),
    })
    .optional(),
});
export type TimedDirectionCues = z.infer<typeof timedDirectionCuesSchema>;

export function formatTimedDirectionCues({
  beat,
  cutReason,
  acting,
  audio,
}: TimedDirectionCues) {
  return [
    beat && `叙事节拍 ${beatLabels[beat]}`,
    ...(acting ?? []).map(
      (a) =>
        `${a.name}表演 ${a.emotion}（强度${a.emotion_intensity}），${a.emotional_transition}。表情 ${a.facial_expression}。视线 ${a.eye_direction}。肢体 ${a.body_language}。动作速度 ${a.movement_speed}。说话方式 ${a.speaking_style}。`
    ),
    audio &&
      [
        deliveryLabels[audio.delivery],
        audio.speechStartMs !== undefined &&
          audio.speechEndMs !== undefined &&
          `镜内${audio.speechStartMs}–${audio.speechEndMs}ms`,
        `环境音 ${audio.ambient}。音效 ${audio.sfx}。配乐 ${audio.music}。`,
      ]
        .filter(Boolean)
        .join("，"),
    cutReason && `切镜动机 ${cutReason}`,
  ]
    .filter(Boolean)
    .join("\n");
}

/** 只在没有指定导演节拍时提供保守建议，不改原文或补写人物行为。 */
export function suggestTimedBeat(
  text: string,
  reaction = false
): keyof typeof beatLabels {
  if (reaction) return "reaction";
  if (/没想到|竟然|原来|反倒|却是|反转/u.test(text)) return "reversal";
  if (/怒吼|崩溃|爆发|痛哭|咆哮|嘶喊/u.test(text)) return "outburst";
  if (/收款人|可辨|显示|写着|揭露|真相|告知|别提/u.test(text)) return "reveal";
  if (/拒绝|质问|不许|不准|没答应|争执|拦住|谁准|凭什么|哪天问过/u.test(text))
    return "conflict";
  if (/悬念|未接来电|响起|[？?]$/u.test(text)) return "suspense";
  if (/拿起|接过|递给|放下|合上|打开|撕下|抽回|推过去/u.test(text))
    return "prop";
  return "setup";
}

export const timedDirectionSchema = z.object({
  ...timedDirectionCuesSchema.shape,
  intent: detail(),
  focus: detail(),
  audioMode: z.enum(["native", "post_dub"]).optional(),
  lens: detail(120).optional(),
  composition: detail(400).optional(),
  framingReason: detail(),
  cameraPosition: detail(),
  axisSide: z.enum(["A", "B", "neutral"]),
  performance: detail(400),
  cut: detail(),
  role: z.enum([
    "space",
    "speaker",
    "reaction",
    "detail",
    "pause",
    "action",
    "pov",
  ]),
  characters: z.array(z.object({ name, framing: detail() })).max(30),
  props: z.array(name).max(30),
  performanceMs: z.number().int().nonnegative().max(30000),
  reference: z.enum(["assets", "previous_tail"]).optional(),
  motion: z.enum(["小", "中", "大"]).optional(),
  speechRate: z.number().min(2).max(7).optional(),
  pauseMs: z.number().int().nonnegative().max(30000),
});

const evidenceLayerSchema = layers.element.extend({ assetId: detail(160) });
export const timedEvidenceLayersSchema = z.array(evidenceLayerSchema).max(8);

export const storyboardReplanSchema = z.object({
  scenes: z
    .array(
      z.object({
        id: name,
        anchor: detail(800),
        opening: detail(800),
        axis: detail(),
        initial: directionStateSchema,
        rationale: detail(),
        cast: z
          .array(z.object({ name, look: detail(350), voice: detail(200) }))
          .max(50)
          .optional(),
        segments: z
          .array(
            z.object({
              hook: z
                .enum([
                  "对峙",
                  "爆发",
                  "反转",
                  "新角色登场",
                  "秘密揭露",
                  "情绪爆发",
                  "关系破裂",
                  "身份反转",
                  "危机降临",
                  "场景转换",
                ])
                .optional(),
              function: z
                .enum(["冲突", "情绪", "信息", "动作", "反转", "氛围"])
                .optional(),
              blocking: detail(500).optional(),
              shots: z
                .array(
                  z.object({
                    units: z.array(detail()).max(12),
                    durationMs: z.number().int().min(800).max(30000),
                    size: z.enum([
                      "大远景",
                      "远景",
                      "全景",
                      "中景",
                      "中近景",
                      "近景",
                      "特写",
                      "大特写",
                    ]),
                    camera: detail(),
                    visual: detail(900),
                    sound: z.string().max(600),
                    // 导演输出保留逐句对白，apply 阶段再绑定角色和时间窗。
                    dialogueLines: z
                      .array(dialogueLineSchema)
                      .max(30)
                      .optional(),
                    direction: timedDirectionSchema,
                    changes: directionStateSchema.partial().optional(),
                    layers,
                  })
                )
                .min(1)
                .max(100),
            })
          )
          .min(1)
          .max(100),
      })
    )
    .min(1)
    .max(80),
});

export type TimedDirection = z.infer<typeof timedDirectionSchema>;
export type TimedEvidenceLayer = z.infer<typeof evidenceLayerSchema>;
export type TimedDirectionState = z.infer<typeof directionStateSchema>;
export type StoryboardReplan = z.infer<typeof storyboardReplanSchema>;

export function timedEvidenceSpace(layers?: TimedEvidenceLayer[]) {
  if (!layers?.length) return "";
  return layers
    .map(
      ({ prop, x, y, width, height }) =>
        `${prop}的文字区域保持正视、清晰、无遮挡、无反光，左上坐标(${x},${y})，宽高(${width},${height})，保留无字底板供后期叠加。`
    )
    .join(" ");
}
