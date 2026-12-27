# 当前项目分析（分析角色 7–10）

- 分析对象：`/software/ai-comic-drama`
- 分析时间：2026-12-15
- 证据范围：当前工作区源码、`app/prisma/schema.prisma`、`ARCHITECTURE.md`、`docs/competitor-research-2026-11.md`、`docs/optimization-final-2026-11.md`、`.codex/verification.md`
- 证据边界：当前工作区有大量未提交业务改动，本分析只读，没有修改业务源码。历史文档中的已完成状态按文档记录引用，不把它们当作本轮重新运行的结果。

## 角色 7：现有产品能力地图

### 已有能力

1. **项目与系列组织**
   - `Series` 承载世界观、主角、风格、画幅和跨集 `storyBible`，`Project` 代表单集或独立作品。来源：`app/prisma/schema.prisma` 的 `Series`、`Project`。
   - 项目页支持服务端搜索、游标分页、系列分组和处理中项目轮询。来源：`app/src/app/(dashboard)/projects/page.tsx`。

2. **剧本写作与审核**
   - 页面和服务覆盖需求、骨架、全剧规划、分集大纲、正文、历史、审核、修复、导出、参考资料和个人 Skill。来源：`app/src/app/(dashboard)/screenplays/**`、`app/src/components/screenplay/**`、`app/src/services/screenplay/**`。
   - 审核结果和修复状态有版本绑定、历史留存、过时状态及人工锁处理。来源：`app/src/services/screenplay/quality-review.ts`、`app/src/services/screenplay/history.ts`、`app/src/components/screenplay/WritingReviewPanel.tsx`。

3. **素材与一致性资产**
   - 用户级角色库、项目角色关联、角色外观、参考资产、脸部 embedding、换装 look、地点空景和分镜角色关联均已建模。来源：`app/prisma/schema.prisma` 的 `Character`、`CharacterAppearance`、`CharacterReferenceAsset`、`CharacterFaceEmbedding`、`CharacterLook`、`ProjectLocation`、`SceneCharacter`。
   - 素材制作包含剧本/分镜导入、提取候选、参考图生成、提示词复制、资产集和项目资产。来源：`app/src/components/assets/**`、`app/src/services/assets/**`。

4. **分镜、视频与音频制作**
   - `Scene` 已包含对白、旁白、情绪、景别、运镜、动作节拍、地点、服装和多角色选择等字段，并关联图片、视频、音频及生成尝试。来源：`app/prisma/schema.prisma` 的 `Scene`、`GenerationAttempt`。
   - 时间分镜、视频画板、视频生成、视频剪辑、预览播放器、字幕、BGM、音效和导出校验形成制作链。来源：`app/src/components/storyboard/**`、`app/src/components/video-board/**`、`app/src/components/preview-player/**`、`app/src/services/video-synthesis/**`、`app/src/services/export-verification.ts`。

5. **AI 助手与自动制作**
   - 项目/系列助手支持对话、记忆、计划、执行、停止、刷新恢复、未知状态和重试。来源：`app/src/components/project-assistant/**`、`app/src/services/assistant-execution/**`、`AssistantThread`/`AssistantRequest`/`AssistantMessage` 数据模型。
   - 模型配置支持 LLM、图像、视频、TTS、多协议、用户自定义 Provider、连接测试和默认模型。来源：`app/src/services/ai/**`、`app/src/app/(dashboard)/settings/ai-models/page.tsx`、`AIProvider`/`UserAIConfig` 数据模型。

### 产品结构上的观察

- 当前导航已将剧本、时间分镜、素材制作、资产库、视频生成、视频剪辑、积分、模型配置作为八个一级入口。来源：`app/src/app/(dashboard)/dashboard-shell.tsx`。
- 能力覆盖较完整，主要问题是跨阶段状态和下一步指引需要统一。相同的角色、分镜、任务和审核信息在多个页面显示，用户仍需理解各入口之间的关系。
- `ARCHITECTURE.md` 仍用“文本输入 → 分镜解析 → 角色设置 → 图像生成 → 视频生成 → 语音合成 → 导出”的七步描述，当前产品已增加剧本审核、时间分镜导演、视频画板和剪辑工作区。该架构文档应更新为当前真实导航和阶段状态。

## 角色 8：架构、数据与任务可靠性

### 现有基础

