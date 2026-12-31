import { z } from "zod";
import { checkTextSafety } from "@/lib/content-safety";
import { prisma } from "@/lib/prisma";
import { hasCurrentFinalReview } from "@/lib/screenplay/contracts";
import { screenplayScenes } from "@/lib/screenplay/scenes";
import { performanceScenes } from "@/lib/screenplay/script-highlight";
import type { WritingSnapshot } from "@/lib/screenplay/types";

export const REPORT_KIND = "creation_director_report";
const sentence = z.string().trim().min(2).max(350);
const position = z.object({
  episode: z.number().int().positive(),
  scene: z.number().int().positive(),
  quote: sentence,
});
const recommendation = position.extend({ problem: sentence, fix: sentence });
const reading = z.object({
  highlights: z
    .array(position.extend({ reason: sentence }))
    .min(1)
    .max(2),
  advice: recommendation.optional(),
});
const handoff = reading.extend({
  workspaceId: z.string(),
  version: z.number().int(),
  finalReviewId: z.string(),
  scripts: z.array(
    z.object({
      episode: z.number().int(),
      unitKey: z.string(),
      revisionId: z.string(),
      contentHash: z.string(),
    })
  ),
});
type Reading = z.infer<typeof reading>;
export type HandoffReport = {
  requestId: string;
  text: string;
  highlights: string[];
  advice?: z.infer<typeof recommendation>;
};

const label = (ref: z.infer<typeof position>) =>
  `第${ref.episode}集第${ref.scene}场，「${ref.quote}」。`;

function formatReading(count: number, notes: Reading) {
  const highlights = notes.highlights.map(
    (h) => "最该读" + label(h) + h.reason
  );
  const w = notes.advice;
  const text = [
    `全剧 ${count} 集已写完并通过终审。`,
    ...highlights,
    ...(w ? ["最弱的一处在" + label(w) + w.problem + " 建议" + w.fix] : []),
  ].join("\n");
  return { text, highlights, ...(w && { advice: w }) };
}

function bindings(draft: WritingSnapshot) {
  return draft.units.map((u) => {
    const script = draft.artifacts.find(
      (a) => a.kind === "script" && a.unitKey === u.key
    );
    return {
      episode: u.order,
      unitKey: u.key,
      revisionId: script?.revisionId ?? "",
      contentHash: script?.contentHash ?? "",
    };
  });
}

// 模型按本次阅读的连续序号返回，入库与按钮始终使用正文原集号、场号。
export function finishedScriptReading(draft: WritingSnapshot, notes: Reading) {
  return {
    text: formatReading(draft.units.length, notes).text,
    handoff: {
      ...notes,
      workspaceId: draft.id,
      version: draft.version,
      finalReviewId: draft.finalReview?.id ?? "",
      scripts: bindings(draft),
    },
  };
}

// 仅识别旧投递器的固定排版。对话回合及任何手输文字不进入此路径。
function legacyReading(text: string) {
  const lines = text.split("\n");
  if (lines.length < 3 || lines.length > 4) return;
  const weak = lines
    .at(-1)
    ?.match(/^最弱的一处在第(\d+)集第(\d+)场，「(.+?)」。(.+?) 建议(.+)$/u);
  if (!weak || weak[5].includes(" 建议") || weak[4].includes("」。")) return;
  const highlights = lines.slice(1, -1).map((line) => {
    const h = line.match(/^最该读第(\d+)集第(\d+)场，「(.+?)」。(.+)$/u);
    return (
      h && {
        episode: Number(h[1]),
        scene: Number(h[2]),
        quote: h[3],
        reason: h[4],
      }
    );
  });
  return reading.safeParse({
    highlights,
    advice: {
      episode: Number(weak[1]),
      scene: Number(weak[2]),
      quote: weak[3],
      problem: weak[4],
      fix: weak[5],
    },
  }).data;
}

function located(draft: WritingSnapshot, ref: z.infer<typeof position>) {
  const units = draft.units.filter((u) => u.order === ref.episode);
  if (units.length !== 1) return false;
  const script = draft.artifacts.find(
    (a) => a.kind === "script" && a.unitKey === units[0].key
  );
  if (!script) return false;
  const scenes = screenplayScenes(script.text).filter(
    (s) => s.episode === ref.episode && s.scene === ref.scene
  );
  if (scenes.length !== 1) return false;
  const text = scenes[0].text;
  const start = text.indexOf(ref.quote);
  return (
    start >= 0 &&
    text.indexOf(ref.quote, start + 1) === -1 &&
    performanceScenes(script.text, ref.episode, ref.quote).some(
      (s) => s.scene === ref.scene
    )
  );
}

