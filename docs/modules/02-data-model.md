# 02 数据模型

数据表分两部分。大部分在 `app/prisma/schema.prisma`，另有 22 张由补充 SQL 建立，用于视频画板、视频审核和导演记录。

## 改表方法

结构版本放在 `app/prisma/migrate/`，每个版本是一个目录，`migration.sql` 升级，`down.sql` 回退。第一个版本是 2026-12-31 的完整结构，叫基线。`prisma/migrations/` 是更早的零散记录，在空库上跑不通，只作存档，不再新增。

| 命令（在 `app/` 执行） | 作用 |
| --- | --- |
| `pnpm db:push` | 开发库和测试库使用。按 `schema.prisma` 同步，再执行补充 SQL |
| `pnpm db:migrate new <名称>` | 改完 `schema.prisma` 后生成升级和回退两份 SQL，不连数据库 |
| `pnpm db:migrate rehearse [备份]` | 在本机临时库演练全部版本，可以带一份真实备份。用完自动删除临时库 |
| `pnpm db:migrate check` | 只读比对数据库与基线 |
| `pnpm db:migrate adopt` | 现有数据库接入版本管理。结构与基线完全一致才会写入一条版本记录，不改业务表 |
| `pnpm db:migrate status`、`up`、`down` | 查看版本、升级、回退最近一个版本 |

改表步骤：

1. 改 `schema.prisma`，运行 `pnpm db:migrate new add_xxx`。
2. 检查两份 SQL。重命名字段、搬数据要手工改写，自动生成的是删旧建新。
3. Prisma 不能描述的表、索引和约束，写进新版本的 `migration.sql` 和 `down.sql`，同时放进一个可重复执行的 SQL 文件，加到 `scripts/db-push.mjs`。表名登记到 `prisma/external-tables.ts`，**没有登记的表会被 `prisma db push` 删掉。**
4. 用 `COMIC_POSTGRES_TEST_URL` 指定本机测试库，运行 `pnpm db:migrate rehearse`。

自动检查会核对三件事：`schema.prisma` 的改动都有对应版本，按版本建库与 `db:push` 的结果一致，每个版本都能回退再升级。

删除字段或表分两次发布：先发布不再使用它的代码，确认不需要回退后再删。回退 SQL 只能还原结构，**被删掉的数据只能从备份恢复**。

### 线上接入

线上数据库目前没有版本记录。接入只做一次，需要平台负责人确认后执行：

1. `bash deploy/backup.sh` 备份，`bash deploy/backup-verify.sh` 确认备份能用。
2. 把备份拿到本机测试库，运行 `pnpm db:migrate rehearse <备份文件>`。
3. 在线上运行 `pnpm db:migrate check`，确认没有差异。
4. 运行 `pnpm db:migrate adopt`。

接入前，发布脚本遇到结构变化会执行 `db:push`。接入后自动改为 `db:migrate up`。要撤销接入，删除 `_prisma_migrations` 表即可，业务数据不受影响。

### 升级后发现问题

先用 `deploy.sh rollback` 换回旧代码。新增的表和字段旧代码用不到，一般不用动数据库。旧代码确实不能配合新结构时，备份后运行 `pnpm db:migrate down`。

## 账号与运营

| 表 | 用途 |
| --- | --- |
| `User` | 账号、角色、状态、积分余额、邀请码 |
| `Account`、`Session`、`VerificationToken` | NextAuth 标准表。当前只用邮箱密码登录，这三张表不承担主要流程 |
| `McpApiKey` | 外部工具密钥，只存哈希 |
| `AdminAuditLog` | 管理员操作记录 |
| `SystemConfig` | 运行时配置，没有记录时用代码默认值 |
| `Checkin`、`Invitation` | 签到、邀请 |
| `CreditTransaction` | 积分流水，含变动后余额 |
| `BillingReview` | 供应商账单登记和结果不明的核对记录 |
| `Order`、`Subscription` | 订单、会员周期 |

## 项目与旧管线

| 表 | 用途 |
| --- | --- |
| `Series`、`Project` | 系列、单集项目 |
| `Scene` | 分镜，保存图、视频、配音地址和状态 |
| `Character`、`ProjectCharacter`、`SceneCharacter` | 角色及其与项目、分镜的关联 |
| `CharacterAppearance`、`CharacterLook`、`CharacterReferenceAsset`、`CharacterFaceEmbedding` | 外貌、造型、参考图、人脸特征 |
| `Tag`、`CharacterTag` | 角色标签 |
| `ProjectLocation` | 项目场景锚图 |
| `ShortDramaScript` | 旧版短剧脚本 |
| `GenerationTask`、`GenerationAttempt` | 通用任务、分镜每次生成的历史版本 |
| `WorkflowRun`、`WorkflowStepRun` | 七步自动流程 |

