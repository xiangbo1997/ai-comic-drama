# 02 数据模型

数据表分两部分。大部分在 `app/prisma/schema.prisma`，另有 22 张由补充 SQL 建立，用于视频画板、视频审核和导演记录。

## 改表方法

在 `app/` 执行 `pnpm db:push`。它先执行 `prisma db push`，再按顺序执行补充 SQL。每个 SQL 都可以重复执行。

- `prisma/external-tables.ts` 登记所有由补充 SQL 建立的表。**没有登记的表会被 `prisma db push` 当作多余的表删掉。**
- `scripts/db-push.mjs` 是补充 SQL 的执行清单。
- `tests/db-external-tables.test.ts` 核对两处一致。

新增一张补充表时，写好可重复执行的 SQL，加进执行清单，再登记表名。只需要补建表时用 `pnpm db:push --sql-only`。

服务器没有迁移历史，不能使用 `prisma migrate deploy`。在空库上按顺序执行 `prisma/migrations` 也会失败，因为早期的表是用 `db push` 建的。删除字段或表之前先备份，代码回滚不会恢复数据。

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
| `VideoQualityReview` | 视频审核结果和人工处理 |
| `DirectorPlanItem`、`DirectorMemory` | 导演计划项、偏好记忆 |
| `StoryBible`、`SceneIntent`、`ArtifactDependency` | 故事圣经、场次意图、产物依赖 |

## 由 SQL 管理的索引

`CreditTransaction_idempotency_key` 是带条件的唯一索引，保证充值、会员、签到、邀请和退款不重复入账，Prisma 不能描述它。素材后台服务启动自检会核对这条索引，缺失时拒绝启动。`Scene_selectedCharacterId_idx` 和 `Scene_selectedCharacterIds_gin_idx` 用于按角色查分镜。
