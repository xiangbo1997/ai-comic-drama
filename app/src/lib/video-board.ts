import { museBoardSchema } from "./video-board-muse";
import { z } from "zod";
import { directorStageSchema } from "@/lib/director-stage-schema";
import {
  VIDEO_BOARD_MAX_SHOTS,
  videoBoardDirectionSchema,
} from "@/lib/video-board-direction";
import type { AssetSetMember } from "@/lib/assets/sets";
import type { VideoBoardReference } from "@/lib/video-board-references";
import { VideoBoardReferenceZ } from "@/lib/video-board-references";
import { museGenerationPlanSchema } from "@/lib/muse-task-planner";
export type { VideoBoardReference } from "@/lib/video-board-references";

const id = z.string().min(1).max(160);
const aspect = z.enum(["9:16", "16:9", "1:1", "21:9", "4:3", "3:4"]);
const reference = VideoBoardReferenceZ.strict();
const params = {
  duration: z.number().int().min(1).max(60),
  aspectRatio: aspect,
  videoConfigId: id.optional(),
  candidateCount: z.number().int().min(1).max(4).optional(),
};
// 文件中的原镜号仅用于溯源，不得作为数据库 Scene ID 或已审核的资产凭据。
const sourceKey = z.string().trim().min(1).max(200);
const shotSourceSchema = z
  .object({
    episodeId: sourceKey,
    sceneId: sourceKey,
    segmentId: sourceKey,
    shotId: sourceKey,
    originalShotId: sourceKey.optional(),
    locked: z.literal(true).optional(),
    startMs: z.number().int().nonnegative(),
    endMs: z.number().int().positive(),
    revisionId: sourceKey.optional(),
    sourceBasis: z
      .string()
      .regex(/^[a-f0-9]{64}$/)
      .optional(),
  })
  .strict()
  .refine(
    (item) => item.endMs > item.startMs,
    "来源镜头的结束时间必须晚于起点"
  );

export const videoBoardCardSchema = z
  .object({
    id,
    title: z.string().max(160),
    prompt: z.string().max(48_000),
    direction: videoBoardDirectionSchema.optional(),
    references: z.array(reference).max(80),
    ...params,
    sourceSceneIds: z.array(id).max(200),
    shotSources: z
      .array(shotSourceSchema)
      .max(VIDEO_BOARD_MAX_SHOTS)
      .optional(),
    sourceSnapshots: z
      .array(
        z
          .object({
            sceneId: id,
            sourceHash: z.string().max(128),
            sourceRevisionId: z.string().max(160).optional(),
            bindingId: id.optional(),
            bindingHash: z.string().max(128).optional(),
            bindingEpoch: z.number().int().nonnegative().optional(),
            snapshot: z.record(z.string(), z.unknown()),
          })
          .strict()
      )
      .max(200)
      .optional(),
    predecessorCardId: id.optional(),
    startImageReferenceId: id.optional(),
    muse: museBoardSchema.optional(),
    // 由导演卡和复杂度评估派生。它是可重算的编排信息，不覆盖原始分镜。
    generationPlan: museGenerationPlanSchema.optional(),
    // 作者直接改过编排写的文字，拍的时候照作者的字。
    promptEdited: z.literal(true).optional(),
    taskOrigin: z
      .object({
        cardId: id,
        version: z.number().int().positive(),
        reviewId: id.optional(),
      })
      .strict()
      .optional(),
    version: z.number().int().positive().optional(),
    // 导演台里人、家具和镜头摆在哪。只用来预演，写回文字后才影响出片。
    stage: directorStageSchema.optional(),
    // 作者说过这一段不用的素材，自动补图时跳过。
    unusedAssets: z
      .array(
        z
          .object({
            kind: z.enum(["character", "location", "prop"]),
            name: z.string().min(1).max(500),
          })
          .strict()
      )
      .max(80)
      .optional(),
  })
  .strict();