- 全栈采用 Next.js App Router、React、React Query、Prisma/PostgreSQL。API 以 `app/src/app/api/**` 为入口，业务服务位于 `app/src/services/**`，基础设施位于 `app/src/lib/**`。来源：`ARCHITECTURE.md`、`app/src/app/api/CLAUDE.md`、`app/src/services/CLAUDE.md`。
- `GenerationTask`、`GenerationAttempt`、`WorkflowRun`、`WorkflowStepRun`、写作工作区历史和助手执行记录提供持久化任务轨迹。来源：`app/prisma/schema.prisma`。
- 任务有 `PENDING`、`PROCESSING`、`COMPLETED`、`FAILED` 等状态，页面对长任务使用轮询、刷新恢复、失败重试和未知状态提示。来源：`app/src/components/storyboard/StoryboardSegmentVideo.tsx`、`TimedStoryboardWorkspace.tsx`、`AssistantExecutionPanel.tsx`。
- 多处采用 `operationId`、租约、请求去重、版本 hash、事务回滚和旧版本保留。来源：`app/src/services/assistant-execution/**`、`app/src/services/screenplay/**`、`app/src/components/assets/EpisodeReferenceBatch.tsx`、相关 PostgreSQL 集成测试。

### 主要架构优化方向

1. **统一任务状态合同**
   - 当前页面和服务同时使用 `PENDING`、`PROCESSING`、`RUNNING`、`QUEUED`、`UNKNOWN`、`SUBMITTING` 等词。来源：`app/src/components/**` 中的状态判断。
   - 建议建立共享任务状态枚举和显示映射，明确“已提交但回执未知”“后台处理中”“可安全重试”“已完成但结果待核对”四类用户语义。API 和 React Query 共同使用同一合同。

2. **统一版本与依赖失效图**
   - 剧本审核已有版本 hash，素材、分镜、视觉审核和导出也有不同的来源字段。建议用统一 `sourceRevisionId/sourceHash` 记录所有可审计产物，并计算下游失效范围。这样可解释“改对白为什么只让音频失效”“改角色外观为什么需要重做图片和视频”。

3. **任务队列的可观测性**
   - 数据模型已记录尝试、成本、错误和时间，但用户端无法在一个入口看到任务批次、供应商、重试次数和预计剩余工作。建议增加项目级任务中心或可折叠任务抽屉，沿用现有状态读取接口，不新增另一套队列。

4. **外部 Provider 适配边界**
   - `services/ai/providers/**` 已覆盖多协议和异步视频，但不同模型的能力、时长、画幅和失败类型需要在生成前以能力合同返回。来源：`app/src/services/ai/video-capabilities.ts`、`provider-factory.ts`。
   - 建议在提交前显示模型能力差异、积分估算和不支持参数，避免任务进入队列后才失败。

5. **数据模型维护**
   - `schema.prisma` 已包含较多历史兼容字段和 JSONB。应为 JSON 字段建立版本/规范化边界，避免字符串序列化比较造成同一草稿误判。历史文档已记录此类问题，见 `docs/optimization-final-2026-11.md`。

## 角色 9：创作体验与移动端

### 已有体验基础

- Dashboard 在 `xl` 以上显示横向一级导航，窄屏显示 4×2 网格导航，按钮有 `aria-current` 和最小触控高度。来源：`app/src/app/(dashboard)/dashboard-shell.tsx`。
- 长任务按钮保留动作名称并显示加载状态，多个模块提供 `role="status"`、`role="alert"`、刷新、重试和失败原因。来源：`app/src/components/storyboard/**`、`project-assistant/**`、`video-board/**`。
- 剧本、资产、时间分镜、视频画板和编辑器已有 375px 与桌面 Playwright 组件覆盖。来源：`app/e2e/components/**`、`.codex/verification.md`。

### 体验缺口与建议

1. **阶段入口需要有“当前状态 + 下一步”**
   - 一级导航按模块排列，缺少作品级进度。建议在项目详情和项目卡片显示剧本、素材、分镜、画面、音频、剪辑、导出的就绪状态和阻塞原因，点击状态直接进入对应入口。

2. **等待状态需跨页恢复**
   - 现有组件通常在当前页面轮询。用户从页面离开后，任务仍在后台，但回到项目时需重新理解状态。建议建立项目级任务摘要 API，所有入口读取同一状态并提供“刷新后继续显示”。

3. **手机端优先减少横向工作区**
   - 画板、时间轴、分镜表在手机上信息密度高。建议默认单列卡片和分组折叠，横向滚动仅用于时间轴与表格。每个批量动作固定在可见操作区，避免用户在长列表末端寻找提交按钮。

4. **成本和影响范围放在决策点**
   - 生成、批量生成和重试按钮附近应显示预计积分、镜头数量、受影响下游资产和失败后可恢复方式。当前积分页和模型配置独立存在，距离生成决策较远。

5. **局部修改优先**
   - 现有 `GenerationAttempt`、分镜版本和视频剪辑已支持历史。建议在单镜卡片把“改提示词、换参考图、重做视频、恢复旧版”放在同一上下文，避免用户回到多个模块。

