# aid-studio 全量能力吸收映射

更新时间为 2026-12-23。本文把外部仓库中有实际产品价值的能力逐项映射到当前项目，并标记采用方式。这里的“拒绝”只表示拒绝照搬某种实现方式，相关用户价值仍会由当前项目已有能力或改造方案覆盖。

## 决策口径

- **吸收** 直接补入当前项目的能力范围，当前项目尚未提供同等能力
- **改造** 吸收用户价值和契约，使用当前 Next.js、Prisma、PostgreSQL、worker 和既有领域服务落地
- **保留现状** 当前项目已有同等或更强能力，只补文档、状态映射或验收，不再造重复模块
- **拒绝** 外部实现方式不适合当前项目，保留对应的合理目标并用现有架构替代

## 全量映射表

| aid-studio 能力 | 外部证据 | 当前项目复用点 | 缺口 | 决策 | 计划阶段 | 判断依据与验收 |
| --- | --- | --- | --- | --- | --- | --- |
| 流程化创作入口 | `README.zh-CN.md` 的剧本、角色场景、分镜视频、配音、预览流程，`frontend/web/app/create/**` | `/creation-agent`、`/screenplays`、`/storyboards`、`/asset-creation`、`/video-generation`、`/video-edit` | 一级入口多，作品级进度和下一步不集中 | 改造 | P0 | 增加项目总览和阶段卡。用户进入项目后可看到版本、阻塞、后台任务和下一步 |
| 步骤元数据和新手引导 | `createFlowStepMeta.ts`、`components/onboarding/**` | `director-stages.ts` 已有 G0–G12、角色和门禁 | 旧 `ARCHITECTURE.md` 仍是七步，页面缺少统一引导 | 吸收 | P0 | G0–G12 成为唯一阶段事实，补桌面和 375px 引导，阻塞处给直接动作 |
| 阶段进度聚合 | `current_step`、episode 状态、步骤页面 | `WorkflowRun`、`WorkflowStepRun`、`director-stages.ts` | `progress.ts` 固定七步，无法反映 review 和额外步骤 | 改造 | P0 | 由阶段状态聚合完成数、阻塞数、过期数和运行任务。进度与实际步骤一致 |
| 统一媒体任务 | `aid_media_task`、任务回调、租约和补偿服务 | `GenerationTask`、`GenerationAttempt`、资产 job、写作 job、worker | 用户态状态词不统一，任务摘要分散 | 改造 | P0 | 投影为 QUEUED、SUBMITTING、PROCESSING、CALLBACK_PENDING、SUCCEEDED、FAILED、UNKNOWN、CANCELED。未知任务只核对原 operationId |
| 任务幂等与租约 | `client operation_id`、task binding、租约和 Quartz 恢复任务 | WritingJob、LibraryAssetJob、AssistantExecution、advisory lock | 生成任务主表缺统一 operationId、fence、lease 语义 | 改造 | P0/P1 | 同一请求只产生一个任务和扣费。刷新、worker 重启和重复点击后状态一致 |
| 不可变发布快照 | `aid_project_publish_snapshot`、revision、schema、content_hash、snapshot_json | WritingRevision、WritingReview、TimedStoryboardRevision、VideoExportManifest | 剧本、分镜、媒体输入的快照语义未完全统一 | 吸收 | P0/P1 | 增加统一 SourceSnapshot 读取层。候选、审核、任务和导出绑定 sourceRevision、contentHash、dependenciesHash |
| 局部依赖失效 | 发布快照媒体索引和版本绑定 | `WritingRevision.dependenciesHash`、asset binding、scene hash、video board manifest | 修改上游后部分下游仍需要人工判断 | 吸收 | P1 | 修改对白只使字幕、TTS 和相关视频 stale。修改角色外观只影响引用镜头。旧候选继续可回读 |
| Agent 稳定身份和不可变版本 | `aid_runtime_agent`、draft、version、module binding | `services/agents/**`、`assistant-execution/**`、`WritingSkill` | Agent 版本和 Skill/Tool 依赖展示不完整 | 改造 | P1 | Agent 只能写候选、报告和计划。正式写入仍经过版本、审核、锁和预算门禁 |
| Skill 目录和依赖管理 | `aid_skill`、`aid_skill_version`、`aid_skill_run`、run events | `.agents/skills`、WritingSkill、builtin skills、assistant skills | Skill 运行结果、版本和依赖在用户侧不可见 | 改造 | P1 | 显示 Skill 版本、来源、输入输出契约和运行回执。失败可继续或重试 |
| Agent 澄清、预算、审批 | `AssistantQuestionDeck`、`AssistantRunBudgetEditor`、approval card | AssistantRequest、assistant execution、budget、确认门禁 | 已有能力分散在助手执行和制作计划中 | 保留现状 | P0/P1 | 复用现有实现，统一入口展示报价、范围、余额、确认和恢复，不重复造审批系统 |
| 模型能力矩阵 | Provider、model capability、SKU、官方能力证据 | `video-capabilities.ts`、provider factory、AIProvider、UserAIConfig | 能力信息仍分散在模型配置和生成入口 | 改造 | P0 | 生成前显示画幅、时长、参考槽位、协议和不支持原因。单一能力表供 UI、报价和提交共用 |
| 费用、余额和报价预检 | `BillingQuote`、SKU、余额和预冻结 | system-config、CreditTransaction、pricing、video board preflight | 预检结果未统一出现在所有高成本按钮旁 | 改造 | P0 | 预检返回预计积分、余额、可能扣费、模型和输入版本。报价变化要求重新确认 |
| Provider 健康与异常运营 | model health、request log、provider balance、异常任务后台 | AI connectivity test、admin ops、GenerationTask error、health API | 缺模型维度成功率、P95、余额和限流统计 | 吸收 | P1/P3 | 管理端能按 Provider 和模型查看成功率、延迟、错误类型、最近验证时间和未知任务数 |
| 画布节点和连线 | `frontend/web/components/studio/canvas/**`、`@xyflow/react` | 当前项目项目、场景、资产、视频板是事实源 | 缺自由节点画布和协作操作模型 | 改造 | P4 | 吸收 workspace/object/operation/task_binding 契约。节点只引用已有资产、镜头和任务，不能另存一套事实 |
| 画布操作版本和撤销 | `aid_canvas_operation`、`operation_object`、object version、lock fence | 当前服务已有 CAS、advisory lock、revision 和 operationId 模式 | 缺统一 canvas operation log | 改造 | P4 | 采用操作幂等键、乐观锁、撤销前态和服务端事件序列。localStorage 只做草稿缓存 |
| 导演台和机位监视器 | `components/studio/director/**`、Director controller | `director-board.ts`、`director-context.ts`、VideoBoardWorkspace、continuity-check | 导演字段分散于分镜和视频板 | 改造 | P1/P2 | 镜头工作台统一显示景别、机位、构图、运镜、轴线、站位、光线、切点和连戏证据 |
| 3D 预演台 | `components/previz/**`、Three.js、Previz WebSocket | 当前有时间分镜、视频板、空间连续性和参考资产 | 缺 3D 白模、灯光、动作和实时预演 | 改造 | P4 | 先做只读导入和单镜预演，按需加载依赖。验收通过后再开放编辑、录制和协作 |
| 媒体时间线与本地剪辑 | `@webav/av-*`、`mediabunny`、`VideoPreview`、timeline tracks | `VideoEditTimeline`、preview-player、video-synthesis、FFmpeg、导出 manifest | 当前核心能力已更适合生产视频，需补统一入口 | 保留现状 | P1/P3 | 保留现有 FFmpeg 和服务端导出。吸收外部的波形、帧截取、片段预览和操作反馈 |
| 音频与配音工作台 | `components/steps/dubbing/**`、AudioPicker、voice library | TTS providers、video-board voice、字幕和 BGM 服务 | 音频状态和任务中心还需整合 | 改造 | P2/P3 | 低成本图像加 TTS 加字幕试剪先行，失败可定向重试，音频来源可回溯 |
| 资产库和复用 | `assets` 页面、素材卡、项目资产 | LibraryAsset、Revision、Variant、Media、Selection、Binding、Adoption | 当前资产域已更深，入口仍分散 | 保留现状 | P0/P1 | 以当前 LibraryAsset 为事实源，吸收外部素材卡、批量复用、操作反馈和项目绑定展示 |
| 角色、场景、道具连续性 | 外部 asset center、角色/场景/道具节点和导演引用 | Character、Appearance、ReferenceAsset、FaceEmbedding、ProjectLocation、SceneCharacter、continuity check | 需要在镜头卡集中显示引用用途和版本 | 保留现状 | P1 | 复用现有一致性和地点锚点服务，补引用版本、用途、缺失和受影响镜头显示 |
| 公开作品和案例广场 | `CanvasPublicationGallery`、`CasePlaza`、发布审核 | 当前有项目和导出，缺公开案例广场产品线 | 公开发布、审核、隐私和存储边界未形成 | 吸收 | P3/P4 | 先做明确授权的只读发布快照和审核状态。公开内容与私有资产隔离，支持撤回和审计 |
| 多人协作 | Canvas WebSocket、Director WebSocket、通知 WebSocket | 当前已有 assistant 事件和后台任务轮询，未形成协作工作区 | 缺成员、锁、在线状态和冲突提示 | 改造 | P4 | 先支持同账号多标签页和任务事件。多人编辑需先完成 operation log、成员权限和冲突回放 |
| Onboarding 和空状态引导 | `OnboardingProvider`、`SpotlightTour`、空画布 next steps | 当前有登录、项目页和各工作区空状态 | 缺跨阶段首个成功路径 | 吸收 | P0/P1 | 新用户从导入文本到首个低成本预览有可跳过引导，阻塞状态显示下一步 |
| 模型配置后台 | Provider、模型、计费、业务绑定、连通性测试 | settings/ai-models、AIProvider、UserAIConfig、admin settings | 生成入口与设置页距离较远 | 保留现状 | P0/P1 | 保留当前配置系统，增加从预检失败直接跳到配置和测试的入口 |
| Provider 接入契约 | 公开 Provider 指南、能力声明、任务、计费、回调和错误处理 | providers、video capabilities、connectivity tests、provider errors | 新 Provider 的能力、价格和回调证据需单一登记 | 吸收 | P1/P3 | 新 Provider 必须通过能力矩阵、连通性、报价、错误分类和模拟任务验收 |
| 部署安装、升级和回滚 | `deploy/aid.sh`、Docker、systemd、在线 updater、deploy/tests | `app/deploy/deploy.sh`、systemd、backup.sh、health、发布回滚记录 | 当前服务器无 git，schema 使用 db push，发布清单仍可加强 | 改造 | P1/P3 | 保留当前部署方式，吸收版本 manifest、预检、备份校验、健康回读、失败自动回退和可恢复升级 |
| 运营审计和任务异常 | Admin tasks、audit、provider balance、error logs | admin、AdminAuditLog、CreditTransaction、ops、cleanup | 项目级任务和 Provider 维度看板不完整 | 吸收 | P1/P3 | 增加任务异常分类、积分账本关联、恢复耗时和供应商健康指标 |
| 计算节点和场景助手 | `ComputeNodeController`、scene assistant、runtime node | 当前主要依赖远程 AI Provider，没有 3D 计算节点域 | 缺算力节点注册、能力、心跳、任务调度 | 改造 | P4 | 只有预演需求稳定后引入，采用节点能力声明、租约、心跳、任务取消和资源配额 |
| 公开资源包与示例素材 | 官方 assets 包、导入校验、部署导入 | 当前有 seed、素材库、上传和 R2 | 缺带 hash 的官方示例资产包 | 吸收 | P2/P3 | 增加可选示例包，逐文件 hash 校验，导入不覆盖用户同名资产 |
| 版本发布说明和证据台账 | `model-catalog`、deliverables、release manifest | 当前有 `.codex/verification.md`、部署记录和 provider 配置 | 运行时能力、价格和发布摘要没有统一 machine-readable manifest | 吸收 | P1/P3 | 每次发布记录源码 hash、schema、Provider 能力、测试摘要、回滚点和未验证项 |

## 先落地的跨模块骨架

### 第一层

- `ProjectStageSummary` 统一项目阶段、版本、阻塞和下一步
- `TaskStatusProjection` 统一任务状态、错误分类、重试和未知回执
- `SourceSnapshot` 统一 revision、content hash、dependencies hash 和 schema version
- `PreflightReport` 统一能力、费用、资产、审核、人工锁和任务冲突

### 第二层

- 项目总览页面
- 项目级任务抽屉
- 镜头工作台
- 候选比较与采用指针
- Provider 健康和错误分类看板

### 第三层

- 画布 operation log
- 发布快照和公开作品
- 多人协作
- 受控 3D 预演

## 全量吸收的边界

外部仓库的用户价值全部纳入路线，外部仓库的技术实现按当前项目适配。当前项目已经更强的剧本版本、资产历史、视频合成和导出能力继续作为事实源。任何新模块都不能绕过用户归属、人工锁、审核、预算、幂等、未知回执和历史保留。
