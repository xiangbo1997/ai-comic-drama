import { z } from "zod";

const id = z.string().trim().min(1).max(200);
const hash = z.string().regex(/^[a-f0-9]{64}$/u);

export const museV2StateSchema = z
  .object({
    kind: z.literal("director_expected"),
    boundary: z.enum(["start", "end"]),
    state: z.record(z.string(), z.unknown()),
  })
  .strict();
export type MuseV2State = z.infer<typeof museV2StateSchema>;

export const museV2AssetSchema = z
  .object({
    id,
    name: z.string().trim().min(1).max(240),
    kind: z.enum(["character", "location", "prop", "other"]),
    purpose: z.enum([
      "identity",
      "costume",
      "space",
      "prop",
      "composition",
      "other",
    ]),
    requirement: z.enum(["required", "recommended", "text_only"]),
    assetId: id.optional(),
    revisionId: id.optional(),
    variantId: id.optional(),
    mediaId: id.nullish(),
    contentHash: hash.nullish(),
    availability: z.enum(["available", "missing", "pending"]).optional(),
    description: z.string().max(1000).optional(),
    available: z.boolean().optional(),
  })
  .strict();
export type MuseV2Asset = z.infer<typeof museV2AssetSchema>;

export const museV2DialogueLineSchema = z
  .object({
    id,
    sourceLine: z.number().int().positive().optional(),
    speakerId: id,
    speakerName: z.string().trim().min(1).max(160),
    text: z.string().min(1).max(4000),
    originalText: z.string().max(4000).optional(),
    directorText: z.string().max(4000).optional(),
    museText: z.string().max(4000).optional(),
    delivery: z.enum(["onscreen", "offscreen", "narration"]),
    lipSync: z.boolean(),
    startMs: z.number().int().nonnegative().optional(),
    endMs: z.number().int().positive().optional(),
    voiceRefId: id.optional(),
  })
  .strict();
export type MuseV2DialogueLine = z.infer<typeof museV2DialogueLineSchema>;

export const museV2ActionSchema = z
  .object({
    id,
    actorId: id,
    text: z.string().trim().min(1).max(1200).optional(),
    action: z.string().trim().min(1).max(1200).optional(),
    durationMs: z.number().int().nonnegative().optional(),
    propInstanceId: id.optional(),
    propId: id.optional(),
    hand: z.string().max(40).nullish(),
    before: z.string().max(400).optional(),
    after: z.string().max(400).optional(),
    spanMs: z
      .tuple([z.number().int().nonnegative(), z.number().int().positive()])
      .optional(),
  })
  .strict()
  .superRefine((action, ctx) => {
    if (!action.text && !action.action)
      ctx.addIssue({
        code: "custom",
        path: ["text"],
        message: "动作缺少可视化描述",
      });
  });
export type MuseV2Action = z.infer<typeof museV2ActionSchema>;

export const museV2CharacterSchema = z
  .object({
    id: id.optional(),
    name: z.string().trim().min(1).max(160),
    screen: z.enum(["left", "center", "right", "out"]).optional(),
    position: z.string().max(240).optional(),
    facing: z.string().max(160).optional(),
    gaze: z.string().max(160).optional(),
    gazeTarget: z.string().max(160).optional(),
    pose: z.string().max(300).optional(),
    leftHand: z
      .union([z.string().max(240), z.array(z.string().max(240))])
      .optional(),
    rightHand: z
      .union([z.string().max(240), z.array(z.string().max(240))])
      .optional(),
  })
  .strict();
export const museV2PropSchema = z
  .object({
    instanceId: id,
    name: z.string().trim().min(1).max(160),
    holderId: id.optional(),
    holder: z.string().max(160).optional(),
    holderName: z.string().max(160).optional(),
    hand: z.enum(["left", "right", "both", "none", "unknown"]).optional(),
    quantity: z.number().int().positive().optional(),
    position: z.string().max(240).optional(),
    state: z.string().max(240).optional(),
    handover: z.boolean().optional(),
  })
  .strict();
export type MuseV2Prop = z.infer<typeof museV2PropSchema>;