## 角色 10：质量工程与运营

### 已有质量基础

- 单元测试、API 测试、隔离 PostgreSQL 测试、Playwright 组件测试、生产构建和 worker 自检均已在项目中使用。来源：`app/package.json`、`app/tests/**`、`app/e2e/**`、`.codex/verification.md`。
- 关键链路已有并发、幂等、版本绑定、回滚、失败恢复、手机和桌面覆盖。历史验收记录显示剧本、时间分镜、资产制作、视频画板和动态漫画等模块均有定向验证。
- 管理端包含用户、订单、积分、运行、设置和审计日志，数据模型提供 `AdminAuditLog`、`CreditTransaction` 和系统配置。来源：`app/src/app/(dashboard)/admin/**`、`app/prisma/schema.prisma`。

### 优化方向

1. **把质量门槛从模块测试提升到用户旅程**
   - 保留现有定向测试，补充从“导入故事 → 角色就绪 → 分镜确认 → 低成本预览 → 关键镜生成 → 配音 → 导出”的桌面和手机旅程。断言应包含保存、等待、失败、刷新恢复和结果可追溯。

2. **建立真实失败分类统计**
   - Provider 错误、输入校验失败、积分不足、任务未知、存储失败和导出失败应分别统计。`GenerationTask.error` 和审计日志已提供落点，可在管理端汇总，不要仅依赖日志文本。

3. **运营指标围绕恢复和成本**
   - 建议记录首个可预览版本耗时、每集生成失败率、局部重试率、平均重试次数、每分钟成片积分、从失败到恢复的时间、审核过期率。公开播放量或“爆款率”必须通过独立样片实验验证，不从代码测试推断。

4. **供应商和模型健康检查**
   - 复用现有连接测试和 `health` API，增加按模型的最近成功率、P95 延迟、限流/余额错误和最后验证时间，生成前给出可执行提示。

5. **发布与回退资料化**
   - 当前 `.codex/verification.md` 记录详尽但跨度大。建议每次发布附机器可读 manifest、源码/资源 hash、迁移清单、回退点和关键业务检查，便于运营人员快速核对。

## 当前项目优先级建议

| 优先级 | 优化方向 | 价值 | 主要证据/入口 | 建议验收 |
| --- | --- | --- | --- | --- |
| P0 | 统一任务状态、刷新恢复和失败分类 | 降低重复提交与未知状态误操作 | `GenerationTask`、助手执行、分镜组件 | 同一任务跨页面/刷新读取一致，失败原因可操作，重复提交不增加任务 |
| P0 | 项目级阶段进度和阻塞摘要 | 缩短从入口到下一步的认知路径 | Dashboard、Projects、Screenplays、Storyboards | 新用户完成首个可预览版本时无需猜测入口，桌面/375px 均可达 |
| P0 | 生成前能力、成本、影响范围预检 | 减少高成本失败 | `video-capabilities.ts`、模型配置、积分服务 | 不支持参数在提交前阻止并给出替代动作，预计成本与实际账本可解释 |
| P1 | 统一版本/依赖失效图和单镜修订 | 避免全量重跑，保留旧成果 | `GenerationAttempt`、剧本审核历史、场景版本 | 改对白、镜长、角色外观分别只失效必要下游，旧版可恢复 |
| P1 | 项目任务中心与 Provider 健康 | 提升后台任务可见性和运营排障效率 | `WorkflowRun`、`GenerationTask`、health/admin | 按项目和模型查看运行中、失败、重试、成本和最近健康 |
| P1 | 低成本预览优先路径 | 用较低成本验证节奏和对白 | 预览播放器、混合渲染、视频合成 | 纯图+音频预览可在关键镜生成前完成，修改预览不触发无关视频任务 |
| P2 | 手机端单列与批量操作重排 | 提高触屏完成率 | Dashboard、时间分镜、画板、剪辑 | 375px 下无横向溢出，关键按钮在视口内可见，长任务状态不丢失 |
| P2 | 质量和运营指标看板 | 用数据校准产品决策 | Admin、CreditTransaction、GenerationTask | 指标按项目/模型/失败类型可筛选，来源和时间窗口明确 |

## 建议验证顺序

1. 先用现有模拟 Provider 和隔离 PostgreSQL 验证统一任务状态、版本失效和成本预检。
2. 再用 Playwright 跑 1280px 与 375px 的完整创作旅程，覆盖正常、等待、失败、刷新和重试。
3. 以固定三类短故事做小样片，记录首个预览耗时、重试、成本和人工修订，不将样片结果外推成播放量保证。
4. 最后在管理端接入模型健康和运营指标，使用真实任务历史做回放，避免为验证而调用付费生成。
