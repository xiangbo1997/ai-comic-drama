import { z } from "zod";

const detail = (max = 200) => z.string().trim().min(1).max(max);
const name = detail(100);
const characterState = z.object({
  name,
  position: detail(),
  facing: detail(),
  gaze: detail(),
  pose: detail(),
});
const propState = z.object({
  name,
  holder: name.nullable(),
  position: detail(),
  state: detail(),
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
  characters: z.array(characterState).max(50),
  props: z.array(propState).max(50),
  light: detail(),
  background: detail(400),
});

export const timedDirectionSchema = z.object({
  intent: detail(),
  focus: detail(),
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
