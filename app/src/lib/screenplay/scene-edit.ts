import { boardSelectionZ } from "../storyboard-edit";
import { z } from "zod";
const key = z.string().min(1).max(128);
const ordinal = z.number().int().positive();
export const SceneSelectionZ = z
  .object({
    workspaceId: key,
    revisionId: key,
    episode: ordinal,
    scene: ordinal,
    start: z.number().int().nonnegative(),
    end: ordinal,
    digest: z.string().regex(/^[\da-f]{64}$/),
  })
  .strict();
export const ScriptEditorZ = z
  .object({
    workspaceId: key,
    episode: ordinal.optional(),
    revisionId: key.optional(),
    board: boardSelectionZ.optional(),
    /** 视频页正在看第几段。 */
    clip: ordinal.optional(),
    /** 在剪辑页看的是从头数的第几段。 */
    cut: ordinal.optional(),
    selection: SceneSelectionZ.optional(),
    dirty: z.boolean(),
    dirtyScenes: z.array(ordinal).max(500),
    dirtyEpisode: z.boolean().optional(),
  })
  .strict();
export const EditChoiceZ = z.discriminatedUnion("action", [
  z.object({ jobId: key, action: z.literal("review") }).strict(),
  z
    .object({
      jobId: key,
      action: z.literal("choose"),
      accept: z.array(z.number().int().nonnegative()).max(10000),
    })
    .strict(),
  z
    .object({ jobId: key, action: z.literal("undo"), preview: key.optional() })
    .strict(),
]);
export type SceneSelection = z.infer<typeof SceneSelectionZ> & {
  wholeEpisode?: true;
};
export type ScriptEditor = z.infer<typeof ScriptEditorZ>;
export type EditChoice = z.infer<typeof EditChoiceZ>;
export type SceneEdit = {
  selection: SceneSelection;
  changes: { before: string[]; after: string[]; line: number }[];
  impacts: string[];
  status: "candidate" | "applied" | "rejected" | "restored";
  appliedId?: string;
  unitKey?: string;
  reviewJobId?: string;
  accepted?: number[];
};
export type SceneEditCard = SceneEdit & { jobId: string };
