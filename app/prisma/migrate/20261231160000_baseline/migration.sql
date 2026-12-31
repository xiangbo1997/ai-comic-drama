-- 基线：2026-12-31 的完整数据库结构，由 schema.prisma 和 scripts/db-push.mjs 的补充 SQL 合成。
-- 现有数据库不执行本文件，用 pnpm db:migrate adopt 接入。提交后不要修改。


-- CreateEnum
CREATE TYPE "UserRole" AS ENUM ('USER', 'ADMIN', 'SUPER_ADMIN');

-- CreateEnum
CREATE TYPE "UserStatus" AS ENUM ('ACTIVE', 'BANNED');

-- CreateEnum
CREATE TYPE "ProjectStatus" AS ENUM ('DRAFT', 'PROCESSING', 'COMPLETED', 'FAILED');

-- CreateEnum
CREATE TYPE "GenerationStatus" AS ENUM ('PENDING', 'PROCESSING', 'COMPLETED', 'FAILED');

-- CreateEnum
CREATE TYPE "TaskType" AS ENUM ('SCRIPT_PARSE', 'IMAGE_GENERATE', 'VIDEO_GENERATE', 'AUDIO_GENERATE', 'EXPORT');

-- CreateEnum
CREATE TYPE "InvitationStatus" AS ENUM ('PENDING', 'COMPLETED', 'EXPIRED');

-- CreateEnum
CREATE TYPE "OrderType" AS ENUM ('CREDITS', 'SUBSCRIPTION');

-- CreateEnum
CREATE TYPE "OrderStatus" AS ENUM ('PENDING', 'PAID', 'CANCELLED', 'REFUNDED', 'EXPIRED');

-- CreateEnum
CREATE TYPE "PaymentMethod" AS ENUM ('WECHAT', 'ALIPAY', 'STRIPE');

-- CreateEnum
CREATE TYPE "SubscriptionStatus" AS ENUM ('ACTIVE', 'CANCELLED', 'EXPIRED', 'PAST_DUE');

-- CreateEnum
CREATE TYPE "AICategory" AS ENUM ('LLM', 'IMAGE', 'VIDEO', 'TTS');

-- CreateEnum
CREATE TYPE "TestStatus" AS ENUM ('SUCCESS', 'FAILED', 'PENDING');

-- CreateEnum
CREATE TYPE "AuthType" AS ENUM ('API_KEY', 'CHATGPT_TOKEN', 'OAUTH');

-- CreateEnum
CREATE TYPE "ConcurrencyMode" AS ENUM ('SERIAL', 'PARALLEL');

-- CreateEnum
CREATE TYPE "WorkflowStatus" AS ENUM ('PENDING', 'RUNNING', 'COMPLETED', 'FAILED', 'PAUSED');

-- CreateEnum
CREATE TYPE "DirectorMode" AS ENUM ('DISCUSS', 'INSPECT', 'PLAN', 'MUTATE', 'PRODUCE', 'REVIEW', 'RECOVER', 'DELIVER');

-- CreateEnum
CREATE TYPE "DirectorStage" AS ENUM ('CONVERSATION', 'REQUIREMENTS', 'STORY', 'WRITING', 'STORYBOARD', 'ASSETS', 'PRODUCTION', 'REVIEW', 'DELIVERY');

-- CreateEnum
CREATE TYPE "DirectorRunStatus" AS ENUM ('PENDING', 'RUNNING', 'COMPLETED', 'FAILED', 'PAUSED');

-- CreateEnum
CREATE TYPE "DirectorEventType" AS ENUM ('INITIATED', 'DECISION_MADE', 'TOOL_EXECUTED', 'ACTION_TAKEN', 'RESULT_RECEIVED', 'CHECKPOINT_SAVED', 'QUALITY_ISSUE', 'CORRECTION_MADE', 'REGENERATE', 'APPROVED', 'REJECTED', 'USER_NOTIFIED', 'USER_RESPONSE', 'MODE_CHANGED', 'STAGE_CHANGED', 'PAUSED_BY_SYSTEM', 'RESUMED', 'COMPLETED_SUCCESS', 'COMPLETED_FAIL');

