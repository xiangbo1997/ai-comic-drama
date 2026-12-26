import { Prisma } from "@prisma/client";
// 创作 Agent 为本集制作追加的交付约定。历史视频没有单独的静音标记，须同时核实服务端回执。
export const CREATION_PICTURE_ONLY =
  "仅生成无声画面，不生成音乐、人声、音效和字幕。对白用于指导人物表演与口型。参考图只作身份和空间对照，不拼图、不分屏。";

// 普通画板也能写入同样的文字。首次检测和历史复查都须核对本次制作的确认回执，排除仅报价的对话。
export const confirmedCreation = () => Prisma.sql`EXISTS (
  SELECT 1 FROM "GenerationTask" t WHERE g."operationId"='creation:'||(t.input->>'requestId')
    AND t.status='COMPLETED' AND t.type='SCRIPT_PARSE'
    AND t.input->>'kind'='creation_conversation_turn' AND t.input->>'userId'=g."userId"
    AND t.output->>'screenplayIntent'='confirm_quote' AND t.output#>'{receipt,pending}' IS NULL
    AND t.output#>>'{receipt,episodeBoard,projectId}'=g."projectId"
    AND t.output#>>'{receipt,intent,command}' IN ('video','export')
)`;