`GenerationTask.input.kind` 区分用途，例如 `timed_storyboard_director`、`timed_storyboard_director_batch`、`assistant_execution_run`、`producer_checkpoint`。

## 模型配置

| 表 | 用途 |
| --- | --- |
| `AIProvider` | 服务商，含协议、模型列表、配置表单 |
| `UserAIConfig` | 用户的密钥、模型、测试结果 |
| `UserSearchConfig` | 联网搜索配置 |
| `UserGenerationPreference` | 默认选择和并发偏好 |
| `ModelCall` | 每次文字、看图和联网搜索请求的运行记录，不含内容，保留 90 天 |

## 时间分镜与剪辑

| 表 | 用途 |
| --- | --- |
| `TimedStoryboardRevision` | 每次保存一条完整分镜，按用户、工作区和版本唯一 |
| `VideoEditTimeline` | 每个项目一条剪辑时间线，片段以 JSON 保存并带版本 |

## 资产库

| 表 | 用途 |
| --- | --- |
| `LibraryAsset`、`LibraryAssetRevision`、`LibraryAssetVariant` | 资产、设定版本、变体 |
| `LibraryAssetMedia`、`LibraryAssetSelection`、`LibraryAssetReview` | 图片、选定主图、用途审核 |
| `LibraryAssetInstance`、`LibraryAssetState`、`LibraryAssetAdoption` | 在作品里的实例、剧情状态、采用记录 |
| `LibraryShotPointer`、`LibraryAssetBinding` | 镜头绑定 |
| `LibraryAssetPlan`、`LibraryAssetJob`、`LibraryAssetAttempt`、`LibraryAssetRender` | 生成计划、任务、每次调用、产物 |
| `LibraryAssetSet`、`LibraryAssetLegacyLink` | 项目资产套装、旧角色关联 |

## 项目助手

`AssistantThread`、`AssistantRequest`、`AssistantMessage` 保存会话、请求和消息。

## 剧本与导演（schema 管理）

`WritingWorkspace`、`WritingUnit`、`WritingArtifact`、`WritingRevision`、`WritingReview`、`WritingJob`、`WritingAttempt`、`WritingAuthor`、`WritingTagTemplate`、`WritingSkill`、`WritingReference`、`WritingHandoff`、`WritingWorker`、`DirectorRun`、`DirectorEvent`。说明见创作 Agent 文档。

## 补充 SQL 管理的表

| 表 | 用途 |
| --- | --- |
| `VideoBoard`、`VideoBoardRevision`、`VideoBoardOperation` | 画板当前版本、历史、保存请求回执 |
| `VideoCard`、`VideoCardRevision`、`VideoCardInputRevision` | 卡片、卡片历史、通过校验的输入快照 |
| `VideoBoardGeneration`、`VideoBoardCandidate` | 一次生成请求、其中每个候选 |
| `VideoBoardAttempt`、`VideoBoardRetry` | 失败重试前的留档、重试请求回执 |
| `VideoBoardUpload`、`VideoBoardArtifact` | 上传的参考、画板合成产物 |
| `VideoBoardAdoption` | 采用到剪辑时间线的回执，可撤回 |
| `VideoBoardOptimization` | 提示词优化回执 |
| `VideoBoardVoiceJob`、`VideoBoardVoiceLine` | 画板配音任务和逐句音频 |
| `JimengCanvasLink` | 导入即梦画布的项目、链接、状态和每一步的内容哈希 |
| `VideoQualityReview` | 视频审核结果和人工处理 |
| `DirectorPlanItem`、`DirectorMemory` | 导演计划项、偏好记忆 |
| `StoryBible`、`SceneIntent`、`ArtifactDependency` | 故事圣经、场次意图、产物依赖 |

## 由 SQL 管理的索引

`CreditTransaction_idempotency_key` 是带条件的唯一索引，保证充值、会员、签到、邀请和退款不重复入账，Prisma 不能描述它。素材后台服务启动自检会核对这条索引，缺失时拒绝启动。`Scene_selectedCharacterId_idx` 和 `Scene_selectedCharacterIds_gin_idx` 用于按角色查分镜。