export const museV2ShotSchema = z
  .object({
    shotId: id,
    sceneId: id.optional(),
    modeHint: z.enum(["A", "B", "C", "D", "E"]).optional(),
    riskTags: z.array(z.string().max(100)).max(30).optional(),
    directorDurationMs: z.number().int().positive(),
    requestedGenerationDurationMs: z.number().int().positive().optional(),
    generationDurationMsHint: z.number().int().positive().optional(),
    editDurationMs: z.number().int().positive().optional(),
    stateBefore: museV2StateSchema.optional(),
    stateAfter: museV2StateSchema.optional(),
    initialState: museV2StateSchema.optional(),
    endingState: museV2StateSchema.optional(),
    visible: z.array(z.union([id, museV2CharacterSchema])).max(50),
    props: z.array(museV2PropSchema).max(50).optional(),
    actions: z.array(museV2ActionSchema).max(30).optional(),
    dialogue: z.array(museV2DialogueLineSchema).max(30).optional(),
    scriptDialogue: z.array(museV2DialogueLineSchema).max(30).optional(),
    directorDialogue: z.array(museV2DialogueLineSchema).max(30).optional(),
    referenceAssetIds: z.array(id).max(100).optional(),
    environment: z
      .object({
        locationId: z.string().max(200).optional(),
        location: z.string().max(300).optional(),
        time: z.string().max(100).optional(),
        weather: z.string().max(100).optional(),
        atmosphere: z.string().max(300).optional(),
        keyLight: z.string().max(300).optional(),
        ambientSound: z.string().max(300).optional(),
      })
      .strict()
      .optional(),
    camera: z
      .object({
        size: z.string().max(160).optional(),
        axis: z.enum(["A", "B", "neutral"]).optional(),
        lens: z.string().max(100).optional(),
        position: z.string().max(240).optional(),
        height: z.string().max(120).optional(),
        composition: z.string().max(300).optional(),
        depthOfField: z.string().max(160).optional(),
        movement: z.string().max(240).optional(),
        subject: z.string().max(240).optional(),
        focus: z.string().max(240).optional(),
      })
      .strict()
      .optional(),
    sound: z
      .object({
        nativeTrack: z.string().max(200).optional(),
        speakerVoice: z.string().max(200).optional(),
        ambient: z.string().max(300).optional(),
        sfx: z.string().max(300).optional(),
        music: z.string().max(200).optional(),
      })
      .strict()
      .optional(),
    pauseMs: z.number().int().nonnegative().optional(),
    reactionMs: z.number().int().nonnegative().optional(),
    performanceMs: z.number().int().nonnegative().optional(),
    split: z
      .array(
        z
          .object({
            id,
            actionIds: z.array(id).min(1),
            durationMs: z.number().int().positive().optional(),
          })
          .strict()
      )
      .max(30)
      .optional(),
  })
  .strict()
  .superRefine((shot, ctx) => {
    if (!shot.stateBefore && !shot.initialState)
      ctx.addIssue({
        code: "custom",
        path: ["initialState"],
        message: "缺少导演预期初始状态",
      });
    if (!shot.stateAfter && !shot.endingState)
      ctx.addIssue({
        code: "custom",
        path: ["endingState"],
        message: "缺少导演预期结束状态",
      });
  });
export type MuseV2Shot = z.infer<typeof museV2ShotSchema>;

export const museV2InputSchema = z
  .object({
    source: z
      .object({
        cardId: id,
        episodeId: id.optional(),
        sceneId: id.optional(),
        revisionId: id,
        sourceHash: hash,
      })
      .strict(),
    environment: z
      .object({
        locationId: z.string().max(200).optional(),
        location: z.string().max(300).optional(),
        time: z.string().max(100).optional(),
        weather: z.string().max(100).optional(),
        atmosphere: z.string().max(300).optional(),
        keyLight: z.string().max(300).optional(),
        ambientSound: z.string().max(300).optional(),
      })
      .strict()
      .optional(),
    assets: z.array(museV2AssetSchema).max(200),
    shots: z.array(museV2ShotSchema).min(1).max(150),
    channel: z
      .object({
        minSeconds: z.number().positive(),
        maxSeconds: z.number().positive(),
      })
      .strict()
      .optional(),
  })
  .strict();
export type MuseV2Input = z.infer<typeof museV2InputSchema>;

export const museV2CheckStatusSchema = z.enum(["PASS", "PENDING", "FAIL"]);
export type MuseV2CheckStatus = z.infer<typeof museV2CheckStatusSchema>;
export const museV2QualityCheckSchema = z
  .object({
    shotId: z.string().min(1).max(200).optional(),
    field: z.string().min(1).max(100),
    status: museV2CheckStatusSchema,
    reason: z.string().min(1).max(600),
  })
  .strict();
export type MuseV2QualityCheck = z.infer<typeof museV2QualityCheckSchema>;

export const museV2ReferenceSchema = z
  .object({
    assetId: id,
    mediaId: id,
    revisionId: id.optional(),
    purpose: z.enum([
      "identity",
      "costume",
      "space",
      "prop",
      "composition",
      "other",
    ]),
    name: z.string().min(1).max(240),
    contentHash: hash,
  })
  .strict();
export type MuseV2Reference = z.infer<typeof museV2ReferenceSchema>;

export const museV2MissingAssetSchema = z
  .object({
    assetId: id,
    name: z.string().min(1).max(240),
    requirement: z.enum(["required", "recommended"]),
    severity: z.enum(["blocking", "recommended"]),
    reason: z.string().min(1).max(600),
  })
  .strict();
export type MuseV2MissingAsset = z.infer<typeof museV2MissingAssetSchema>;