-- CreateTable
CREATE TABLE "User" (
    "id" TEXT NOT NULL,
    "email" TEXT NOT NULL,
    "password" TEXT,
    "name" TEXT,
    "image" TEXT,
    "emailVerified" TIMESTAMP(3),
    "credits" INTEGER NOT NULL DEFAULT 300,
    "inviteCode" TEXT NOT NULL,
    "invitedBy" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "banReason" TEXT,
    "bannedAt" TIMESTAMP(3),
    "lastLoginAt" TIMESTAMP(3),
    "role" "UserRole" NOT NULL DEFAULT 'USER',
    "status" "UserStatus" NOT NULL DEFAULT 'ACTIVE',

    CONSTRAINT "User_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "McpApiKey" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "keyHash" TEXT NOT NULL,
    "keyPrefix" TEXT NOT NULL,
    "lastUsedAt" TIMESTAMP(3),
    "expiresAt" TIMESTAMP(3),
    "revokedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "McpApiKey_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "AdminAuditLog" (
    "id" TEXT NOT NULL,
    "actorId" TEXT NOT NULL,
    "action" TEXT NOT NULL,
    "targetType" TEXT NOT NULL,
    "targetId" TEXT,
    "before" JSONB,
    "after" JSONB,
    "note" TEXT,
    "ip" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "AdminAuditLog_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "SystemConfig" (
    "key" TEXT NOT NULL,
    "value" JSONB NOT NULL,
    "description" TEXT,
    "updatedById" TEXT,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "SystemConfig_pkey" PRIMARY KEY ("key")
);

-- CreateTable
CREATE TABLE "CreditTransaction" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "delta" INTEGER NOT NULL,
    "balanceAfter" INTEGER NOT NULL,
    "type" TEXT NOT NULL,
    "source" TEXT,
    "sourceId" TEXT,
    "note" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "CreditTransaction_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Checkin" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "date" DATE NOT NULL,
    "credits" INTEGER NOT NULL DEFAULT 5,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "Checkin_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Account" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "type" TEXT NOT NULL,
    "provider" TEXT NOT NULL,
    "providerAccountId" TEXT NOT NULL,
    "refresh_token" TEXT,
    "access_token" TEXT,
    "expires_at" INTEGER,
    "token_type" TEXT,
    "scope" TEXT,
    "id_token" TEXT,
    "session_state" TEXT,

    CONSTRAINT "Account_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Session" (
    "id" TEXT NOT NULL,
    "sessionToken" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "expires" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Session_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "VerificationToken" (
    "identifier" TEXT NOT NULL,
    "token" TEXT NOT NULL,
    "expires" TIMESTAMP(3) NOT NULL
);

-- CreateTable
CREATE TABLE "Series" (
    "id" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "description" TEXT,
    "worldview" TEXT,
    "protagonist" TEXT,
    "genre" TEXT,
    "style" TEXT NOT NULL DEFAULT 'anime',
    "aspectRatio" TEXT NOT NULL DEFAULT '9:16',
    "storyBible" JSONB NOT NULL DEFAULT '{}',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "userId" TEXT NOT NULL,

    CONSTRAINT "Series_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Project" (
    "id" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "description" TEXT,
    "status" "ProjectStatus" NOT NULL DEFAULT 'DRAFT',
    "inputText" TEXT,
    "style" TEXT NOT NULL DEFAULT 'anime',
    "aspectRatio" TEXT NOT NULL DEFAULT '9:16',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "userId" TEXT NOT NULL,
    "generationParams" JSONB NOT NULL DEFAULT '{}',
    "coverImageUrl" TEXT,
    "episodeNumber" INTEGER,
    "seriesId" TEXT,

    CONSTRAINT "Project_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "AssistantThread" (
    "id" TEXT NOT NULL,
    "scopeKey" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "seriesId" TEXT,
    "projectId" TEXT,
    "memoryContent" TEXT NOT NULL DEFAULT '',
    "memoryVersion" INTEGER NOT NULL DEFAULT 0,
    "leaseToken" TEXT,
    "leaseExpiresAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "AssistantThread_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "AssistantRequest" (
    "id" TEXT NOT NULL,
    "threadId" TEXT NOT NULL,
    "requestId" TEXT NOT NULL,
    "fingerprint" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'PROCESSING',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "director" JSONB,

    CONSTRAINT "AssistantRequest_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "AssistantMessage" (
    "id" TEXT NOT NULL,
    "threadId" TEXT NOT NULL,
    "requestId" TEXT NOT NULL,
    "role" TEXT NOT NULL,
    "content" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "AssistantMessage_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ProjectLocation" (
    "id" TEXT NOT NULL,
    "projectId" TEXT NOT NULL,
    "locationKey" TEXT NOT NULL,
    "description" TEXT,
    "imageUrl" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ProjectLocation_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ShortDramaScript" (
    "id" TEXT NOT NULL,
    "projectId" TEXT NOT NULL,
    "filmTitle" TEXT,
    "genre" TEXT,
    "durationSec" INTEGER NOT NULL DEFAULT 90,
    "aspectRatio" TEXT NOT NULL DEFAULT '9:16',
    "style" TEXT NOT NULL DEFAULT 'anime',
    "protagonist" TEXT,
    "worldview" TEXT,
    "scriptDoc" JSONB NOT NULL DEFAULT '{}',
    "storyboard" JSONB,
    "gridImageUrl" TEXT,
    "version" INTEGER NOT NULL DEFAULT 1,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ShortDramaScript_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Scene" (
    "id" TEXT NOT NULL,
    "order" INTEGER NOT NULL,
    "shotType" TEXT,
    "description" TEXT NOT NULL,
    "dialogue" TEXT,
    "narration" TEXT,
    "emotion" TEXT,
    "duration" INTEGER NOT NULL DEFAULT 3,
    "imageUrl" TEXT,
    "videoUrl" TEXT,
    "audioUrl" TEXT,
    "imageStatus" "GenerationStatus" NOT NULL DEFAULT 'PENDING',
    "videoStatus" "GenerationStatus" NOT NULL DEFAULT 'PENDING',
    "audioStatus" "GenerationStatus" NOT NULL DEFAULT 'PENDING',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "projectId" TEXT NOT NULL,
    "selectedCharacterId" TEXT,
    "selectedCharacterIds" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "actionBeat" TEXT,
    "beatType" TEXT,
    "cameraAngle" TEXT,
    "cameraMovement" TEXT,
    "characterOutfits" JSONB,
    "colorPalette" TEXT,
    "composition" TEXT,
    "isClimax" BOOLEAN NOT NULL DEFAULT false,
    "lighting" TEXT,
    "locationKey" TEXT,
    "ttsSpeed" DOUBLE PRECISION NOT NULL DEFAULT 1.1,
    "videoLinkNext" BOOLEAN NOT NULL DEFAULT false,
    "screenSide" JSONB,

    CONSTRAINT "Scene_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Character" (
    "id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "gender" TEXT,
    "age" TEXT,
    "description" TEXT,
    "voiceId" TEXT,
    "voiceProvider" TEXT,
    "referenceImages" TEXT[],
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "userId" TEXT NOT NULL,
    "canonicalImageUrl" TEXT,

    CONSTRAINT "Character_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "CharacterAppearance" (
    "id" TEXT NOT NULL,
    "characterId" TEXT NOT NULL,
    "hairStyle" TEXT,
    "hairColor" TEXT,
    "faceShape" TEXT,
    "eyeColor" TEXT,
    "bodyType" TEXT,
    "height" TEXT,
    "skinTone" TEXT,
    "clothingPresets" JSONB,
    "accessories" TEXT,
    "freeText" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "asymmetry" TEXT,
    "defaultOutfit" TEXT,
    "eyeHighlight" TEXT,
    "hairParting" TEXT,
    "headToBodyRatio" TEXT,
    "outfitDetails" TEXT,

    CONSTRAINT "CharacterAppearance_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "CharacterReferenceAsset" (
    "id" TEXT NOT NULL,
    "characterId" TEXT NOT NULL,
    "url" TEXT NOT NULL,
    "sourceType" TEXT NOT NULL DEFAULT 'upload',
    "isCanonical" BOOLEAN NOT NULL DEFAULT false,
    "pose" TEXT,
    "qualityScore" DOUBLE PRECISION,
    "mimeType" TEXT,
    "width" INTEGER,
    "height" INTEGER,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "CharacterReferenceAsset_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "CharacterLook" (
    "id" TEXT NOT NULL,
    "characterId" TEXT NOT NULL,
    "outfitKey" TEXT NOT NULL,
    "outfitDesc" TEXT NOT NULL,
    "imageUrl" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "CharacterLook_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "CharacterFaceEmbedding" (
    "id" TEXT NOT NULL,
    "characterId" TEXT NOT NULL,
    "embedding" DOUBLE PRECISION[],
    "modelVersion" TEXT NOT NULL,
    "sourceAssetId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "CharacterFaceEmbedding_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Tag" (
    "id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "category" TEXT,
    "color" TEXT,
    "order" INTEGER NOT NULL DEFAULT 0,
    "isSystem" BOOLEAN NOT NULL DEFAULT false,
    "userId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "Tag_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "CharacterTag" (
    "characterId" TEXT NOT NULL,
    "tagId" TEXT NOT NULL,

    CONSTRAINT "CharacterTag_pkey" PRIMARY KEY ("characterId","tagId")
);

-- CreateTable
CREATE TABLE "ProjectCharacter" (
    "id" TEXT NOT NULL,
    "projectId" TEXT NOT NULL,
    "characterId" TEXT NOT NULL,

    CONSTRAINT "ProjectCharacter_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "SceneCharacter" (
    "id" TEXT NOT NULL,
    "sceneId" TEXT NOT NULL,
    "characterId" TEXT NOT NULL,
    "dialogue" TEXT,

    CONSTRAINT "SceneCharacter_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "GenerationTask" (
    "id" TEXT NOT NULL,
    "type" "TaskType" NOT NULL,
    "status" "GenerationStatus" NOT NULL DEFAULT 'PENDING',
    "input" JSONB NOT NULL,
    "output" JSONB,
    "error" TEXT,
    "cost" INTEGER NOT NULL DEFAULT 0,
    "projectId" TEXT,
    "sceneId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "startedAt" TIMESTAMP(3),
    "completedAt" TIMESTAMP(3),

    CONSTRAINT "GenerationTask_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "GenerationAttempt" (
    "id" TEXT NOT NULL,
    "taskId" TEXT NOT NULL,
    "attemptNumber" INTEGER NOT NULL,
    "provider" TEXT NOT NULL,
    "model" TEXT NOT NULL,
    "strategy" TEXT NOT NULL,
    "seed" INTEGER,
    "referenceAssetIds" TEXT[],
    "similarityScores" JSONB,
    "faceCount" INTEGER,
    "passedValidation" BOOLEAN,
    "failureReason" TEXT,
    "outputUrl" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "isCurrent" BOOLEAN NOT NULL DEFAULT false,
    "note" TEXT,
    "sceneId" TEXT,

    CONSTRAINT "GenerationAttempt_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Invitation" (
    "id" TEXT NOT NULL,
    "inviterId" TEXT NOT NULL,
    "inviteeId" TEXT NOT NULL,
    "inviteeEmail" TEXT NOT NULL,
    "credits" INTEGER NOT NULL DEFAULT 50,
    "status" "InvitationStatus" NOT NULL DEFAULT 'PENDING',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "completedAt" TIMESTAMP(3),

    CONSTRAINT "Invitation_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Order" (
    "id" TEXT NOT NULL,
    "orderNo" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "type" "OrderType" NOT NULL,
    "productId" TEXT NOT NULL,
    "productName" TEXT NOT NULL,
    "amount" DECIMAL(10,2) NOT NULL,
    "credits" INTEGER NOT NULL,
    "status" "OrderStatus" NOT NULL DEFAULT 'PENDING',
    "paymentMethod" "PaymentMethod",
    "paymentId" TEXT,
    "paidAt" TIMESTAMP(3),
    "subscriptionId" TEXT,
    "expiresAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Order_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Subscription" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "planId" TEXT NOT NULL,
    "planName" TEXT NOT NULL,
    "status" "SubscriptionStatus" NOT NULL DEFAULT 'ACTIVE',
    "currentPeriodStart" TIMESTAMP(3) NOT NULL,
    "currentPeriodEnd" TIMESTAMP(3) NOT NULL,
    "creditsPerPeriod" INTEGER NOT NULL,
    "lastCreditAt" TIMESTAMP(3),
    "cancelledAt" TIMESTAMP(3),
    "cancelReason" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Subscription_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "AIProvider" (
    "id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "slug" TEXT NOT NULL,
    "category" "AICategory" NOT NULL,
    "description" TEXT,
    "baseUrl" TEXT,
    "models" JSONB NOT NULL,
    "configSchema" JSONB,
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "sortOrder" INTEGER NOT NULL DEFAULT 0,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "apiProtocol" TEXT,
    "isCustom" BOOLEAN NOT NULL DEFAULT false,
    "userId" TEXT,

    CONSTRAINT "AIProvider_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "UserAIConfig" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "providerId" TEXT NOT NULL,
    "apiKey" TEXT NOT NULL,
    "apiKeyIv" TEXT NOT NULL,
    "extraConfig" JSONB,
    "selectedModel" TEXT,
    "isEnabled" BOOLEAN NOT NULL DEFAULT true,
    "isDefault" BOOLEAN NOT NULL DEFAULT false,
    "lastTestedAt" TIMESTAMP(3),
    "testStatus" "TestStatus",
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "apiProtocol" TEXT,
    "authType" "AuthType" NOT NULL DEFAULT 'API_KEY',
    "customBaseUrl" TEXT,
    "customModels" JSONB,
    "tokenExpiresAt" TIMESTAMP(3),

    CONSTRAINT "UserAIConfig_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "UserSearchConfig" (
    "userId" TEXT NOT NULL,
    "baseUrl" TEXT NOT NULL,
    "apiKey" TEXT NOT NULL,
    "apiKeyIv" TEXT NOT NULL,
    "model" TEXT NOT NULL,
    "reasoningEffort" TEXT NOT NULL DEFAULT 'auto',
    "isEnabled" BOOLEAN NOT NULL DEFAULT true,
    "testStatus" "TestStatus",
    "lastTestedAt" TIMESTAMP(3),
    "testMessage" TEXT,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "UserSearchConfig_pkey" PRIMARY KEY ("userId")
);

-- CreateTable
CREATE TABLE "UserGenerationPreference" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "defaultLLM" TEXT,
    "defaultImage" TEXT,
    "defaultVideo" TEXT,
    "defaultTTS" TEXT,
    "concurrencyMode" "ConcurrencyMode" NOT NULL DEFAULT 'PARALLEL',
    "maxConcurrent" INTEGER NOT NULL DEFAULT 3,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "UserGenerationPreference_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "WorkflowRun" (
    "id" TEXT NOT NULL,
    "projectId" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "status" "WorkflowStatus" NOT NULL DEFAULT 'PENDING',
    "currentStep" TEXT,
    "config" JSONB NOT NULL,
    "artifacts" JSONB NOT NULL DEFAULT '{}',
    "error" TEXT,
    "startedAt" TIMESTAMP(3),
    "completedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "WorkflowRun_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "WorkflowStepRun" (
    "id" TEXT NOT NULL,
    "workflowRunId" TEXT NOT NULL,
    "step" TEXT NOT NULL,
    "agentName" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'pending',
    "input" JSONB,
    "output" JSONB,
    "reasoning" TEXT,
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "tokensUsed" INTEGER NOT NULL DEFAULT 0,
    "error" TEXT,
    "startedAt" TIMESTAMP(3),
    "completedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "WorkflowStepRun_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "WritingWorkspace" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "operationId" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "settings" JSONB NOT NULL,
    "version" INTEGER NOT NULL DEFAULT 1,
    "status" TEXT NOT NULL DEFAULT 'idle',
    "runMode" TEXT NOT NULL DEFAULT 'step',
    "runEpoch" INTEGER NOT NULL DEFAULT 0,
    "activeJobId" TEXT,
    "budgetLimit" INTEGER NOT NULL DEFAULT 300,
    "budgetUsed" INTEGER NOT NULL DEFAULT 0,
    "authorSnapshot" JSONB,
    "error" TEXT,
    "deletedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "WritingWorkspace_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "WritingUnit" (
    "id" TEXT NOT NULL,
    "workspaceId" TEXT NOT NULL,
    "key" TEXT NOT NULL,
    "order" INTEGER NOT NULL,
    "title" TEXT NOT NULL,
    "unitType" TEXT NOT NULL,
    "parentKey" TEXT,
    "summary" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "WritingUnit_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "WritingArtifact" (
    "id" TEXT NOT NULL,
    "workspaceId" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "unitKey" TEXT NOT NULL DEFAULT 'global',
    "version" INTEGER NOT NULL DEFAULT 0,
    "locked" BOOLEAN NOT NULL DEFAULT false,
    "stale" BOOLEAN NOT NULL DEFAULT false,
    "confirmed" BOOLEAN NOT NULL DEFAULT false,
    "projectionStatus" TEXT NOT NULL DEFAULT 'current',
    "currentRevisionId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "WritingArtifact_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "WritingRevision" (
    "id" TEXT NOT NULL,
    "artifactId" TEXT NOT NULL,
    "number" INTEGER NOT NULL,
    "content" JSONB NOT NULL,
    "text" TEXT NOT NULL,
    "contentHash" TEXT NOT NULL,
    "dependenciesHash" TEXT NOT NULL,
    "inputManifest" JSONB NOT NULL,
    "source" TEXT NOT NULL,
    "jobId" TEXT,
    "candidate" BOOLEAN NOT NULL DEFAULT false,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "WritingRevision_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "WritingReview" (
    "id" TEXT NOT NULL,
    "revisionId" TEXT NOT NULL,
    "contentHash" TEXT NOT NULL,
    "dependenciesHash" TEXT NOT NULL,
    "status" TEXT NOT NULL,
    "report" JSONB NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "WritingReview_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "WritingJob" (
    "id" TEXT NOT NULL,
    "workspaceId" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "idempotencyKey" TEXT NOT NULL,
    "inputHash" TEXT NOT NULL,
    "action" TEXT NOT NULL,
    "artifactKind" TEXT NOT NULL,
    "unitKey" TEXT NOT NULL DEFAULT 'global',
    "status" TEXT NOT NULL DEFAULT 'QUEUED',
    "baseVersion" INTEGER NOT NULL,
    "targetRevisionId" TEXT,
    "dependenciesHash" TEXT NOT NULL,
    "snapshot" JSONB NOT NULL,
    "runEpoch" INTEGER NOT NULL,
    "fence" INTEGER NOT NULL DEFAULT 0,
    "leaseToken" TEXT,
    "leaseUntil" TIMESTAMP(3),
    "availableAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "stopRequestedAt" TIMESTAMP(3),
    "error" TEXT,
    "resultRevisionId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "WritingJob_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "WritingAttempt" (
    "id" TEXT NOT NULL,
    "jobId" TEXT NOT NULL,
    "number" INTEGER NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'PREPARED',
    "fence" INTEGER NOT NULL,
    "inputHash" TEXT NOT NULL,
    "configId" TEXT NOT NULL,
    "model" TEXT NOT NULL,
    "submissionIntentAt" TIMESTAMP(3),
    "responseSavedAt" TIMESTAMP(3),
    "response" JSONB,
    "errorCode" TEXT,
    "budgetUnits" INTEGER NOT NULL DEFAULT 1,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "WritingAttempt_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "WritingAuthor" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "profile" TEXT NOT NULL,
    "version" INTEGER NOT NULL DEFAULT 1,
    "deletedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "WritingAuthor_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "WritingTagTemplate" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "tags" TEXT[],
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "description" TEXT NOT NULL DEFAULT '',
    "primaryConflictTag" TEXT,
    "technique" TEXT,
    "storyPositioning" TEXT,
    "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "WritingTagTemplate_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "WritingSkill" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "content" TEXT NOT NULL,
    "version" INTEGER NOT NULL DEFAULT 1,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "WritingSkill_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "WritingReference" (
    "id" TEXT NOT NULL,
    "workspaceId" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "text" TEXT NOT NULL,
    "contentHash" TEXT NOT NULL,
    "blocks" JSONB NOT NULL,
    "deletedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "purpose" TEXT NOT NULL DEFAULT 'other',
    "notes" TEXT NOT NULL DEFAULT '',

    CONSTRAINT "WritingReference_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "WritingHandoff" (
    "id" TEXT NOT NULL,
    "workspaceId" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "unitKey" TEXT NOT NULL,
    "sourceRevisionId" TEXT NOT NULL,
    "sourceHash" TEXT NOT NULL,
    "operationKey" TEXT NOT NULL,
    "producerRunId" TEXT,
    "projectId" TEXT,
    "seriesId" TEXT,
    "characterMap" JSONB NOT NULL DEFAULT '{}',
    "status" TEXT NOT NULL DEFAULT 'PREPARED',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "WritingHandoff_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "WritingWorker" (
    "id" TEXT NOT NULL,
    "version" TEXT NOT NULL,
    "heartbeatAt" TIMESTAMP(3) NOT NULL,
    "metadata" JSONB NOT NULL DEFAULT '{}',

    CONSTRAINT "WritingWorker_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "LibraryAsset" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "version" INTEGER NOT NULL DEFAULT 1,
    "currentRevisionId" TEXT NOT NULL,
    "operationId" TEXT NOT NULL,
    "deletedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "projectId" TEXT,
    "voice" JSONB,

    CONSTRAINT "LibraryAsset_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "LibraryAssetRevision" (
    "id" TEXT NOT NULL,
    "assetId" TEXT NOT NULL,
    "number" INTEGER NOT NULL,
    "definition" JSONB NOT NULL,
    "source" JSONB NOT NULL,
    "contentHash" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "LibraryAssetRevision_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "LibraryAssetVariant" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "assetId" TEXT NOT NULL,
    "revisionId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "axes" JSONB NOT NULL,
    "parentMediaIds" JSONB NOT NULL DEFAULT '[]',
    "selectedMediaId" TEXT,
    "selectionVersion" INTEGER NOT NULL DEFAULT 0,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "role" TEXT NOT NULL DEFAULT 'derived',

    CONSTRAINT "LibraryAssetVariant_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "LibraryAssetMedia" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "variantId" TEXT NOT NULL,
    "objectKey" TEXT NOT NULL,
    "contentHash" TEXT NOT NULL,
    "mimeType" TEXT NOT NULL,
    "width" INTEGER NOT NULL,
    "height" INTEGER NOT NULL,
    "byteSize" INTEGER NOT NULL,
    "technicalStatus" TEXT NOT NULL,
    "source" TEXT NOT NULL,
    "receipt" JSONB NOT NULL DEFAULT '{}',
    "attemptId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "LibraryAssetMedia_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "LibraryAssetSelection" (
    "id" TEXT NOT NULL,
    "variantId" TEXT NOT NULL,
    "mediaId" TEXT NOT NULL,
    "contentHash" TEXT NOT NULL,
    "number" INTEGER NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "LibraryAssetSelection_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "LibraryAssetReview" (
    "id" TEXT NOT NULL,
    "mediaId" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "contentHash" TEXT NOT NULL,
    "scope" JSONB NOT NULL,
    "status" TEXT NOT NULL,
    "aiStatus" TEXT NOT NULL DEFAULT 'unknown',
    "note" TEXT NOT NULL,
    "revokedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "LibraryAssetReview_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "LibraryAssetInstance" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "projectId" TEXT NOT NULL,
    "assetId" TEXT NOT NULL,
    "revisionId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "version" INTEGER NOT NULL DEFAULT 1,
    "operationId" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "LibraryAssetInstance_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "LibraryAssetState" (
    "id" TEXT NOT NULL,
    "instanceId" TEXT NOT NULL,
    "scriptRevisionId" TEXT NOT NULL,
    "occurrenceId" TEXT NOT NULL,
    "storyBranchId" TEXT NOT NULL,
    "storyTime" TEXT NOT NULL,
    "data" JSONB NOT NULL,
    "contentHash" TEXT NOT NULL,
    "parentStateId" TEXT,
    "operationId" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "LibraryAssetState_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "LibraryShotPointer" (
    "sceneId" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "projectId" TEXT NOT NULL,
    "version" INTEGER NOT NULL DEFAULT 0,
    "currentBindingId" TEXT,
    "currentRenderId" TEXT,
    "epoch" INTEGER NOT NULL DEFAULT 0,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "LibraryShotPointer_pkey" PRIMARY KEY ("sceneId")
);

-- CreateTable
CREATE TABLE "LibraryAssetBinding" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "sceneId" TEXT NOT NULL,
    "projectId" TEXT NOT NULL,
    "version" INTEGER NOT NULL,
    "scriptRevisionId" TEXT NOT NULL,
    "occurrenceId" TEXT NOT NULL,
    "storyBranchId" TEXT NOT NULL,
    "storyTime" TEXT NOT NULL,
    "items" JSONB NOT NULL,
    "contentHash" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "LibraryAssetBinding_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "LibraryAssetPlan" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "assetId" TEXT NOT NULL,
    "variantId" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'DRAFT',
    "version" INTEGER NOT NULL DEFAULT 1,
    "baseAssetVersion" INTEGER NOT NULL,
    "baseSelectionVersion" INTEGER NOT NULL,
    "planHash" TEXT NOT NULL,
    "request" JSONB NOT NULL,
    "maxCalls" INTEGER NOT NULL,
    "usedCalls" INTEGER NOT NULL DEFAULT 0,
    "runEpoch" INTEGER NOT NULL DEFAULT 0,
    "confirmationKey" TEXT,
    "error" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "LibraryAssetPlan_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "LibraryAssetJob" (
    "id" TEXT NOT NULL,
    "planId" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "ordinal" INTEGER NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'QUEUED',
    "runEpoch" INTEGER NOT NULL,
    "fence" INTEGER NOT NULL DEFAULT 0,
    "leaseToken" TEXT,
    "leaseUntil" TIMESTAMP(3),
    "stopRequestedAt" TIMESTAMP(3),
    "error" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "LibraryAssetJob_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "LibraryAssetAttempt" (
    "id" TEXT NOT NULL,
    "jobId" TEXT NOT NULL,
    "number" INTEGER NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'PREPARED',
    "fence" INTEGER NOT NULL,
    "inputHash" TEXT NOT NULL,
    "configId" TEXT NOT NULL,
    "model" TEXT NOT NULL,
    "submissionIntentAt" TIMESTAMP(3),
    "responseSavedAt" TIMESTAMP(3),
    "response" JSONB,
    "errorCode" TEXT,
    "budgetUnits" INTEGER NOT NULL DEFAULT 1,
    "outputMediaId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "LibraryAssetAttempt_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "LibraryAssetRender" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "sceneId" TEXT NOT NULL,
    "bindingId" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "inputManifest" JSONB NOT NULL,
    "inputHash" TEXT NOT NULL,
    "outputKey" TEXT NOT NULL,
    "outputHash" TEXT NOT NULL,
    "parentRenderIds" JSONB NOT NULL DEFAULT '[]',
    "jobId" TEXT,
    "attemptId" TEXT,
    "scope" JSONB NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "LibraryAssetRender_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "LibraryAssetLegacyLink" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "legacyType" TEXT NOT NULL,
    "legacyId" TEXT NOT NULL,
    "assetId" TEXT NOT NULL,
    "authority" TEXT NOT NULL DEFAULT 'legacy_authoritative',
    "writeEpoch" INTEGER NOT NULL DEFAULT 0,
    "migrationVersion" INTEGER NOT NULL DEFAULT 1,
    "snapshot" JSONB NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "LibraryAssetLegacyLink_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "LibraryAssetAdoption" (
    "id" TEXT NOT NULL,
    "instanceId" TEXT NOT NULL,
    "revisionId" TEXT NOT NULL,
    "number" INTEGER NOT NULL,
    "operationId" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "LibraryAssetAdoption_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "TimedStoryboardRevision" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "scope" TEXT NOT NULL,
    "version" INTEGER NOT NULL,
    "document" JSONB NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "TimedStoryboardRevision_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "LibraryAssetSet" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "projectId" TEXT NOT NULL,
    "projectTitle" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "operationId" TEXT NOT NULL,
    "members" JSONB NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "LibraryAssetSet_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "VideoEditTimeline" (
    "projectId" TEXT NOT NULL,
    "version" INTEGER NOT NULL DEFAULT 1,
    "clips" JSONB NOT NULL,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "VideoEditTimeline_pkey" PRIMARY KEY ("projectId")
);

-- CreateTable
CREATE TABLE "DirectorRun" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "projectId" TEXT,
    "title" TEXT NOT NULL,
    "mode" "DirectorMode" NOT NULL,
    "stage" "DirectorStage" NOT NULL,
    "status" "DirectorRunStatus" NOT NULL,
    "budget" JSONB NOT NULL,
    "plan" JSONB,
    "checkpoint" JSONB,
    "context" JSONB NOT NULL,
    "results" JSONB NOT NULL,
    "errors" JSONB,
    "stats" JSONB,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "startedAt" TIMESTAMP(3),
    "completedAt" TIMESTAMP(3),
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "DirectorRun_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "DirectorEvent" (
    "id" TEXT NOT NULL,
    "directorRunId" TEXT NOT NULL,
    "sequence" INTEGER NOT NULL,
    "timestamp" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "type" "DirectorEventType" NOT NULL,
    "title" TEXT NOT NULL,
    "message" TEXT,
    "context" JSONB,
    "actionTaken" TEXT,
    "result" JSONB,
    "nextSteps" JSONB,

    CONSTRAINT "DirectorEvent_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "User_email_key" ON "User"("email");

-- CreateIndex
CREATE UNIQUE INDEX "User_inviteCode_key" ON "User"("inviteCode");

-- CreateIndex
CREATE INDEX "User_role_idx" ON "User"("role");

-- CreateIndex
CREATE INDEX "User_status_idx" ON "User"("status");

-- CreateIndex
CREATE INDEX "User_createdAt_idx" ON "User"("createdAt");

-- CreateIndex
CREATE UNIQUE INDEX "McpApiKey_keyHash_key" ON "McpApiKey"("keyHash");

-- CreateIndex
CREATE INDEX "McpApiKey_userId_idx" ON "McpApiKey"("userId");

-- CreateIndex
CREATE INDEX "McpApiKey_keyHash_idx" ON "McpApiKey"("keyHash");

-- CreateIndex
CREATE INDEX "AdminAuditLog_actorId_createdAt_idx" ON "AdminAuditLog"("actorId", "createdAt");

-- CreateIndex
CREATE INDEX "AdminAuditLog_targetType_targetId_idx" ON "AdminAuditLog"("targetType", "targetId");

-- CreateIndex
CREATE INDEX "AdminAuditLog_createdAt_idx" ON "AdminAuditLog"("createdAt");

-- CreateIndex
CREATE INDEX "CreditTransaction_userId_createdAt_idx" ON "CreditTransaction"("userId", "createdAt");

-- CreateIndex
CREATE INDEX "CreditTransaction_sourceId_idx" ON "CreditTransaction"("sourceId");

-- CreateIndex
CREATE UNIQUE INDEX "CreditTransaction_idempotency_key" ON "CreditTransaction"("userId", "type", "sourceId") WHERE (("sourceId" IS NOT NULL) AND (type = ANY (ARRAY['REFUND'::text, 'PAYMENT'::text, 'SUBSCRIPTION'::text, 'CHECKIN'::text, 'INVITE'::text])));

-- CreateIndex
CREATE UNIQUE INDEX "Checkin_userId_date_key" ON "Checkin"("userId", "date");

-- CreateIndex
CREATE UNIQUE INDEX "Account_provider_providerAccountId_key" ON "Account"("provider", "providerAccountId");

-- CreateIndex
CREATE UNIQUE INDEX "Session_sessionToken_key" ON "Session"("sessionToken");

-- CreateIndex
CREATE UNIQUE INDEX "VerificationToken_token_key" ON "VerificationToken"("token");

-- CreateIndex
CREATE UNIQUE INDEX "VerificationToken_identifier_token_key" ON "VerificationToken"("identifier", "token");

-- CreateIndex
CREATE INDEX "Series_userId_idx" ON "Series"("userId");

-- CreateIndex
CREATE INDEX "Project_userId_idx" ON "Project"("userId");

-- CreateIndex
CREATE INDEX "Project_seriesId_episodeNumber_idx" ON "Project"("seriesId", "episodeNumber");

-- CreateIndex
CREATE UNIQUE INDEX "AssistantThread_scopeKey_key" ON "AssistantThread"("scopeKey");

-- CreateIndex
CREATE UNIQUE INDEX "AssistantThread_seriesId_key" ON "AssistantThread"("seriesId");

-- CreateIndex
CREATE UNIQUE INDEX "AssistantThread_projectId_key" ON "AssistantThread"("projectId");

-- CreateIndex
CREATE INDEX "AssistantThread_userId_idx" ON "AssistantThread"("userId");

-- CreateIndex
CREATE UNIQUE INDEX "AssistantRequest_threadId_requestId_key" ON "AssistantRequest"("threadId", "requestId");

-- CreateIndex
CREATE INDEX "AssistantMessage_threadId_createdAt_id_idx" ON "AssistantMessage"("threadId", "createdAt", "id");

-- CreateIndex
CREATE UNIQUE INDEX "ProjectLocation_projectId_locationKey_key" ON "ProjectLocation"("projectId", "locationKey");

-- CreateIndex
CREATE INDEX "ShortDramaScript_projectId_updatedAt_idx" ON "ShortDramaScript"("projectId", "updatedAt");

-- CreateIndex
CREATE INDEX "Scene_projectId_order_idx" ON "Scene"("projectId", "order");

-- CreateIndex
CREATE INDEX "Character_userId_idx" ON "Character"("userId");

-- CreateIndex
CREATE UNIQUE INDEX "CharacterAppearance_characterId_key" ON "CharacterAppearance"("characterId");

-- CreateIndex
CREATE INDEX "CharacterReferenceAsset_characterId_idx" ON "CharacterReferenceAsset"("characterId");

-- CreateIndex
CREATE INDEX "CharacterLook_characterId_idx" ON "CharacterLook"("characterId");

-- CreateIndex
CREATE UNIQUE INDEX "CharacterLook_characterId_outfitKey_key" ON "CharacterLook"("characterId", "outfitKey");

-- CreateIndex
CREATE INDEX "CharacterFaceEmbedding_characterId_idx" ON "CharacterFaceEmbedding"("characterId");

-- CreateIndex
CREATE INDEX "Tag_userId_idx" ON "Tag"("userId");

-- CreateIndex
CREATE UNIQUE INDEX "Tag_name_isSystem_key" ON "Tag"("name", "isSystem");

-- CreateIndex
CREATE INDEX "ProjectCharacter_characterId_idx" ON "ProjectCharacter"("characterId");

-- CreateIndex
CREATE UNIQUE INDEX "ProjectCharacter_projectId_characterId_key" ON "ProjectCharacter"("projectId", "characterId");

-- CreateIndex
CREATE INDEX "SceneCharacter_characterId_idx" ON "SceneCharacter"("characterId");

-- CreateIndex
CREATE UNIQUE INDEX "SceneCharacter_sceneId_characterId_key" ON "SceneCharacter"("sceneId", "characterId");

-- CreateIndex
CREATE INDEX "GenerationTask_projectId_idx" ON "GenerationTask"("projectId");

-- CreateIndex
CREATE INDEX "GenerationTask_status_createdAt_idx" ON "GenerationTask"("status", "createdAt");

-- CreateIndex
CREATE INDEX "GenerationAttempt_taskId_idx" ON "GenerationAttempt"("taskId");

-- CreateIndex
CREATE INDEX "GenerationAttempt_sceneId_createdAt_idx" ON "GenerationAttempt"("sceneId", "createdAt");

-- CreateIndex
CREATE UNIQUE INDEX "Invitation_inviterId_inviteeEmail_key" ON "Invitation"("inviterId", "inviteeEmail");

-- CreateIndex
CREATE UNIQUE INDEX "Order_orderNo_key" ON "Order"("orderNo");

-- CreateIndex
CREATE INDEX "Order_userId_idx" ON "Order"("userId");

-- CreateIndex
CREATE INDEX "Order_status_idx" ON "Order"("status");

-- CreateIndex
CREATE INDEX "Order_orderNo_idx" ON "Order"("orderNo");

-- CreateIndex
CREATE INDEX "Subscription_userId_idx" ON "Subscription"("userId");

-- CreateIndex
CREATE INDEX "Subscription_status_idx" ON "Subscription"("status");

-- CreateIndex
CREATE UNIQUE INDEX "AIProvider_slug_key" ON "AIProvider"("slug");

-- CreateIndex
CREATE INDEX "AIProvider_userId_idx" ON "AIProvider"("userId");

-- CreateIndex
CREATE INDEX "UserAIConfig_userId_idx" ON "UserAIConfig"("userId");

-- CreateIndex
CREATE UNIQUE INDEX "UserAIConfig_userId_providerId_key" ON "UserAIConfig"("userId", "providerId");

-- CreateIndex
CREATE UNIQUE INDEX "UserGenerationPreference_userId_key" ON "UserGenerationPreference"("userId");

-- CreateIndex
CREATE INDEX "WorkflowRun_projectId_idx" ON "WorkflowRun"("projectId");

-- CreateIndex
CREATE INDEX "WorkflowRun_userId_idx" ON "WorkflowRun"("userId");

-- CreateIndex
CREATE INDEX "WorkflowRun_status_idx" ON "WorkflowRun"("status");

-- CreateIndex
CREATE INDEX "WorkflowStepRun_workflowRunId_idx" ON "WorkflowStepRun"("workflowRunId");

-- CreateIndex
CREATE INDEX "WorkflowStepRun_step_idx" ON "WorkflowStepRun"("step");

-- CreateIndex
CREATE INDEX "WritingWorkspace_userId_updatedAt_idx" ON "WritingWorkspace"("userId", "updatedAt");

-- CreateIndex
CREATE UNIQUE INDEX "WritingWorkspace_userId_operationId_key" ON "WritingWorkspace"("userId", "operationId");

-- CreateIndex
CREATE UNIQUE INDEX "WritingUnit_workspaceId_key_key" ON "WritingUnit"("workspaceId", "key");

-- CreateIndex
CREATE UNIQUE INDEX "WritingUnit_workspaceId_order_key" ON "WritingUnit"("workspaceId", "order");

-- CreateIndex
CREATE UNIQUE INDEX "WritingArtifact_currentRevisionId_key" ON "WritingArtifact"("currentRevisionId");

-- CreateIndex
CREATE UNIQUE INDEX "WritingArtifact_workspaceId_kind_unitKey_key" ON "WritingArtifact"("workspaceId", "kind", "unitKey");

-- CreateIndex
CREATE INDEX "WritingRevision_artifactId_createdAt_idx" ON "WritingRevision"("artifactId", "createdAt");

-- CreateIndex
CREATE UNIQUE INDEX "WritingRevision_artifactId_number_key" ON "WritingRevision"("artifactId", "number");

-- CreateIndex
CREATE INDEX "WritingReview_revisionId_createdAt_idx" ON "WritingReview"("revisionId", "createdAt");

-- CreateIndex
CREATE INDEX "WritingJob_status_availableAt_leaseUntil_idx" ON "WritingJob"("status", "availableAt", "leaseUntil");

-- CreateIndex
CREATE INDEX "WritingJob_workspaceId_createdAt_idx" ON "WritingJob"("workspaceId", "createdAt");

-- CreateIndex
CREATE UNIQUE INDEX "WritingJob_userId_idempotencyKey_key" ON "WritingJob"("userId", "idempotencyKey");

-- CreateIndex
CREATE INDEX "WritingAttempt_status_createdAt_idx" ON "WritingAttempt"("status", "createdAt");

-- CreateIndex
CREATE UNIQUE INDEX "WritingAttempt_jobId_number_key" ON "WritingAttempt"("jobId", "number");

-- CreateIndex
CREATE INDEX "WritingAuthor_userId_updatedAt_idx" ON "WritingAuthor"("userId", "updatedAt");

-- CreateIndex
CREATE UNIQUE INDEX "WritingTagTemplate_userId_name_key" ON "WritingTagTemplate"("userId", "name");

-- CreateIndex
CREATE INDEX "WritingSkill_userId_updatedAt_idx" ON "WritingSkill"("userId", "updatedAt");

-- CreateIndex
CREATE INDEX "WritingReference_workspaceId_createdAt_idx" ON "WritingReference"("workspaceId", "createdAt");

-- CreateIndex
CREATE UNIQUE INDEX "WritingHandoff_operationKey_key" ON "WritingHandoff"("operationKey");

-- CreateIndex
CREATE INDEX "WritingHandoff_workspaceId_unitKey_idx" ON "WritingHandoff"("workspaceId", "unitKey");

-- CreateIndex
CREATE INDEX "LibraryAsset_userId_kind_updatedAt_idx" ON "LibraryAsset"("userId", "kind", "updatedAt");

-- CreateIndex
CREATE INDEX "LibraryAsset_userId_projectId_idx" ON "LibraryAsset"("userId", "projectId");

-- CreateIndex
CREATE UNIQUE INDEX "LibraryAsset_userId_operationId_key" ON "LibraryAsset"("userId", "operationId");

-- CreateIndex
CREATE UNIQUE INDEX "LibraryAssetRevision_assetId_number_key" ON "LibraryAssetRevision"("assetId", "number");

-- CreateIndex
CREATE INDEX "LibraryAssetVariant_assetId_revisionId_idx" ON "LibraryAssetVariant"("assetId", "revisionId");

-- CreateIndex
CREATE UNIQUE INDEX "LibraryAssetMedia_attemptId_key" ON "LibraryAssetMedia"("attemptId");

-- CreateIndex
CREATE INDEX "LibraryAssetMedia_userId_variantId_createdAt_idx" ON "LibraryAssetMedia"("userId", "variantId", "createdAt");

-- CreateIndex
CREATE UNIQUE INDEX "LibraryAssetSelection_variantId_number_key" ON "LibraryAssetSelection"("variantId", "number");

-- CreateIndex
CREATE INDEX "LibraryAssetReview_mediaId_createdAt_idx" ON "LibraryAssetReview"("mediaId", "createdAt");

-- CreateIndex
CREATE INDEX "LibraryAssetInstance_projectId_assetId_idx" ON "LibraryAssetInstance"("projectId", "assetId");

-- CreateIndex
CREATE UNIQUE INDEX "LibraryAssetInstance_userId_operationId_key" ON "LibraryAssetInstance"("userId", "operationId");

-- CreateIndex
CREATE INDEX "LibraryAssetState_instanceId_storyBranchId_storyTime_idx" ON "LibraryAssetState"("instanceId", "storyBranchId", "storyTime");

-- CreateIndex
CREATE UNIQUE INDEX "LibraryAssetState_instanceId_operationId_key" ON "LibraryAssetState"("instanceId", "operationId");

-- CreateIndex
CREATE INDEX "LibraryAssetBinding_userId_projectId_idx" ON "LibraryAssetBinding"("userId", "projectId");

-- CreateIndex
CREATE UNIQUE INDEX "LibraryAssetBinding_sceneId_version_key" ON "LibraryAssetBinding"("sceneId", "version");

-- CreateIndex
CREATE INDEX "LibraryAssetPlan_userId_status_createdAt_idx" ON "LibraryAssetPlan"("userId", "status", "createdAt");

-- CreateIndex
CREATE UNIQUE INDEX "LibraryAssetPlan_userId_confirmationKey_key" ON "LibraryAssetPlan"("userId", "confirmationKey");

-- CreateIndex
CREATE INDEX "LibraryAssetJob_status_createdAt_leaseUntil_idx" ON "LibraryAssetJob"("status", "createdAt", "leaseUntil");

-- CreateIndex
CREATE UNIQUE INDEX "LibraryAssetJob_planId_ordinal_key" ON "LibraryAssetJob"("planId", "ordinal");

-- CreateIndex
CREATE INDEX "LibraryAssetAttempt_status_createdAt_idx" ON "LibraryAssetAttempt"("status", "createdAt");

-- CreateIndex
CREATE UNIQUE INDEX "LibraryAssetAttempt_jobId_number_key" ON "LibraryAssetAttempt"("jobId", "number");

-- CreateIndex
CREATE INDEX "LibraryAssetRender_sceneId_createdAt_idx" ON "LibraryAssetRender"("sceneId", "createdAt");

-- CreateIndex
CREATE UNIQUE INDEX "LibraryAssetLegacyLink_userId_legacyType_legacyId_key" ON "LibraryAssetLegacyLink"("userId", "legacyType", "legacyId");

-- CreateIndex
CREATE UNIQUE INDEX "LibraryAssetAdoption_instanceId_number_key" ON "LibraryAssetAdoption"("instanceId", "number");

-- CreateIndex
CREATE UNIQUE INDEX "LibraryAssetAdoption_instanceId_operationId_key" ON "LibraryAssetAdoption"("instanceId", "operationId");

-- CreateIndex
CREATE UNIQUE INDEX "TimedStoryboardRevision_userId_scope_version_key" ON "TimedStoryboardRevision"("userId", "scope", "version");

-- CreateIndex
CREATE INDEX "LibraryAssetSet_userId_createdAt_idx" ON "LibraryAssetSet"("userId", "createdAt");

-- CreateIndex
CREATE UNIQUE INDEX "LibraryAssetSet_userId_operationId_key" ON "LibraryAssetSet"("userId", "operationId");

-- CreateIndex
CREATE INDEX "DirectorEvent_directorRunId_timestamp_idx" ON "DirectorEvent"("directorRunId", "timestamp");

-- CreateIndex
CREATE UNIQUE INDEX "DirectorEvent_directorRunId_sequence_key" ON "DirectorEvent"("directorRunId", "sequence");

-- AddForeignKey
ALTER TABLE "McpApiKey" ADD CONSTRAINT "McpApiKey_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AdminAuditLog" ADD CONSTRAINT "AdminAuditLog_actorId_fkey" FOREIGN KEY ("actorId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CreditTransaction" ADD CONSTRAINT "CreditTransaction_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Checkin" ADD CONSTRAINT "Checkin_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Account" ADD CONSTRAINT "Account_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Session" ADD CONSTRAINT "Session_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Series" ADD CONSTRAINT "Series_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Project" ADD CONSTRAINT "Project_seriesId_fkey" FOREIGN KEY ("seriesId") REFERENCES "Series"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Project" ADD CONSTRAINT "Project_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AssistantThread" ADD CONSTRAINT "AssistantThread_projectId_fkey" FOREIGN KEY ("projectId") REFERENCES "Project"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AssistantThread" ADD CONSTRAINT "AssistantThread_seriesId_fkey" FOREIGN KEY ("seriesId") REFERENCES "Series"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AssistantThread" ADD CONSTRAINT "AssistantThread_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AssistantRequest" ADD CONSTRAINT "AssistantRequest_threadId_fkey" FOREIGN KEY ("threadId") REFERENCES "AssistantThread"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AssistantMessage" ADD CONSTRAINT "AssistantMessage_requestId_fkey" FOREIGN KEY ("requestId") REFERENCES "AssistantRequest"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AssistantMessage" ADD CONSTRAINT "AssistantMessage_threadId_fkey" FOREIGN KEY ("threadId") REFERENCES "AssistantThread"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ProjectLocation" ADD CONSTRAINT "ProjectLocation_projectId_fkey" FOREIGN KEY ("projectId") REFERENCES "Project"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ShortDramaScript" ADD CONSTRAINT "ShortDramaScript_projectId_fkey" FOREIGN KEY ("projectId") REFERENCES "Project"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Scene" ADD CONSTRAINT "Scene_projectId_fkey" FOREIGN KEY ("projectId") REFERENCES "Project"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Scene" ADD CONSTRAINT "Scene_selectedCharacterId_fkey" FOREIGN KEY ("selectedCharacterId") REFERENCES "Character"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Character" ADD CONSTRAINT "Character_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CharacterAppearance" ADD CONSTRAINT "CharacterAppearance_characterId_fkey" FOREIGN KEY ("characterId") REFERENCES "Character"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CharacterReferenceAsset" ADD CONSTRAINT "CharacterReferenceAsset_characterId_fkey" FOREIGN KEY ("characterId") REFERENCES "Character"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CharacterLook" ADD CONSTRAINT "CharacterLook_characterId_fkey" FOREIGN KEY ("characterId") REFERENCES "Character"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CharacterFaceEmbedding" ADD CONSTRAINT "CharacterFaceEmbedding_characterId_fkey" FOREIGN KEY ("characterId") REFERENCES "Character"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Tag" ADD CONSTRAINT "Tag_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CharacterTag" ADD CONSTRAINT "CharacterTag_characterId_fkey" FOREIGN KEY ("characterId") REFERENCES "Character"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CharacterTag" ADD CONSTRAINT "CharacterTag_tagId_fkey" FOREIGN KEY ("tagId") REFERENCES "Tag"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ProjectCharacter" ADD CONSTRAINT "ProjectCharacter_characterId_fkey" FOREIGN KEY ("characterId") REFERENCES "Character"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ProjectCharacter" ADD CONSTRAINT "ProjectCharacter_projectId_fkey" FOREIGN KEY ("projectId") REFERENCES "Project"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SceneCharacter" ADD CONSTRAINT "SceneCharacter_characterId_fkey" FOREIGN KEY ("characterId") REFERENCES "Character"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SceneCharacter" ADD CONSTRAINT "SceneCharacter_sceneId_fkey" FOREIGN KEY ("sceneId") REFERENCES "Scene"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "GenerationAttempt" ADD CONSTRAINT "GenerationAttempt_sceneId_fkey" FOREIGN KEY ("sceneId") REFERENCES "Scene"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "GenerationAttempt" ADD CONSTRAINT "GenerationAttempt_taskId_fkey" FOREIGN KEY ("taskId") REFERENCES "GenerationTask"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Invitation" ADD CONSTRAINT "Invitation_inviterId_fkey" FOREIGN KEY ("inviterId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Order" ADD CONSTRAINT "Order_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Subscription" ADD CONSTRAINT "Subscription_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AIProvider" ADD CONSTRAINT "AIProvider_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "UserAIConfig" ADD CONSTRAINT "UserAIConfig_providerId_fkey" FOREIGN KEY ("providerId") REFERENCES "AIProvider"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "UserAIConfig" ADD CONSTRAINT "UserAIConfig_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "UserSearchConfig" ADD CONSTRAINT "UserSearchConfig_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "UserGenerationPreference" ADD CONSTRAINT "UserGenerationPreference_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "WorkflowRun" ADD CONSTRAINT "WorkflowRun_projectId_fkey" FOREIGN KEY ("projectId") REFERENCES "Project"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "WorkflowRun" ADD CONSTRAINT "WorkflowRun_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "WorkflowStepRun" ADD CONSTRAINT "WorkflowStepRun_workflowRunId_fkey" FOREIGN KEY ("workflowRunId") REFERENCES "WorkflowRun"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "WritingWorkspace" ADD CONSTRAINT "WritingWorkspace_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "WritingUnit" ADD CONSTRAINT "WritingUnit_workspaceId_fkey" FOREIGN KEY ("workspaceId") REFERENCES "WritingWorkspace"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "WritingArtifact" ADD CONSTRAINT "WritingArtifact_currentRevisionId_fkey" FOREIGN KEY ("currentRevisionId") REFERENCES "WritingRevision"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "WritingArtifact" ADD CONSTRAINT "WritingArtifact_workspaceId_fkey" FOREIGN KEY ("workspaceId") REFERENCES "WritingWorkspace"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "WritingRevision" ADD CONSTRAINT "WritingRevision_artifactId_fkey" FOREIGN KEY ("artifactId") REFERENCES "WritingArtifact"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "WritingReview" ADD CONSTRAINT "WritingReview_revisionId_fkey" FOREIGN KEY ("revisionId") REFERENCES "WritingRevision"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "WritingJob" ADD CONSTRAINT "WritingJob_workspaceId_fkey" FOREIGN KEY ("workspaceId") REFERENCES "WritingWorkspace"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "WritingAttempt" ADD CONSTRAINT "WritingAttempt_jobId_fkey" FOREIGN KEY ("jobId") REFERENCES "WritingJob"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "WritingAuthor" ADD CONSTRAINT "WritingAuthor_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "WritingTagTemplate" ADD CONSTRAINT "WritingTagTemplate_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "WritingSkill" ADD CONSTRAINT "WritingSkill_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "WritingReference" ADD CONSTRAINT "WritingReference_workspaceId_fkey" FOREIGN KEY ("workspaceId") REFERENCES "WritingWorkspace"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "WritingHandoff" ADD CONSTRAINT "WritingHandoff_workspaceId_fkey" FOREIGN KEY ("workspaceId") REFERENCES "WritingWorkspace"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "LibraryAssetRevision" ADD CONSTRAINT "LibraryAssetRevision_assetId_fkey" FOREIGN KEY ("assetId") REFERENCES "LibraryAsset"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "LibraryAssetVariant" ADD CONSTRAINT "LibraryAssetVariant_revisionId_fkey" FOREIGN KEY ("revisionId") REFERENCES "LibraryAssetRevision"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "LibraryAssetMedia" ADD CONSTRAINT "LibraryAssetMedia_variantId_fkey" FOREIGN KEY ("variantId") REFERENCES "LibraryAssetVariant"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "LibraryAssetSelection" ADD CONSTRAINT "LibraryAssetSelection_variantId_fkey" FOREIGN KEY ("variantId") REFERENCES "LibraryAssetVariant"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "LibraryAssetReview" ADD CONSTRAINT "LibraryAssetReview_mediaId_fkey" FOREIGN KEY ("mediaId") REFERENCES "LibraryAssetMedia"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "LibraryAssetInstance" ADD CONSTRAINT "LibraryAssetInstance_assetId_fkey" FOREIGN KEY ("assetId") REFERENCES "LibraryAsset"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "LibraryAssetState" ADD CONSTRAINT "LibraryAssetState_instanceId_fkey" FOREIGN KEY ("instanceId") REFERENCES "LibraryAssetInstance"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "LibraryAssetPlan" ADD CONSTRAINT "LibraryAssetPlan_assetId_fkey" FOREIGN KEY ("assetId") REFERENCES "LibraryAsset"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "LibraryAssetJob" ADD CONSTRAINT "LibraryAssetJob_planId_fkey" FOREIGN KEY ("planId") REFERENCES "LibraryAssetPlan"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "LibraryAssetAttempt" ADD CONSTRAINT "LibraryAssetAttempt_jobId_fkey" FOREIGN KEY ("jobId") REFERENCES "LibraryAssetJob"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "LibraryAssetAdoption" ADD CONSTRAINT "LibraryAssetAdoption_instanceId_fkey" FOREIGN KEY ("instanceId") REFERENCES "LibraryAssetInstance"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "TimedStoryboardRevision" ADD CONSTRAINT "TimedStoryboardRevision_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "LibraryAssetSet" ADD CONSTRAINT "LibraryAssetSet_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "VideoEditTimeline" ADD CONSTRAINT "VideoEditTimeline_projectId_fkey" FOREIGN KEY ("projectId") REFERENCES "Project"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "DirectorRun" ADD CONSTRAINT "DirectorRun_projectId_fkey" FOREIGN KEY ("projectId") REFERENCES "Project"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "DirectorRun" ADD CONSTRAINT "DirectorRun_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "DirectorEvent" ADD CONSTRAINT "DirectorEvent_directorRunId_fkey" FOREIGN KEY ("directorRunId") REFERENCES "DirectorRun"("id") ON DELETE CASCADE ON UPDATE CASCADE;


-- 来自 prisma/sql/credit-idempotency-index.sql
-- 积分幂等部分唯一索引（2026-07-05，a1 审计 P1-2）
--
-- 只约束「需要幂等」的类型：同一用户、同类型、同 sourceId 只能有一条流水。
-- 退款/发放靠此索引 + refundCredits 的 P2002 catch 兜底并发双花。
--
-- 为何是 partial（带 WHERE）：GENERATE_* 扣费每次都合法产生新流水，且历史
-- 上其 sourceId 未必唯一（如 GENERATE_REFERENCE 复用同一 sourceId），全类型
-- 约束会误伤正常多次扣费。故只覆盖 REFUND/PAYMENT/SUBSCRIPTION/CHECKIN/INVITE。
--
-- Prisma schema 无法声明带 WHERE 的唯一索引，用本 SQL 手动建（db push 后执行）。
-- IF NOT EXISTS 保证幂等，可重复执行。

CREATE UNIQUE INDEX IF NOT EXISTS "CreditTransaction_idempotency_key"
  ON "CreditTransaction" ("userId", "type", "sourceId")
  WHERE "sourceId" IS NOT NULL
    AND "type" IN ('REFUND', 'PAYMENT', 'SUBSCRIPTION', 'CHECKIN', 'INVITE');

-- 来自 prisma/sql/scene-character-indexes.sql
-- 分镜角色关联索引（2026-07-05，a3 审计 P0-2）
--
-- 角色 usage 查询（删角色前的引用检查 /api/characters/[id]/usage）用
-- OR(selectedCharacterId=id, selectedCharacterIds @> [id]) 过滤 Scene，
-- Scene 是增长最快的表（项目×镜），两列此前均无索引 → 全表顺序扫。
--
-- selectedCharacterId 用普通 B-tree；selectedCharacterIds 是原生数组，
-- has(=@>包含) 查询需 GIN。Prisma schema 无法声明 GIN，用本 SQL 手建
-- （db push 后执行，IF NOT EXISTS 幂等可重复跑）。

CREATE INDEX IF NOT EXISTS "Scene_selectedCharacterId_idx"
  ON "Scene" ("selectedCharacterId");

CREATE INDEX IF NOT EXISTS "Scene_selectedCharacterIds_gin_idx"
  ON "Scene" USING GIN ("selectedCharacterIds");

-- 来自 prisma/migrations/20261209060000_video_board/migration.sql
-- 独立画板记录：回退应用时保留表与历史，不删除用户稿件。
CREATE TABLE IF NOT EXISTS "VideoBoard" (
  "id" TEXT PRIMARY KEY,
  "projectId" TEXT NOT NULL UNIQUE REFERENCES "Project"("id") ON DELETE CASCADE,
  "userId" TEXT NOT NULL REFERENCES "User"("id") ON DELETE CASCADE,
  "version" INTEGER NOT NULL CHECK ("version" > 0),
  "document" JSONB NOT NULL,
  "createdAt" TIMESTAMPTZ NOT NULL DEFAULT now(),
  "updatedAt" TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS "VideoBoardRevision" (
  "boardId" TEXT NOT NULL REFERENCES "VideoBoard"("id") ON DELETE CASCADE,
  "version" INTEGER NOT NULL,
  "document" JSONB NOT NULL,
  "createdAt" TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY ("boardId", "version")
);
CREATE TABLE IF NOT EXISTS "VideoCard" (
  "id" TEXT NOT NULL,
  "boardId" TEXT NOT NULL REFERENCES "VideoBoard"("id") ON DELETE CASCADE,
  "currentVersion" INTEGER NOT NULL,
  "archived" BOOLEAN NOT NULL DEFAULT false,
  PRIMARY KEY ("boardId", "id")
);
CREATE TABLE IF NOT EXISTS "VideoCardRevision" (
  "boardId" TEXT NOT NULL,
  "cardId" TEXT NOT NULL,
  "version" INTEGER NOT NULL,
  "document" JSONB NOT NULL,
  "inputHash" TEXT NOT NULL,
  "createdAt" TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY ("boardId", "cardId", "version"),
  FOREIGN KEY ("boardId", "cardId") REFERENCES "VideoCard"("boardId", "id") ON DELETE CASCADE
);
CREATE TABLE IF NOT EXISTS "VideoCardInputRevision" (
  "boardId" TEXT NOT NULL,
  "cardId" TEXT NOT NULL,
  "cardVersion" INTEGER NOT NULL,
  "snapshot" JSONB NOT NULL,
  "issues" JSONB NOT NULL,
  "inputHash" TEXT NOT NULL,
  PRIMARY KEY ("boardId", "cardId", "cardVersion"),
  FOREIGN KEY ("boardId", "cardId", "cardVersion") REFERENCES "VideoCardRevision"("boardId", "cardId", "version") ON DELETE CASCADE
);
CREATE TABLE IF NOT EXISTS "VideoBoardOperation" (
  "boardId" TEXT NOT NULL REFERENCES "VideoBoard"("id") ON DELETE CASCADE,
  "userId" TEXT NOT NULL REFERENCES "User"("id") ON DELETE CASCADE,
  "action" TEXT NOT NULL,
  "operationId" TEXT NOT NULL,
  "requestHash" TEXT NOT NULL,
  "receipt" JSONB NOT NULL,
  "createdAt" TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY ("userId", "boardId", "action", "operationId")
);
CREATE INDEX IF NOT EXISTS "VideoBoard_user_updated" ON "VideoBoard" ("userId", "updatedAt");

-- 来自 prisma/sql/video-board-generation.sql
-- 新增画板持久任务，不修改或删除现有生产表。
CREATE TABLE IF NOT EXISTS "VideoBoardGeneration" (
  id text PRIMARY KEY, "userId" text NOT NULL REFERENCES "User"(id),
  "projectId" text NOT NULL REFERENCES "Project"(id), "operationId" text NOT NULL,
  "requestHash" text NOT NULL, "cardId" text NOT NULL, "cardVersion" integer NOT NULL,
  snapshot jsonb NOT NULL, status text NOT NULL DEFAULT 'QUEUED',
  error text, "createdAt" timestamptz NOT NULL DEFAULT now(), "updatedAt" timestamptz NOT NULL DEFAULT now(),
  UNIQUE ("userId", "projectId", "operationId", "cardId")
);
CREATE TABLE IF NOT EXISTS "VideoBoardCandidate" (
  id text PRIMARY KEY, "groupId" text NOT NULL REFERENCES "VideoBoardGeneration"(id),
  ordinal integer NOT NULL, status text NOT NULL DEFAULT 'QUEUED',
  "upstreamTaskId" text, "leaseUntil" timestamptz, "leaseToken" text,
  "outputKey" text, "contentHash" text, "mimeType" text, duration integer,
  cost integer NOT NULL, "charged" boolean NOT NULL DEFAULT false, error text,
  "createdAt" timestamptz NOT NULL DEFAULT now(), "updatedAt" timestamptz NOT NULL DEFAULT now(),
  UNIQUE ("groupId", ordinal)
);
CREATE INDEX IF NOT EXISTS "VideoBoardCandidate_queue" ON "VideoBoardCandidate" (status,"createdAt");
CREATE TABLE IF NOT EXISTS "VideoBoardUpload" (
  id text PRIMARY KEY, "userId" text NOT NULL REFERENCES "User"(id),
  "projectId" text NOT NULL REFERENCES "Project"(id), name text NOT NULL,
  "objectKey" text NOT NULL, "contentHash" text NOT NULL, "mimeType" text NOT NULL,
  "createdAt" timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS "VideoBoardAdoption" (
  id text PRIMARY KEY, "userId" text NOT NULL REFERENCES "User"(id),
  "projectId" text NOT NULL REFERENCES "Project"(id), "operationId" text NOT NULL,
  "requestHash" text NOT NULL, receipt jsonb NOT NULL,
  "createdAt" timestamptz NOT NULL DEFAULT now(), UNIQUE ("userId","projectId","operationId")
);
CREATE TABLE IF NOT EXISTS "VideoBoardArtifact" (
  id text PRIMARY KEY, "userId" text NOT NULL REFERENCES "User"(id),
  "projectId" text NOT NULL REFERENCES "Project"(id), "objectKey" text NOT NULL,
  "contentHash" text NOT NULL, "mimeType" text NOT NULL, "inputSnapshot" jsonb NOT NULL,
  "createdAt" timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE "VideoBoardCandidate" ADD COLUMN IF NOT EXISTS "attemptNumber" integer NOT NULL DEFAULT 1;
CREATE TABLE IF NOT EXISTS "VideoBoardAttempt" (
  "candidateId" text NOT NULL REFERENCES "VideoBoardCandidate"(id), "attemptNumber" integer NOT NULL,
  snapshot jsonb NOT NULL, "createdAt" timestamptz NOT NULL DEFAULT now(), PRIMARY KEY ("candidateId","attemptNumber")
);
CREATE TABLE IF NOT EXISTS "VideoBoardRetry" (
  "candidateId" text NOT NULL REFERENCES "VideoBoardCandidate"(id), "operationId" text NOT NULL,
  "attemptNumber" integer NOT NULL, PRIMARY KEY ("candidateId","operationId")
);
CREATE TABLE IF NOT EXISTS "VideoBoardOptimization" (
  "userId" text NOT NULL REFERENCES "User"(id), "projectId" text NOT NULL REFERENCES "Project"(id),
  "operationId" text NOT NULL, "requestHash" text NOT NULL, status text NOT NULL,
  prompt text, error text, "createdAt" timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY ("userId","projectId","operationId")
);

-- 来自 prisma/sql/video-board-optimize.sql
-- 优化回执独立保存，刷新只读取原操作，不重复调用模型。
CREATE TABLE IF NOT EXISTS "VideoBoardOptimization" (
  "userId" text NOT NULL REFERENCES "User"(id), "projectId" text NOT NULL REFERENCES "Project"(id),
  "operationId" text NOT NULL, "requestHash" text NOT NULL, status text NOT NULL,
  prompt text, error text, "createdAt" timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY ("userId","projectId","operationId")
);

-- 来自 prisma/sql/video-quality.sql
-- 只增加审片履历。旧画板与时间线无需改写，原版应用可照常读取。
CREATE TABLE IF NOT EXISTS "VideoQualityReview" (
 id text PRIMARY KEY, "userId" text NOT NULL REFERENCES "User"(id) ON DELETE CASCADE,
 "projectId" text NOT NULL REFERENCES "Project"(id) ON DELETE CASCADE,
 kind text NOT NULL CHECK (kind IN ('candidate','import')),
 "targetId" text NOT NULL, "contentHash" text NOT NULL, "inputHash" text NOT NULL,
 "operationId" text NOT NULL, status text NOT NULL CHECK(status IN ('queued','running','completed','failed')),
 "leaseToken" text, "leaseUntil" timestamptz, attempts int NOT NULL DEFAULT 0,
 report jsonb, decision jsonb, error text, "createdAt" timestamptz NOT NULL DEFAULT now(),
 UNIQUE ("projectId","userId","operationId")
);
CREATE INDEX IF NOT EXISTS "VideoQualityReview_queue" ON "VideoQualityReview"(status,"createdAt") WHERE status IN ('queued','running');
CREATE INDEX IF NOT EXISTS "VideoQualityReview_target" ON "VideoQualityReview"("projectId",kind,"targetId","createdAt" DESC);
CREATE UNIQUE INDEX IF NOT EXISTS "VideoQualityReview_single" ON "VideoQualityReview"("projectId",kind,"targetId") WHERE status IN ('queued','running');

-- 来自 prisma/sql/video-board-voice.sql
-- 配音任务与逐行回执独立持久化，未知提交不能自动重投。
CREATE TABLE IF NOT EXISTS "VideoBoardVoiceJob" (
  id text PRIMARY KEY, "userId" text NOT NULL REFERENCES "User"(id),
  "projectId" text NOT NULL REFERENCES "Project"(id),
  "operationId" text NOT NULL, "requestHash" text NOT NULL,
  "sourceResultId" text NOT NULL REFERENCES "VideoBoardCandidate"(id),
  input jsonb NOT NULL, status text NOT NULL DEFAULT 'QUEUED',
  "leaseToken" text, "leaseUntil" timestamptz,
  cost integer NOT NULL, refunded boolean NOT NULL DEFAULT false,
  error text, "resultId" text REFERENCES "VideoBoardCandidate"(id),
  "createdAt" timestamptz NOT NULL DEFAULT now(), "updatedAt" timestamptz NOT NULL DEFAULT now(),
  UNIQUE ("userId","projectId","operationId")
);
CREATE TABLE IF NOT EXISTS "VideoBoardVoiceLine" (
  "jobId" text NOT NULL REFERENCES "VideoBoardVoiceJob"(id), ordinal integer NOT NULL,
  status text NOT NULL DEFAULT 'QUEUED', "contentHash" text, duration integer, audio bytea,
  PRIMARY KEY ("jobId",ordinal)
);
CREATE INDEX IF NOT EXISTS "VideoBoardVoiceJob_queue" ON "VideoBoardVoiceJob" (status,"createdAt");

-- 来自 prisma/sql/director-runs.sql
-- 仅新建导演队列，不修改既有画板与流水。与 Prisma 的枚举与 JSON 字段保持一致。
DO $$ BEGIN
 CREATE TYPE "DirectorMode" AS ENUM ('DISCUSS','INSPECT','PLAN','MUTATE','PRODUCE','REVIEW','RECOVER','DELIVER');
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
DO $$ BEGIN
 CREATE TYPE "DirectorStage" AS ENUM ('CONVERSATION','REQUIREMENTS','STORY','WRITING','STORYBOARD','ASSETS','PRODUCTION','REVIEW','DELIVERY');
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
DO $$ BEGIN
 CREATE TYPE "DirectorRunStatus" AS ENUM ('PENDING','RUNNING','COMPLETED','FAILED','PAUSED');
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
DO $$ BEGIN
 CREATE TYPE "DirectorEventType" AS ENUM ('INITIATED','DECISION_MADE','TOOL_EXECUTED','ACTION_TAKEN','RESULT_RECEIVED','CHECKPOINT_SAVED','QUALITY_ISSUE','CORRECTION_MADE','REGENERATE','APPROVED','REJECTED','USER_NOTIFIED','USER_RESPONSE','MODE_CHANGED','STAGE_CHANGED','PAUSED_BY_SYSTEM','RESUMED','COMPLETED_SUCCESS','COMPLETED_FAIL');
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
CREATE TABLE IF NOT EXISTS "DirectorRun" (
 id text PRIMARY KEY, "userId" text NOT NULL REFERENCES "User"(id) ON DELETE CASCADE,
 "projectId" text NOT NULL REFERENCES "Project"(id) ON DELETE CASCADE,
 title text NOT NULL, mode "DirectorMode" NOT NULL, stage "DirectorStage" NOT NULL,
 status "DirectorRunStatus" NOT NULL, budget jsonb NOT NULL, plan jsonb, checkpoint jsonb,
 context jsonb NOT NULL, results jsonb NOT NULL, errors jsonb, stats jsonb,
 "createdAt" timestamp(3) NOT NULL DEFAULT CURRENT_TIMESTAMP, "startedAt" timestamp(3),
 "completedAt" timestamp(3), "updatedAt" timestamp(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE TABLE IF NOT EXISTS "DirectorEvent" (
 id text PRIMARY KEY, "directorRunId" text NOT NULL REFERENCES "DirectorRun"(id) ON DELETE CASCADE,
 sequence integer NOT NULL, "timestamp" timestamp(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
 type "DirectorEventType" NOT NULL, title text NOT NULL, message text, context jsonb,
 "actionTaken" text, result jsonb, "nextSteps" jsonb, UNIQUE ("directorRunId",sequence)
);
CREATE INDEX IF NOT EXISTS "DirectorRun_queue" ON "DirectorRun"(status,"updatedAt");
CREATE INDEX IF NOT EXISTS "DirectorEvent_directorRunId_timestamp_idx" ON "DirectorEvent"("directorRunId","timestamp");
ALTER TABLE IF EXISTS "DirectorRun" ALTER COLUMN "updatedAt" SET DEFAULT CURRENT_TIMESTAMP;

-- 来自 prisma/migrations/20261228162000_director_runtime/migration.sql
-- 剧本画布先于拍摄项目建立。仅创作运行允许没有 Project，仍强制绑定账号。
ALTER TABLE "DirectorRun" ALTER COLUMN "projectId" DROP NOT NULL;
DO $$ BEGIN
 IF NOT EXISTS (SELECT FROM pg_constraint WHERE conname='director_scope_required' AND conrelid='"DirectorRun"'::regclass) THEN
 ALTER TABLE "DirectorRun" ADD CONSTRAINT director_scope_required CHECK ("projectId" IS NOT NULL OR
   (COALESCE(context->>'kind','')='creation-v2' AND COALESCE(context->>'creationId','')<>''));
 END IF;
END $$;
CREATE TABLE IF NOT EXISTS "DirectorPlanItem" (
 "directorRunId" text NOT NULL REFERENCES "DirectorRun"(id) ON DELETE CASCADE,
 target text NOT NULL, dependencies jsonb NOT NULL, "doneWhen" text NOT NULL,
 status text NOT NULL, reason text NOT NULL, "updatedAt" timestamptz NOT NULL DEFAULT now(),
 PRIMARY KEY ("directorRunId",target)
);
CREATE TABLE IF NOT EXISTS "StoryBible" (
 "directorRunId" text NOT NULL REFERENCES "DirectorRun"(id) ON DELETE CASCADE,
 version integer NOT NULL, source text NOT NULL, content jsonb NOT NULL, "createdAt" timestamptz NOT NULL DEFAULT now(),
 PRIMARY KEY ("directorRunId",version)
);
CREATE TABLE IF NOT EXISTS "SceneIntent" (
 "directorRunId" text NOT NULL REFERENCES "DirectorRun"(id) ON DELETE CASCADE,
 "revisionId" text NOT NULL REFERENCES "WritingRevision"(id), scene text NOT NULL, version integer NOT NULL,
 content jsonb NOT NULL, "createdAt" timestamptz NOT NULL DEFAULT now(),
 PRIMARY KEY ("directorRunId","revisionId",scene,version)
);
CREATE INDEX IF NOT EXISTS "SceneIntent_revision" ON "SceneIntent" ("revisionId",scene,version DESC);
CREATE TABLE IF NOT EXISTS "ArtifactDependency" (
 "directorRunId" text NOT NULL REFERENCES "DirectorRun"(id) ON DELETE CASCADE,
 source text NOT NULL, version text NOT NULL, target text NOT NULL, stale boolean NOT NULL DEFAULT false,
 PRIMARY KEY ("directorRunId",source,version,target)
);
CREATE TABLE IF NOT EXISTS "DirectorMemory" (
 id text PRIMARY KEY, "userId" text NOT NULL REFERENCES "User"(id) ON DELETE CASCADE,
 "directorRunId" text REFERENCES "DirectorRun"(id) ON DELETE CASCADE, scope text NOT NULL,
 content text NOT NULL, source text NOT NULL, model text, version integer NOT NULL DEFAULT 1,
 "updatedAt" timestamptz NOT NULL DEFAULT now(),
 CHECK((scope='author' AND "directorRunId" IS NULL) OR (scope IN ('work','experience') AND "directorRunId" IS NOT NULL))
);
CREATE INDEX IF NOT EXISTS "DirectorMemory_user" ON "DirectorMemory" ("userId","directorRunId","updatedAt" DESC);
