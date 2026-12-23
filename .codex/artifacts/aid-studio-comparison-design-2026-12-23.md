# aid-studio 对比分析与当前项目优化设计

更新时间为 2026-12-23。本文记录设计评审和首批 P0 实现边界，后续阶段仍按本文的验证门槛推进。

## 1. 范围与证据边界

对比对象是 `shijue-aid/aid-studio` 的浅克隆仓库，分析基线为 commit `bef45393832415fb994b887d79a90800c315d7e9`，仓库时间为 2026-12-16。当前项目基线是本工作区的源码、Prisma schema、现有工作流文档和模块文档。

本轮完成了三路并行只读分析。

| 分析角色 | 关注内容 | 结果 |
| --- | --- | --- |
| aid-studio 架构分析 | 外部仓库的产品、前端、后端、数据、部署和治理 | 识别可借鉴契约与不宜照搬的部分 |
| 当前架构分析 | 当前项目的入口、服务、数据模型、任务和测试 | 确认现有能力和整合缺口 |
| 产品设计分析 | 工作台信息架构、镜头协作、状态反馈和分期 | 形成目标页面、状态机和验收指标 |

没有运行外部仓库，没有安装其依赖，没有调用真实模型，也没有写入生产数据。外部仓库 README 宣称的产品能力不等同于本轮质量、成本或并发验收结果。对比设计形成后，当前项目已按本文 P0 边界落地只读适配层和项目总览页面，具体实现状态见下节。

## 1.1 当前实现状态

已完成的 P0 代码位于 `app/src/lib/task-status.ts`、`app/src/lib/source-snapshot.ts`、`app/src/lib/project-overview.ts`、`app/src/lib/provider-health.ts`、`app/src/services/project-overview.ts`、`app/src/app/api/projects/[id]/overview/route.ts` 和 `app/src/components/project-overview/ProjectOverviewPanel.tsx`。

- 项目总览复用 G0–G12、WritingJob、GenerationTask、AssistantExecution、视频板任务和现有只读预检
- 任务状态投影保留各领域原始值，并输出统一用户状态、错误分类、重试、费用风险和未知回执动作
- SourceSnapshot 目前是适配层，不新建快照表，不替换现有 revision、候选、采用和导出事实源
- Provider 健康摘要只读取已有 `UserAIConfig.testStatus/lastTestedAt` 和配置归属，不发起新探测，不表示生成质量已保证
- 旧项目没有可用视频板时忽略 `EMPTY_BOARD` 预检，避免总览误报视频阻塞

已通过 6 个相关 Vitest 文件共 18 项、TypeScript、目标 ESLint、Prettier 和 `git diff --check`。真实 PostgreSQL、Playwright 和生产构建仍未作为本轮证据运行。

## 2. 结论摘要

aid-studio 值得学习的是一套工作台与治理方法。当前项目值得保留的是更深的剧本版本链、角色一致性资产、时间分镜、视频板、剪辑导出和已有多 Provider 基础。

建议把两边的优点合并为一条主线。

> **项目 → 阶段 → 任务 → 版本 → 证据**

首期不复制 Java 多模块、无限画布或 3D 预演。先在现有 Next.js、Prisma、PostgreSQL 和 worker 体系中补齐项目总览、统一状态、生成前预检、镜头候选采用和任务恢复。后续再按实际使用数据决定是否引入画布或预演。

## 3. 能力对照

