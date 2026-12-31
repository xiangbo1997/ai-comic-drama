/**
 * 由补充 SQL 建立、不在 schema.prisma 里声明的数据表。
 *
 * 必须登记在这里：`prisma db push` 会删除数据库里有、schema 里没有的表，
 * 登记后 Prisma 不再改动它们。新增这类表时同时更新 scripts/db-push.mjs 的
 * 执行清单；tests/db-external-tables.test.ts 会核对两处是否一致。
 */
export const EXTERNAL_TABLES = [
  "VideoBoard",
  "VideoBoardRevision",
  "VideoBoardOperation",
  "VideoCard",
  "VideoCardRevision",
  "VideoCardInputRevision",
  "VideoBoardGeneration",
  "VideoBoardCandidate",
  "VideoBoardAttempt",
  "VideoBoardRetry",
  "VideoBoardUpload",
  "VideoBoardAdoption",
  "VideoBoardArtifact",
  "VideoBoardOptimization",
  "VideoBoardVoiceJob",
  "VideoBoardVoiceLine",
  "VideoQualityReview",
  "DirectorPlanItem",
  "StoryBible",
  "SceneIntent",
  "ArtifactDependency",
  "DirectorMemory",
];
