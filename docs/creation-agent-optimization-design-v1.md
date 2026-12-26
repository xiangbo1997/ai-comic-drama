# 创作 Agent 优化设计 v1

## 1. 文档定位

本文是创作 Agent 的产品与工程优化方案。它建立在以下现有设计之上。

- `docs/main-director-agent-design-v0.3.md`
- `docs/ai-comic-drama-agent-workflow-design-v0.2.md`
- `docs/creation-series-production.md`
- 当前源码中的 `WritingWorkspace`、剧本审核、时间分镜、资产绑定和成片质检服务

本方案采用增量改造。现有剧本、历史版本、人工锁、审核报告、资产和媒体不被重写。新能力先以只读分析、候选报告和生产前门禁落地。

## 2. 设计目标

### 2.1 用户目标

作者可以用自然语言完成以下操作。

1. 先讨论和诊断，不改当前稿。
2. 让总导演结合项目事实给出明确建议和取舍。
3. 让编剧、商业审稿、导演和制片审核各自承担清晰职责。
4. 让每场戏有可核对的剧情推进。
5. 让前 30 秒有可见冲突、观众问题和行动结果。
6. 让资金、人物利益、道具和时间线拥有可追溯证据。
7. 让分镜、视频和成片复核都绑定当前正文版本。

### 2.2 工程目标

- 不新增与 `WritingWorkspace` 平行的正文事实源。
- 不把模型输出直接视为审核通过、写入成功、扣费成功或成片完成。
- 所有写入经过用户、项目、版本、人工锁、预算和幂等校验。
- 顾问 Agent 默认只读，只有明确授权的写作任务才创建候选 revision。
- 审核报告引用当前版本的连续原文，旧报告不能放行新版本。
- 失败、未知、等待、刷新和恢复都能从持久状态继续。

### 2.3 非目标

- 本阶段不自动修改作者现有剧本。
- 本阶段不以关键词命中替代因果、动机和证据审查。
- 本阶段不把视频技术通过当作剧情、表演、字幕和口型通过。
- 本阶段不重新设计整套 G0-G12 工作流和数据库事实模型。

## 3. 当前问题摘要

### 3.1 对话入口与导演状态

当前对话已经能区分讨论、查询、写作、重写、分镜、视频和报价。讨论回执也明确说明未改动作品。见 `app/src/services/creation-conversation.ts:2620-2747` 和 `app/src/services/creation-director-decision.ts:78-89`。

静态导演请求可以识别 preserve、change 和 quality，但 `creationDirector()` 会重新创建空的约束对象。见 `app/src/services/creation-conversation.ts:351-383`。这会让“保留当前剧本、不要修改”缺少完整的持久证据。

### 3.2 两条剧本路径的审核能力不一致

正式剧本工作台已有十维审核，包含人物、阻力、因果、资金、节奏、情绪、制作和连续性。见 `app/src/lib/screenplay/quality-review.ts:23-43`。

旧 `production` 路径在 `app/src/services/creation-agent.ts:834-1087` 直接调用 DramaScript 生成和钩子审核。它具备通用的利益冲突、动作代价和节拍提示，但没有同等强度的利益冲突表、资金账链和逐场推进结构。

### 3.3 分镜与成片验收缺少同一条质量证据链

分镜导演已经校验原对白、场次覆盖、前镜状态和空间连续性。见 `app/src/services/creation-storyboard-director.ts:503-511,547-699`。

钩子审核主要核对第一镜、因果升级、兑现、结尾承接和可拍性。它还没有把前 30 秒作为一个独立时间窗接入 screenplay 到 storyboard 的交接。

视频技术审查已经覆盖视频流、时长、画幅、黑屏、停帧、音轨和静音。字幕内容、字幕安全区、台词逐字对齐、关键道具视觉证据和跨镜视觉状态仍然不足。见 `app/src/services/creation-video-audit.ts:156-166`、`app/src/services/creation-video-findings.ts:35-43,179-180` 和 `app/src/services/creation-series.ts:1051-1066`。