| 主题 | aid-studio 的证据 | 当前项目现状 | 设计判断 |
| --- | --- | --- | --- |
| 流程入口 | `README.zh-CN.md` 描述剧本、角色场景、分镜视频、配音、音画同步、预览 | 已有 G0–G12，包含需求、写作、生产清单、时间分镜、导演、资产、生成、质检和导出 | 保留 G0–G12，补一个作品级总览，不再用旧的七步文案 |
| 自由画布 | `frontend/web` 使用 `@xyflow/react`，画布对象和操作分别建表 | 当前项目的核心事实在项目、剧本、场景、资产和视频板 | 先做镜头协调层，画布作为后续受控入口 |
| 导演与预演 | `components/previz`、`components/studio/director`、Three.js 和 WebSocket | 已有导演上下文、时间分镜、视频板和连续性检查 | 复用现有导演服务，先做镜头字段和连戏证据 |
| 任务治理 | `aid_media_task`、回调、租约、回执对账和 Quartz 任务 | 已有 `GenerationTask`、`GenerationAttempt`、`WorkflowRun`、助手执行和 worker | 统一用户状态和任务摘要，不新建第二套队列 |
| 版本治理 | `aid_project_publish_snapshot` 固化 revision、schema、hash 和 JSON 快照 | 写作 revision、审核、资产历史和时间分镜已有版本基础 | 引入统一不可变输入快照语义，先映射现有模型 |
| Agent 和 Skill | runtime agent 稳定身份、草稿、不可变版本和固定 Skill/Tool 依赖 | 已有创作 Agent、剧本 Skill、助手执行和审核服务 | 补版本和依赖展示，所有写入继续走正式服务门禁 |
| 模型与计费 | 后台显式管理 Provider、模型能力、SKU、报价、余额和健康 | 已有 AI Provider、用户配置、积分、连接测试和管理后台 | 把能力、费用和健康前置到生成决策点 |
| 部署运营 | Docker、systemd、MySQL、Redis、RocketMQ、在线升级与回滚测试 | 已有部署脚本、PostgreSQL、worker、生产构建和回滚记录 | 学习发布清单与可回滚运维，不引入同样的中间件规模 |

## 4. aid-studio 中应学习的内容

### 4.1 统一流程壳

aid-studio 将创作流程放在一个入口中，并为每一步提供标题、说明和任务反馈。当前项目已有多个一级入口，用户需要自己理解剧本、素材、分镜、画面、音频、剪辑之间的顺序。

设计上增加项目总览，内容包括当前剧本 revision、分镜 revision、制作 revision、七个可读阶段卡、后台任务数、阻塞数和下一步动作。各阶段卡跳转到已有页面，不复制业务逻辑。

### 4.2 统一媒体任务

aid-studio 把模型提交、回调、异常、租约和补偿作为同一任务域处理。当前项目已有相同底座，但页面仍可能看到 `PENDING`、`PROCESSING`、`RUNNING`、`QUEUED`、`UNKNOWN` 和 `SUBMITTING` 等不同词。

设计上建立一个共享的用户状态投影。底层历史状态保留，API 返回稳定的显示状态、是否可以重试、是否需要核对原任务和下一步动作。

### 4.3 不可变发布快照

`aid_project_publish_snapshot` 把审核通过的内容固定为 revision、schema、content hash 和媒体引用。这个思路适合当前项目的剧本、分镜和导出清单。

设计上每次候选采用、生成提交和导出都保存输入摘要。摘要至少包含 source revision、content hash、dependencies hash、模型能力、费用报价和媒体 hash。新版本生成后，旧稿、旧审核、旧候选仍可回读。

### 4.4 Agent 和 Skill 的版本治理

外部仓库区分稳定 Agent 身份、活动草稿、不可变版本和固定 Skill/Tool 依赖。当前项目已经有 Agent 和 Skill，但用户界面还需要更清楚地显示当前版本、来源、审核和运行结果。

设计上 Agent 只能写候选 revision、报告、绑定或任务计划。正式保存、审核、预算、人工锁和导出仍由项目服务完成。对话中的建议不能显示成已写入事实。

### 4.5 能力、费用和健康前置

外部仓库将模型能力、SKU、余额、连通性和异常任务放在运营后台。当前项目已有能力矩阵、连接测试和积分服务，但主要决策点分散在设置页和生成页。

设计上在生成按钮旁展示模型、输入版本、目标时长、参考槽位、预计积分、最近健康时间和失败后的恢复动作。预检失败时在入口附近显示原因和替代方案。

### 4.6 画布的可靠数据契约

外部仓库的画布区分 workspace、object、operation、operation_object 和 task_binding，并使用客户端 operation id、乐观锁、fence 和撤销前态。

如果未来引入画布，只采用这套数据思想。不要把一整张画布长期塞进一个 JSON，也不要让浏览器 localStorage 成为事实源。当前项目继续以 PostgreSQL 版本、任务和媒体记录为事实源。

## 5. 不建议直接照搬的内容

