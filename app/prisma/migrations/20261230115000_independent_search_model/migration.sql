BEGIN;
SET LOCAL lock_timeout = '5s';

CREATE TABLE "UserSearchConfig" (
    "userId" TEXT PRIMARY KEY REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE,
    "baseUrl" TEXT NOT NULL,
    "apiKey" TEXT NOT NULL,
    "apiKeyIv" TEXT NOT NULL,
    "model" TEXT NOT NULL,
    "reasoningEffort" TEXT NOT NULL DEFAULT 'auto',
    "isEnabled" BOOLEAN NOT NULL DEFAULT true,
    "testStatus" "TestStatus",
    "lastTestedAt" TIMESTAMP(3),
    "testMessage" TEXT,
    "updatedAt" TIMESTAMP(3) NOT NULL
);

-- 沿用此前实际生效的联网设置，优先已验证、启用且默认的配置。只复制密文。
WITH candidates AS (
    SELECT c.*, COALESCE(NULLIF(c."customBaseUrl", ''), p."baseUrl") AS gateway,
           COALESCE(NULLIF(c."extraConfig"->>'webSearchModel', ''), c."selectedModel") AS search_model,
           c."isEnabled" AND p."isActive" AS enabled,
           COALESCE(c."testStatus" = 'SUCCESS' AND c."lastTestedAt" >= p."updatedAt", false) AS verified
    FROM "UserAIConfig" c JOIN "AIProvider" p ON c."providerId" = p.id
    WHERE c."extraConfig"->>'webSearchTransport' = 'responses'
      AND p.category = 'LLM' AND (NOT p."isCustom" OR p."userId" = c."userId")
      AND COALESCE(c."apiProtocol", p."apiProtocol", 'openai') = 'openai'
)
INSERT INTO "UserSearchConfig"
    ("userId", "baseUrl", "apiKey", "apiKeyIv", "model", "reasoningEffort", "isEnabled", "testStatus", "lastTestedAt", "updatedAt")
SELECT DISTINCT ON ("userId") "userId", rtrim(gateway, '/'), "apiKey", "apiKeyIv", search_model,
       COALESCE("extraConfig"->>'webSearchReasoningEffort', 'auto'), enabled,
       CASE WHEN verified THEN "testStatus" END, CASE WHEN verified THEN "lastTestedAt" END,
       CASE WHEN verified THEN "lastTestedAt" ELSE CURRENT_TIMESTAMP END
FROM candidates
WHERE gateway <> '' AND search_model <> ''
ORDER BY "userId", enabled DESC, verified DESC, "isDefault" DESC, "createdAt", id;

-- 旧版同模型的探测仅证明搜索通过，不能当作文字连接成功。
UPDATE "UserAIConfig" SET "testStatus" = NULL, "lastTestedAt" = NULL
WHERE "extraConfig"->>'webSearchTransport' = 'responses'
  AND (COALESCE("extraConfig"->>'webSearchModel', '') IN ('', "selectedModel") OR "testStatus" = 'FAILED');
COMMIT;