## 4. 目标架构

```mermaid
flowchart TD
  U[作者自然语言] --> D[总导演入口]
  D --> I[意图 范围 约束解析]
  I --> F[项目事实与版本核对]
  F --> R{只读讨论还是写入请求}
  R -->|只读| A[多顾问只读审查]
  A --> S[总导演汇总建议与证据]
  R -->|写入| P[写作或制作计划]
  P --> C{用户确认与版本门禁}
  C -->|未确认| Q[计划与阻塞反馈]
  C -->|已确认| W[领域服务写候选或任务]
  W --> V[版本化工作区]
  V --> G[质量证据合同]
  G --> B[生产清单]
  B --> T[时间分镜与导演调度]
  T --> M[资产 预算 媒体任务]
  M --> X[技术 视觉 内容 人工复核]
  X --> O[导出与真实回执]
```

### 4.1 角色分工

| 角色               | 责任                                                           | 允许写入                       |
| ------------------ | -------------------------------------------------------------- | ------------------------------ |
| 总导演 Agent       | 理解口语、恢复指代、核对事实、做取舍、汇总顾问意见、决定下一步 | 导演会话、计划、事件和只读报告 |
| 故事架构顾问       | 检查人物目标、利益、代价、主线和结局承诺                       | 只读建议                       |
| 剧本编剧 Agent     | 按已确认需求生成候选骨架、大纲、节拍和正文                     | 候选 revision                  |
| 商业审稿顾问       | 检查平台开场、节奏、传播台词、评论争议和情绪回报               | 只读报告                       |
| 剧本质量审稿 Agent | 检查十维质量、资金链、连续性和当前原文证据                     | 审核报告                       |
| 分镜导演 Agent     | 设计机位、切点、动作、表演、道具和空间连续性                   | 分镜候选                       |
| 制片与资产 Agent   | 生成生产清单、资产方案、预算和执行计划                         | 计划、绑定候选、任务计划       |
| 视频质检 Agent     | 生成技术、视觉和内容证据                                       | 质检报告                       |
| 领域服务           | 校验权限、版本、锁、费用、幂等、任务和真实回执                 | 当前事实、任务和历史           |

总导演不代替专业顾问写完整剧本。编剧不负责给自己的稿件做最终商业审核。顾问不拥有生产授权。

## 5. 统一质量证据合同

新增一个只读的 `EpisodeQualityEvidence`。它可以先存入审核报告或生产清单的 JSON 字段，后续再决定是否拆成独立表。它必须绑定 `scriptRevisionId`、`contentHash` 和 `dependenciesHash`。

```ts
interface EpisodeQualityEvidence {
  protocol: 1;
  scriptRevisionId: string;
  contentHash: string;
  dependenciesHash: string;
  generatedAt: string;
  status: "pass" | "needs_review" | "unknown";
  conflicts: ConflictEvidence[];
  finance: FinanceEvidence;
  scenes: SceneProgressEvidence[];
  opening: OpeningWindowEvidence;
  characterChanges: CharacterChangeEvidence[];
  props: PropStateEvidence[];
  citations: EvidenceCitation[];
  blockers: QualityBlocker[];
}

interface ConflictEvidence {
  characterId: string;
  goal: string;
  concreteInterest: string;
  knownFacts: string[];
  blockingAction: string;
  cost: string;
  citations: EvidenceCitation[];
}

interface FinanceEvidence {
  entries: Array<{
    amount: number;
    payer?: string;
    receiver?: string;
    purpose: string;
    time: string;
    balanceAfter?: number;
    evidence: EvidenceCitation[];
  }>;
  calculationChecks: Array<{
    expression: string;
    result: number;
    passed: boolean;
  }>;
  status: "pass" | "needs_review" | "unknown";
}

interface SceneProgressEvidence {
  sceneId: string;
  objective: string;
  newInformation: string;
  choice: string;
  consequence: string;
  stateBefore?: string;
  stateAfter?: string;
  status: "pass" | "needs_review" | "unknown";
  citations: EvidenceCitation[];
}

interface OpeningWindowEvidence {
  windowSec: 30;
  segments: Array<{
    startSec: number;
    endSec: number;
    visibleEvent: string;
    audienceQuestion: string;
    actionOrResult: string;
    citations: EvidenceCitation[];
  }>;
  status: "pass" | "needs_review" | "unknown";
}

interface EvidenceCitation {
  revisionId: string;
  episode?: number;
  sceneId?: string;
  field: string;
  quote: string;
}
```

