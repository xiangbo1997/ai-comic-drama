-- 只新增主导演请求快照，不改写既有对话、作品或生成任务。
ALTER TABLE "AssistantRequest" ADD COLUMN "director" JSONB;