| 内容 | 原因 | 当前替代方案 |
| --- | --- | --- |
| Java 多模块整体迁移 | 会改变当前 Next.js、Prisma、worker 的边界，迁移成本高 | 提取任务、快照、能力矩阵和发布清单契约 |
| 无限画布首期上线 | 包体、协作、撤销、权限和移动端复杂度高 | 先做镜头工作台和项目任务中心 |
| Three.js 3D 预演首期上线 | 设备、资源、资产和实时协作门槛高 | 先复用导演字段、连戏检查和时间分镜 |
| RocketMQ、MySQL、Redis 全套复制 | 当前项目已有 PostgreSQL 和现有 worker，新增运维面大 | 先用现有持久任务、worker、轮询和事件能力 |
| 外部仓库的页面或静态素材直接复制 | 可能存在产品、品牌和许可适配问题 | 仅借鉴信息架构和交互原则 |
| 把 README 能力当作质量结论 | README 没有给出生成质量、延迟、成本和并发验收数据 | 用当前项目的隔离 PostgreSQL、模拟 Provider 和浏览器旅程验证 |

## 6. 目标信息架构

### 6.1 项目总览

页面顶部显示作品、集数、当前剧本 revision、当前分镜 revision 和当前制作 revision。下面展示阶段卡。

| 阶段卡 | 主要信息 | 主动作 |
| --- | --- | --- |
| 需求与剧本 | 当前稿、审核状态、未保存和上游过期原因 | 继续写作 |
| 生产清单 | 场次、角色、地点、对白覆盖和阻塞数 | 查看生产清单 |
| 分镜与导演 | 分镜 revision、镜头数、连戏问题 | 打开镜头工作台 |
| 资产 | 角色、场景、道具的就绪和缺失数量 | 处理缺失资产 |
| 媒体生成 | 处理中、失败、未知和可采用候选数量 | 查看任务 |
| 质检 | 技术、内容、音频和连戏门禁 | 查看质量报告 |
| 交付 | 导出清单、文件状态和来源完整性 | 预检导出 |

每张卡都显示当前版本、完成数、阻塞数、后台任务数和下一步主按钮。阻塞卡必须提供可执行动作。页面保留“继续上次制作”“查看阻塞”“只读预览”三个入口。

### 6.2 镜头工作台

镜头工作台作为协调层复用 `TimedStoryboardWorkspace`、`VideoBoardWorkspace`、资产面板、质量面板和视频编辑器。

- 顶部显示集、来源正文 revision、分镜 revision、导演 revision 和整体阻塞数
- 左侧显示场次与镜头列表，支持待处理、失败、过期、缺资产、未知回执和已采用筛选
- 中间显示当前镜头预览、A/B/C 候选、实际时长、声音和字幕
- 右侧显示导演字段、资产引用、脚本证据、连戏依赖、历史版本和任务状态
- 所有写操作使用明确对象文案，例如“保存本集分镜”“采用此候选”“重试当前镜头”

镜头卡最少显示 source screenplay revision、source storyboard revision、planned duration、actual duration、dialogue、references、current candidate、status 和 blocking reasons。

### 6.3 任务中心

任务中心是项目级抽屉，不创建独立事实源。它聚合 `WorkflowRun`、`WorkflowStepRun`、`GenerationTask`、`GenerationAttempt`、助手执行和导出任务。

每条任务显示来源、动作、镜头或阶段、模型、费用、当前状态、最近更新时间、错误分类和下一步。刷新后从服务端恢复，未知状态只提供“核对原任务”。

### 6.4 运营入口

继续复用现有管理员页面和模型配置页。后续可增加项目、模型、Provider 的成功率、P95 延迟、余额错误、未知任务数和恢复耗时。运营指标必须可回溯到任务和账本，不做模糊评分。

## 7. 状态与数据契约

### 7.1 用户可见任务状态

底层状态可以保留兼容值，统一投影为下面的状态。

```text
QUEUED
SUBMITTING
PROCESSING
CALLBACK_PENDING
SUCCEEDED
FAILED
UNKNOWN
CANCELED
```

`UNKNOWN` 表示系统无法证明上游是否受理。它只能查询原 operationId、供应商任务号和本地回执。不能自动重新提交。

失败响应至少包含 `errorCode`、`message`、`retryable`、`mayHaveCharged`、`nextAction` 和 `sourceTaskId`。验证错误、余额不足、能力不支持、供应商失败、存储失败和导出失败使用可区分的错误分类。

### 7.2 阶段状态

项目阶段统一显示为 `missing`、`ready`、`review`、`blocked`、`stale`、`running`、`unknown`、`confirm` 和 `skipped`。现有 `app/src/lib/director-stages.ts` 继续作为投影入口。

阶段完成不能只统计完成步骤。工作流中的 review 事件和额外检查应进入阶段聚合，避免七步常量与实际步骤数量不一致。