### 5.1 资金证据规则

涉及资金的作品必须记录金额、付款人、收款人、用途、时间、余额和证据位置。数字矛盾直接进入当前审核问题，不用后续拍摄核验替代。

对《妈，你的退休金呢？》的固定测试应核对 `6000 × 12 × 10 = 720000`、三万元手术费、十年生活和医疗支出，以及每一笔款项如何改变人物选择。测试使用虚构固定输入，不读取真实项目数据。

### 5.2 场次推进规则

一场通过的最低证据是目标、新信息、选择和后果都能从当前版本定位。连续场次重复争论同一事实且没有选择、后果或状态变化时，报告至少为 `needs_review`。

场次审核可以建议合并、前移或补充行动，但只读报告不直接改正文。

### 5.3 前 30 秒规则

前 30 秒必须作为独立窗口审核。默认检查四段。

| 时间        | 必须回答                               |
| ----------- | -------------------------------------- |
| 0 至 3 秒   | 观众看到什么立即发生的阻碍             |
| 3 至 10 秒  | 谁要解决什么，谁明确阻止               |
| 10 至 20 秒 | 压力如何升级，人物付出什么代价         |
| 20 至 30 秒 | 哪个行动改变了下一步，观众还要追问什么 |

提示词中的“钩子”字段只能作为索引。最终是否通过，必须有当前正文、动作或道具的可定位证据。

## 6. 主导演与只读多顾问流程

### 6.1 意图保护

在模型解析前运行轻量规则，识别“先分析”“只讨论”“不要改”“先别生成”“保留当前剧本”等约束。规则不直接决定复杂的局部修改，只负责防止明显的只读请求进入 mutation 或 production。

导演会话必须保存解析后的 `DirectorRequest`，包括 preserve、change、quality、confirmation 和 ambiguity。后续模型只补全缺失字段，不能覆盖已确认的只读约束。

### 6.2 顾问调用

只读讨论最多并行调用四个顾问。每个顾问返回固定结构。

```ts
interface AdvisoryReport {
  role: "story" | "commercial" | "screenplay" | "director";
  status: "completed" | "timeout" | "unavailable";
  summary: string;
  findings: Array<{
    priority: "P0" | "P1" | "P2" | "P3";
    location: string;
    evidence: EvidenceCitation[];
    recommendation: string;
  }>;
  questions: string[];
}
```

总导演汇总时必须区分事实、顾问判断、不同意见和待作者决定事项。单个顾问失败时标记缺席，不能伪装成全体共识。

### 6.3 上下文摘要

讨论上下文先生成结构化摘要，再选择正文片段。摘要优先保留以下内容。

1. 当前版本和审核版本
2. 用户本轮点名的数字、人物、道具、场次和平台要求
3. 开场、反转、结尾和资金链证据
4. 受影响集数和上游依赖
5. 被省略的正文范围

正文过长时，回复必须明确“本轮未读取哪些内容”。

## 7. 统一写作与制作工作流

```mermaid
flowchart LR
  A[需求与必保项] --> B[故事策划]
  B --> C[剧本候选]
  C --> D[独立商业与质量审核]
  D --> E{作者决定}
  E -->|保持| F[当前版本]
  E -->|修订| C
  E -->|暂不处理| G[只读报告]
  F --> H[质量证据合同]
  H --> I[生产清单]
  I --> J[时间分镜]
  J --> K[导演调度与资产绑定]
  K --> L[报价与用户确认]
  L --> M[视频任务]
  M --> N[三层质检]
  N --> O[导出]
```