type Delivery = {
  eventId: string;
  requestId: string;
  deliveredRequest: string | null;
  text: string;
  handoff: unknown;
};

/** 同版交稿只读取已投递的终审事件，可供会话展示及提交时再次核对。 */
export async function readHandoffReport(
  userId: string,
  runId: string,
  thread: string,
  sessionId: string | undefined,
  draft: WritingSnapshot,
  db: Pick<typeof prisma, "$queryRaw"> = prisma
): Promise<HandoffReport | undefined> {
  if (!draft.finalReview?.id || !hasCurrentFinalReview(draft)) return;
  const [row] = await db.$queryRaw<Delivery[]>`
    SELECT e.id AS "eventId", t.input->>'requestId' AS "requestId",
      e."nextSteps"->>'requestId' AS "deliveredRequest", t.output->'receipt'->>'text' AS text,
      t.output->'handoff' AS handoff
    FROM "DirectorEvent" e JOIN "DirectorRun" d ON d.id=e."directorRunId"
    JOIN "WritingWorkspace" w ON w.id=e.result->>'workspaceId' AND w."userId"=d."userId"
      AND w.version::text=e.result->>'version' AND w."deletedAt" IS NULL
    JOIN "WritingJob" j ON j.id=e.result->>'jobId' AND j."userId"=d."userId"
      AND j."workspaceId"=e.result->>'workspaceId' AND j.status='SUCCEEDED'
      AND (j.action='final_review' OR (j.action='review' AND j."artifactKind"='script'))
    JOIN "GenerationTask" t ON t.type='SCRIPT_PARSE' AND t.status='COMPLETED'
      AND t.input->>'kind'=${REPORT_KIND} AND t.input->>'userId'=d."userId"
      AND t.input->>'thread'=e.result->>'thread'
      AND t.input->>'sessionId' IS NOT DISTINCT FROM e.result->>'sessionId'
      AND t.output->>'runId'=d.context->>'creationId'
      AND t.input->>'requestId' LIKE ('director-wake:' || e.id || '%')
      AND t.input->>'requestId' NOT LIKE '%:pending'
    WHERE d."userId"=${userId} AND d.context->>'kind'='creation-v2' AND d.context->>'creationId'=${runId}
      AND e."actionTaken"='writing_result' AND e.result->>'status'='completed'
      AND e.result->>'workspaceId'=${draft.id} AND e.result->>'version'=${String(draft.version)}
      AND e.result->>'thread'=${thread} AND e.result->>'sessionId' IS NOT DISTINCT FROM ${sessionId ?? null}::text
      AND e."nextSteps"->>'delivered'='true'
    ORDER BY e.sequence DESC,t."createdAt" DESC,t.id DESC LIMIT 1`;
  if (!row || !row.text || row.text.length > 4000 || !row.requestId) return;
  const prefix = "director-wake:" + row.eventId;
  if (row.deliveredRequest && row.deliveredRequest !== row.requestId) return;
  if (
    !row.requestId.startsWith(prefix) ||
    (row.requestId !== prefix &&
      !z.uuid().safeParse(row.requestId.slice(prefix.length)).success)
  )
    return;
  let notes: Reading | undefined;
  if (row.handoff !== null) {
    const saved = handoff.safeParse(row.handoff).data;
    if (
      !saved ||
      saved.workspaceId !== draft.id ||
      saved.version !== draft.version ||
      saved.finalReviewId !== draft.finalReview.id ||
      JSON.stringify(saved.scripts) !== JSON.stringify(bindings(draft))
    )
      return;
    notes = saved;
  } else notes = legacyReading(row.text);
  if (
    !notes ||
    !checkTextSafety(row.text).safe ||
    notes.highlights.some((h) => !located(draft, h)) ||
    (notes.advice && !located(draft, notes.advice))
  )
    return;
  const result = formatReading(draft.units.length, notes);
  if (result.text !== row.text) return;
  return { requestId: row.requestId, ...result };
}