### 7.3 版本和依赖

每个可交付产物绑定以下字段。

```typescript
interface SourceSnapshot {
  sourceRevisionId: string
  sourceHash: string
  dependenciesHash: string
  schemaVersion: number
  createdAt: string
}
```

媒体候选还需要绑定 modelId、capabilitySnapshot、inputHash、operationId、mediaHash 和 costSnapshot。质量报告绑定 candidateId 和 inputHash。来源变化后只让受影响的下游标记 `stale`。

建议采用影响范围规则。

| 变更 | 需要失效的内容 |
| --- | --- |
| 修改对白或旁白 | 相关字幕、TTS、音画同步和引用该对白的候选视频 |
| 修改镜头时长 | 相关视频时间窗、字幕、音频时间轴和导出清单 |
| 修改角色外观 | 使用该角色外观的图像、视频和相关候选 |
| 修改场景锚点 | 使用该场景锚点的图像、视频和连戏检查 |
| 修改整集顺序 | 受影响镜头的切点、音频时间线和导出清单 |

## 8. 生成与采用流程

```text
只读预检
  → 低成本图像/音频预览
  → 候选生成
  → A/B/C 候选比较
  → 采用当前候选
  → 技术与内容质量检查
  → 进入整集时间线
  → 导出预检
  → 生成 ExportManifest
```

预检包括版本一致性、审核状态、人工锁、资产归属、模型能力、参考槽位、余额、预计费用、并发和已有任务。预检只读，不能产生扣费或上游任务。

低成本预览先验证构图、对白、节奏和字幕。高成本视频生成只接收通过预检且已确认的输入。候选采用创建新的当前指针，不能覆盖历史候选。

整集只有在不存在 `blocked`、`stale`、`unknown`、缺媒体或未完成质量门禁时，才能显示可交付。

## 9. API 设计草案

本项目现有 API 未统一使用 `/v1` 前缀。首期沿用现有路由风格，避免为了命名规范做大范围迁移。新增资源使用名词和子资源，动作只用于不可映射的确认、采用和核对操作。

| 方法 | 路径 | 作用 |
| --- | --- | --- |
| GET | `/api/projects/:id/overview` | 返回阶段卡、版本、阻塞和下一步 |
| GET | `/api/projects/:id/tasks` | 返回项目任务摘要，支持状态、阶段和镜头筛选 |
| POST | `/api/projects/:id/preflight` | 只读生成前预检，返回版本、能力、费用和阻塞项 |
| GET | `/api/projects/:id/shots` | 返回镜头卡和来源证据，支持分页和状态筛选 |
| GET | `/api/shots/:id/candidates` | 返回候选、质量报告和历史版本 |
| POST | `/api/shots/:id/previews` | 以幂等键创建低成本预览任务 |
| POST | `/api/shots/:id/candidates/:candidateId/adopt` | 采用候选并写入当前指针 |
| POST | `/api/tasks/:id/verify` | 查询原任务并收敛 UNKNOWN 状态 |
| POST | `/api/exports/preflight` | 校验整集交付条件和导出来源 |

所有写入接口都需要幂等键、来源 revision 和输入 hash。状态冲突返回 409，能力或业务参数错误返回 422，供应商暂时不可用返回 503 并给出可重试信息。响应统一包含 `data` 和必要的 `meta`，错误包含稳定的 `code`、`message`、`details` 和 `nextAction`。

## 10. 分期路线

### P0 统一工作台和可信状态

交付项目总览、阶段卡、状态投影、任务摘要和只读预检。同步更新 `ARCHITECTURE.md`，让文档从旧七步改为 G0–G12 和当前真实入口。

验收重点包括刷新恢复、双击去重、未知任务提示、版本冲突、阻塞动作、桌面和 375px 手机可达。

### P1 镜头候选与局部失效

交付镜头工作台、候选比较、采用指针、历史版本、输入快照和影响范围提示。先覆盖单镜和小批次，不先开放全剧并发生成。

验收重点包括修改对白只影响必要下游，旧候选保留，候选和质量报告绑定同一 inputHash。

### P2 低成本试剪

交付图像、TTS、字幕和只读音画时间线的低成本预览。高成本视频需要通过预检和确认后才能提交。

验收重点包括预览失败可定向重试，失败不丢输入，时间线来源可回溯。

### P3 质量门禁与交付