### 7.1 写作放行

正式剧本进入分镜前，必须满足以下条件。

- 当前正文 revision 与审核 revision 一致
- 需求、骨架、规划和分集依赖没有过期
- 十维审核没有阻塞问题
- `EpisodeQualityEvidence` 的资金、场次推进和前 30 秒证据已通过或明确标记为待人工核对
- 人工锁和作者选择没有冲突

### 7.2 分镜放行

分镜交接继续复用现有 `storyboardReviewStep` 和 `TimedStoryboard`。新增质量证据检查，要求分镜保留：

- 开场窗口对应的镜头
- 每场的目标和结果
- 关键资金、账本、检查单等道具状态
- 前镜人物、站位、视线和持物状态
- 原对白和说话人

分镜导演可以调整机位和切点，不能改写正文对白、增删剧情或把标签当作因果证据。

### 7.3 视频质检放行

视频审核分成三层。

1. 机器技术层。探测视频流、画幅、时长、黑屏、停帧、音轨、响度和解码。
2. 独立视觉内容层。核对人物、场景、道具、动作、前后镜状态、剧情动作和关键台词窗口。
3. 人工确认层。确认表演、口型、字幕、声音、剧情和交付完整性。

片段生成阶段可以没有字幕，但整集合成后的审核必须检查字幕文本、时间、可读性和安全区。片段没有字幕不能被误报为整集字幕通过。

## 8. API 与服务契约

优先扩展现有 `creation-agent/conversation`、剧本工作区和生产清单服务，不新建平行入口。

### 8.1 只读分析请求

```ts
interface DiscussionRequest {
  thread: string;
  requestId: string;
  message: string;
  scope?: { seriesId?: string; projectId?: string; episode?: number };
  readOnly: true;
}
```

服务端必须返回当前版本、分析范围、顾问状态、引用证据和是否省略正文。它不能返回“已修改”“已提交”“已扣费”之类未经领域服务确认的结果。

### 8.2 质量证据读取

质量证据读取按当前用户和项目归属查询，并校验 `scriptRevisionId`、`contentHash`、`dependenciesHash`。版本不匹配返回冲突状态，不能静默复用旧证据。

### 8.3 错误状态

| 场景         | 状态                    | 用户动作                         |
| ------------ | ----------------------- | -------------------------------- |
| 请求格式错误 | 422                     | 修正范围或字段                   |
| 版本已变化   | 409                     | 打开当前稿并重新核对             |
| 无权限       | 403                     | 返回当前项目入口，不泄露资源详情 |
| 后台暂不可用 | 503                     | 保留输入，稍后重试               |
| 外部结果未知 | 200 配合 `unknown` 状态 | 先查询原回执，不重复提交         |

## 9. 数据与版本策略

第一阶段不增加新的正文主表。建议按以下顺序复用现有数据。

1. `WritingRevision` 绑定质量证据的 `revisionId` 和 hash。
2. `WritingReview` 或生产清单保存 `EpisodeQualityEvidence`。
3. `GenerationTask.output` 保存顾问状态、计划、失败和恢复信息。
4. `TimedStoryboardRevision` 保存分镜来源版本和质量证据 hash。
5. `GenerationPlan`、资产绑定和导出回执继续保存来源版本、依赖 hash 和媒体 hash。

只有当查询量、报告大小或审计要求明确超过 JSON 字段的适用范围时，才把顾问报告或场次证据拆成独立表。

## 10. 测试策略

### 10.1 单元合同测试

- 只读意图不会创建写作、分镜、视频或报价任务
- preserve/change 约束会进入导演会话
- 顾问超时显示缺席，不伪造通过
- 资金算式和收付人证据可定位
- 重复争论场次会被标记
- 前 30 秒窗口缺少可见行动时阻断或待审
- 旧审核报告不能匹配新 revision
- 只读报告引用当前版本连续原文

### 10.2 PostgreSQL 测试