export const videoBoardDocumentSchema = z
  .object({
    name: z.string().trim().min(1).max(160),
    defaults: z.object(params).strict(),
    cards: z.array(videoBoardCardSchema).max(100),
    assetSetId: id.optional(),
    // 导入差异只用于提示。不能作为素材来源、审核凭据或模型指令。
    importWarnings: z
      .array(
        z
          .object({
            cardId: id,
            kind: z.enum(["character", "location", "prop"]),
            name: z.string().min(1).max(500),
            message: z.string().min(1).max(500),
          })
          .strict()
      )
      .max(5000)
      .optional(),
  })
  .strict()
  .superRefine((document, ctx) => {
    const ids = new Set<string>();
    for (const [index, card] of document.cards.entries()) {
      const add = (message: string) =>
        ctx.addIssue({ code: "custom", path: ["cards", index], message });
      if (ids.has(card.id)) add("卡片标识不能重复");
      ids.add(card.id);
      const refs = new Set<string>(),
        aliases = new Set<string>();
      for (const ref of card.references) {
        if (refs.has(ref.id) || aliases.has(`@${ref.alias.slice(1)}`))
          add("引用标识或别名不能重复");
        refs.add(ref.id);
        aliases.add(`@${ref.alias.slice(1)}`);
        if (!/^[@＠]/u.test(ref.alias)) add("引用别名须以 @ 开始");
      }
      if (
        card.startImageReferenceId &&
        !card.references.some(
          (ref) => ref.id === card.startImageReferenceId && ref.type === "image"
        )
      )
        add("起画图必须来自本卡图片引用");
    }
    for (const card of document.cards) {
      const visited = new Set([card.id]);
      let next = card.predecessorCardId;
      while (next) {
        if (!ids.has(next)) {
          ctx.addIssue({ code: "custom", message: "前驱卡片不存在" });
          break;
        }
        if (visited.has(next)) {
          ctx.addIssue({ code: "custom", message: "连戏依赖不能形成循环" });
          break;
        }
        visited.add(next);
        next = document.cards.find(
          (candidate) => candidate.id === next
        )?.predecessorCardId;
      }
    }
  });
export const videoBoardSaveSchema = z.union([
  z
    .object({
      action: z.literal("save").optional(),
      operationId: id,
      expectedVersion: z.number().int().nonnegative(),
      document: videoBoardDocumentSchema,
    })
    .strict(),
  z
    .object({
      action: z.literal("restore"),
      operationId: id,
      expectedVersion: z.number().int().nonnegative(),
      version: z.number().int().positive(),
    })
    .strict(),
]);
export type VideoBoardDocument = z.infer<typeof videoBoardDocumentSchema>;
export type VideoBoardCard = z.infer<typeof videoBoardCardSchema>;
export type VideoBoardSave = z.infer<typeof videoBoardSaveSchema>;
export interface EpisodeBoardSource {
  evidence?: import("./assets/episode-list").Basis & {
    shots: {
      key: string;
      label?: string;
      hash?: string;
      ownHash?: string;
      segmentId?: string;
      focus?: string;
      handover?: string;
    }[];
  };
  sourceIssue?: string;
  changedShots?: string[];
  unchangedCardIds?: string[];
  assetNotes?: string[];
  preparation?: import("./director-preparation").DirectionChange[];
  segments?: {
    cardId: string;
    segmentId: string;
    startMs: number;
    endMs: number;
  }[];
  scope: string;
  episodeId: string;
  version: number;
  revisionId: string;
  href: string;
  /** 这一集要做哪些图还没整理过，缺图名单按分镜里出镜的人和地点估。 */
  assetsUnlisted?: boolean;
  warnings: Array<{
    cardId: string;
    name: string;
    kind: "character" | "location" | "prop";
    message: string;
  }>;
}
export interface VideoBoardWorkspace {
  episodeSource?: EpisodeBoardSource;
  id: string;
  version: number;
  document: VideoBoardDocument;
  history: Array<{ version: number; createdAt: string }>;
  assets: AssetSetMember[];
}
export const emptyVideoBoardDocument = (): VideoBoardDocument => ({
  name: "视频画板",
  defaults: { duration: 8, aspectRatio: "9:16" },
  cards: [],
});
// 文件/浏览器兼容接口保持同一个引用类型，避免选择器与保存各自解释别名。
export type VideoBoardImageReference = VideoBoardReference;