交付逐镜质量报告、连戏检查、项目任务中心、导出 manifest 和断点恢复。整集交付条件聚合为硬阻断。

验收重点包括缺片、过期来源、未知任务和未完成质量检查都不能显示可交付。

### P4 受控画布与预演评估

只有在 P0–P3 的使用指标稳定后，评估无限画布和 3D 预演。先做只读导入和单镜演示，按需加载依赖，保留关闭开关。

## 11. 验收指标

### 用户体验

- 用户进入项目后能在一个页面看到版本、阶段、阻塞和下一步
- 保存、提交、后台处理和完成都显示实际动作对象与加载状态
- 刷新后在目标环境内恢复服务端状态，具体阈值先测基线再固化，初始目标为 2 秒
- 失败提示同时说明原因、是否可能扣费和下一步动作
- 桌面和 375px 手机都能完成查看镜头、预览候选、采用结果和返回整集

### 数据可靠性

- 同一镜头连续点击只产生一个 operationId 和一次扣费动作
- UNKNOWN 只查询原任务，不自动重提
- 新 revision 后旧稿、旧审核、旧候选和旧报告保留
- 受影响镜头标记 stale，未受影响镜头保持可用
- 导出 manifest 能回读 source revision、candidate、media hash 和时间线 revision

### 运营质量

- 能按项目、镜头、模型和错误分类查询任务
- 能看到 Provider 最近成功率、P95 延迟、余额或限流错误和最后验证时间
- 能从失败任务回到输入、原回执和可执行恢复动作
- 不能用 Agent 自评、README 描述或模型返回文本代替正式审核证据

## 12. 待决策项

1. 项目总览的阶段卡是否固定为七类，还是直接展示 G0–G12 的细分阶段
2. 低成本预览使用现有视频合成能力，还是先限定为图像、TTS 和字幕
3. 镜头候选是否允许自动采用，默认建议先保持人工采用
4. 任务状态统一投影的字段是否直接扩展现有 `GenerationTask`，还是先在服务层聚合
5. 画布和 3D 预演是否属于当前产品范围，建议以 P0–P3 的使用数据作为进入条件

## 13. 当前工作结论

当前项目不需要重写成 aid-studio。最有价值的优化是把已有能力组织成一个可信工作台，并吸收 aid-studio 在任务、快照、Agent 版本、模型治理和部署回滚上的契约。实现顺序以状态、版本和恢复为先，以新视觉能力为后。

## 14. 全量吸收的实际筛选

本项目按用户价值吸收 aid-studio 的好处，按技术适配落地。完整逐项映射见 `.codex/artifacts/aid-studio-feature-mapping-2026-12-23.md`。

| 决策 | 当前处理 |
| --- | --- |
| 立即吸收 | 项目总览、阶段卡、阻塞动作、任务摘要、统一错误分类、Provider 健康摘要、发布证据台账 |
| 改造吸收 | 媒体任务状态投影、SourceSnapshot 适配层、生成前预检聚合、Agent/Skill 版本展示、模型和 SKU 看板、部署清单 |
| 保留现状并接入总览 | G0–G12、剧本 revision/review、视频板 preflight/candidate/adoption、资产版本和绑定、ExportVerification、现有 FFmpeg 导出 |
| 验证后吸收 | 画布协作、多人在线编辑、导演实时控制、3D 预演、案例广场、计算节点 |
| 不复制实现 | Java 多模块、整套 RocketMQ/MySQL/Redis、浏览器 localStorage 事实源、独立的第二套媒体队列 |

这意味着“全部好的地方”会进入产品路线，但当前项目已经更强的部分继续作为事实源。每个新增能力都必须通过真实用户价值、版本安全、任务可靠性和桌面/375px 验收后才扩展范围。

## 15. 第一批实施边界

第一批只做跨域整合层，不重写已有业务域。

- `ProjectStageSummary` 从 `directorContext` 和 `orchestrate` 投影 G0–G12
- `TaskStatusProjection` 聚合 `GenerationTask`、`WritingJob`、视频板生成和助手执行
- `SourceSnapshot` 适配 `WritingRevision`、视频板输入快照、`LibraryAssetRevision` 和导出 manifest
- `PreflightReport` 复用视频板预检、模型能力、积分报价、审核、人工锁和未知任务
- 项目总览 API 和任务摘要入口复用上述投影

不新增同类事实表，不替换现有视频板采用逻辑，不替换写作审核链，不替换资产历史和导出服务。