- 同一 requestId 幂等
- 不同用户不能读取或写入对方项目
- 版本变化返回冲突
- 人工锁阻止修订和制作
- 失败后保留原稿、报告和输入
- 刷新后恢复等待、失败、未知和继续状态

### 10.3 浏览器测试

桌面和手机都覆盖以下流程。

1. 输入“先分析，不改当前剧本”
2. 查看顾问报告、证据和缺席状态
3. 选择修订后显示候选，不覆盖原稿
4. 当前版本变化后显示重新核对
5. 后台处理中按钮显示动作和加载状态
6. 失败后保留输入并提供继续入口
7. 刷新后恢复原状态
8. 生产前显示真实版本、预算和质量阻塞项

### 10.4 固定虚构回放

建立不依赖线上模型的固定虚构故事夹具，至少包含金额、时间、人物利益、关键道具、开场和结尾钩子。回放断言结构化证据和门禁，不断言某个模型一定生成某句台词。

## 11. 分阶段落地

### 阶段一，安全边界与证据合同

- 修复导演会话约束丢失
- 增加只读否定语句回归矩阵
- 定义 `EpisodeQualityEvidence`
- 先在正式 screenplay 工作台生成只读报告
- 不改变当前剧本和 production 任务行为

### 阶段二，统一写作质量门

- 将资金、利益、场次推进和前 30 秒接入 production 路径
- 分镜交接读取质量证据
- 过期证据阻止分镜，不改正文
- 增加固定虚构合同测试

### 阶段三，多顾问讨论

- 并行调用故事、商业、剧本和导演顾问
- 主导演汇总共识、分歧和推荐
- 增加超时、降级和可追溯事件
- 先只读上线，再决定是否接入候选修订

### 阶段四，成片证据闭环

- 视觉审核加入道具、场景和前镜状态
- 增加 ASR、OCR、字幕安全区和台词对齐
- 区分机器、视觉和人工三层状态
- 合成后再判定整集交付

### 阶段五，指标与持续优化

离线统计以下指标，暂不把它们当作自动放行条件。

- 前 30 秒有效信息覆盖率
- 每场新增信息、选择和后果覆盖率
- 资金证据完整率
- 审核报告引用可定位率
- 旧报告误匹配拦截率
- 分镜版本过期拦截率
- 视频字幕和台词对齐问题率
- 失败后继续完成率

## 12. 验收标准

本设计完成后，应满足以下结果。

1. 作者说“不要改当前剧本，只给建议”时，系统只生成只读报告。
2. 报告明确显示当前版本、分析范围、顾问角色、证据位置和缺席顾问。
3. 任何资金线都能追踪金额、收付人、用途、时间、余额和原文证据。
4. 每场都能看到目标、新信息、选择和后果。
5. 前 30 秒能定位可见冲突、观众问题、压力升级和改变下一步的行动。
6. 质量证据、审核、分镜、资产和视频都绑定同一正文 revision。
7. 版本变化、人工锁、未知任务、失败和预算不足都会阻止错误的下游动作。
8. 成片报告区分机器技术、视觉内容和人工确认三层结果。
9. 原稿和历史版本始终保留，任何自动修订都先生成候选。
10. 用户关闭主创作 Agent 后，仍能用手动工作区完成同一条生产链。

## 13. 风险与取舍

### 结构化字段增加写作成本

先将字段作为审核证据，不强迫作者在编辑器里手工填写。模型无法提供证据时标记未知，由作者决定是否补充。

### 多顾问增加调用时间和费用

只读顾问默认使用并发和可配置上限。讨论阶段可以先使用两个顾问，涉及正式交接时再启用四顾问。任何顾问结果都不自动扣费或提交生产。

### 过严门禁影响创作速度

把“当前稿必须修订”和“进入制作前需要核对”分开。确实属于读演或现场核验的事项保留为 `VERIFY_REQUIRED`，文本矛盾、资金算式和知情顺序问题继续阻断。

### 旧链路行为变化

先为旧链路生成质量证据并只读展示，连续回放稳定后再接生产门禁。所有新门禁都按 revision 和 hash 可回退。
