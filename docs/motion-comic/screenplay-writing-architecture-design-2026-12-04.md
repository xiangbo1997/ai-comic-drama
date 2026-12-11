# 剧本撰写模块：架构设计与技术边界

日期：2026-12-04。状态：待两位独立审核；本报告只作源码分析和设计，没有实施新接口、调用付费模型或修改业务数据。

## 1. 架构结论

新增独立的 `/screenplays` 工作区，将“长篇故事创作”与现有“单集制片”分开。撰写工作区拥有故事需求、参考资料、作者技法设定、骨架、故事线、人物关系、伏笔、逐集大纲、节拍毛坯、传统剧本、审稿与版本历史；现有 `Series/Project/producer-runs` 在用户选择单集进入制作时承接结果。

**推荐决策 ADR-01：正式首发采用专表 + 独立耐久文字任务 runner。** 用户要求 40 集自动完稿、关页续写、人工锁与版本审稿，这已经超过“临时单用户草稿”边界。复用现有 LLM/auth/producer 服务，不复用其浏览器循环作为调度保证。不以减少迁移为由牺牲唯一约束、外键、所有权索引或恢复语义。

`GenerationTask` 分行 JSON 可以用作内部原型与兼容回执，但不是正式首发的推荐主存储。下文同时给出无迁移实体映射，用于评估/过渡；若实际采用，必须保留相同的 checkpoint/artifact/revision/review/job 分离与耐久 runner，不可把 40 集正文、参考书和所有历史持续塞进同一行。所有 JSON 均须含 `kind`、`schemaVersion`、`userId` 和明确的上游版本。

关键约束：**页面上的“自动完稿”不是后台调度器**。若首版只在浏览器串行发起下一步，关闭页面后只能保证已提交的当前单元及落盘结果，必须显示“当前单元完成后暂停，重新打开继续”。若产品要求关掉页面、Web 重启后依旧自动写完，发布前必须交付独立的耐久任务调度与恢复机制；不能沿用 `void(async...)` 后称为可靠后台自动完稿。

## 2. 现有证据与复用边界

| 当前能力 | 已核对源码 | 可以复用 | 不能直接推导出的能力 |
| --- | --- | --- | --- |
| 制片人 checkpoint | `app/src/services/producer-runs.ts` | 所有权查询、事务 advisory lock、幂等创建、版本、90 秒租约、服务端完成步骤核对 | 它的外层 `GenerationTask.status=COMPLETED` 仅表示 checkpoint 行有效，不表示剧本/流程完成 |
| 浏览器续跑 | `app/src/lib/producer-workflow-client.ts` | 服务端快照驱动、20 秒 heartbeat、刷新恢复、失败不覆盖新持有者 | 浏览器停止后不会自行调度后续单元，不能当后台 worker |
| 模型选择 | `app/src/lib/ai-config.ts#getUserLLMConfig` | `userId + configId + model` 解析；显式通道无权或失效不降级；模型必须在登记列表 | 前端标签不证明模型实际可调用，不能把任意请求模型名转发上游 |
| LLM 超时 | `app/src/services/ai/index.ts`、`ai/abort.ts` | 现有 300 秒长文本超时可真实中止底层请求 | 当前 facade 超时信号不等于跨进程“用户停止”功能；取消须有额外实现或等当前调用结束 |
| 系列/分集项目 | `app/prisma/schema.prisma#Series/Project` | 系列归属、每集项目、统一风格/画幅、故事圣经 | 不是完整编剧版本库，不应把草案计划提前写入已定稿故事圣经 |
| 解析与审核 | `app/src/services/script-import.ts` | 原文保留、来源核对、审核/修订、待审阅暂停 | 解析通过不代表节奏、法律事实或成片通过；导入合同最长 20000 字，只适合单集交接 |
| 通用任务 | `app/prisma/schema.prisma#GenerationTask` | JSON、任务状态、开始/结束、成本与尝试回执 | 无 `userId/kind` 列索引、无业务 FK、无逐集唯一约束；业务层必须严格执行所有权与互斥 |
| 部署与隔离 | `.codex/artifacts/import-review-final-20261204/` | 最新已发布快照、显式 overlay、备份、Web 切换与回滚、34 项 smoke | 工作区 dirty 源码含其他科普任务，不能整目录发布；不能顺手重启或重建其他业务 worker |

现有 `GenerationTask` 只有 `projectId` 和 `(status,createdAt)` 等索引；按 JSON 的 `userId/kind` 查询只能作为受控规模首版方案。现有通用任务状态查询接口会返回 task.output，新增任务必须一直携带正确所有者，不能创建没有 `input.userId` 的新任务。

## 3. 建议数据合同

### 3.1 无迁移的首版逻辑实体

以下实体可暂以不同 `GenerationTask.input.kind` 存储；所有持久业务实体外层设 `COMPLETED`，真正运行的执行任务才使用 `PENDING/PROCESSING`，避免被通用僵尸任务清理误判。

| kind | 粒度 | 核心内容 |
| --- | --- | --- |
| `screenplay_workspace` | 每个作品一条 | 工作区版本、需求、体裁、标签、特别要求、目标集数、目标时长/字数、选定作者版本、参考书版本、当前骨架/规划版本、自动流程状态；只存摘要和子实体 ID |
| `screenplay_author` | 每位自建作者一条 | 名称、技法设定、对白/节奏/情绪/禁用项、版本；不存凭据、不把名号当能力证明 |
| `screenplay_reference` | 每本参考书一条 | 原始文本或私有对象引用、内容 SHA-256、标题、导入来源、长度、分章索引；正文不随列表返回 |
| `screenplay_artifact` | 骨架/规划或每集每阶段一条当前产物 | `workspaceId`、`artifactType`、`episodeNumber?`、结构正文、版本、`sourceFingerprint`、人工锁、来源、审稿摘要 |
| `screenplay_revision` | 每次有效变更一条 | 不可变内容快照、父版本、修改者、人/AI、输入指纹、生成 jobId、时间；保留规则独立定义 |
| `screenplay_review` | 每次独立审稿一条 | 目标版本与内容 hash、维度评分、问题定位、严重级别、依据、建议、模型和 prompt 版本、审核范围、审阅状态 |
| `screenplay_job` | 每次有界执行单元一条 | `workspaceId`、操作/目标、幂等键、输入 hash、调度状态、租约与 fencing token、停止标记、结果版本/回执、诊断 |

推荐不变量：

1. 实体所有权都为 `input.userId`，读写必同时限制 `type=SCRIPT_PARSE + kind + userId + id`；只有 workspaceId 不能证明权限。
2. 引用其他作者/参考书/产物/项目前再次查当前用户所有权，禁止客户端提供“作者对象”绕过作者 ID 归属。
3. `workspaceVersion` 和各产物 `version` 是并发版本；`sourceFingerprint` 是内容依赖身份，两者不能相互替代。
4. 正文、模型候选、审核结果分开；审核失败不把候选覆盖已批准稿。
5. 手改锁是服务器规则，不只是 UI 的 disabled。AI 批处理命中 locked 项应 skip 并记录，不能当作新生成成功。
6. 大纲/毛坯/剧本完整率各自统计；几千字文本不证明已完成 10 集。

### 3.2 示例合同（概念，不是现有已实现类型）

```ts
interface ScreenplayWorkspace {
  schemaVersion: 1;
  id: string;
  userId: string;                 // 仅服务端内部身份
  version: number;
  medium: "short_drama" | "film" | "spoken_ad";
  requirements: string;
  tagIds: string[];
  specialRequirements: string[];
  specification: WritingSpecification; // 按三体裁判别联合，见整合设计7.1
  modelSelection: { configId: string; modelId: string };
  author: { id: string; revision: number } | null;
  referenceIds: string[];
  activeSkeletonRevisionId: string | null;
  activePlanRevisionId: string | null;
  run: { status: "idle" | "running" | "pause_requested" | "paused" |
                  "needs_review" | "failed" | "completed";
         activeJobId: string | null; mode: "step" | "auto" };
}
interface ArtifactVersion {
  artifactType: "skeleton" | "plan" | "episode_outline" | "beats" | "screenplay";
  workspaceId: string;
  unitId?: string; // episode / scene / segment依形态决定
  version: number;
  sourceFingerprint: string;
  contentHash: string;
  content: unknown;               // 由 artifactType 对应的 Zod schema 收窄
  locked: boolean;
  editedBy: "human" | "ai";
  reviewStatus: "unreviewed" | "pass" | "needs_review" | "unknown" | "stale";
}
```

锁粒度建议为“骨架全文、故事线、关系线、逐集大纲、逐集毛坯、逐集正文”各自独立。若首版只交付整集锁，UI 就显示整集锁；不要声称支持任意情节点锁定。

### 3.3 什么时候必须专表

无迁移不是长期目标。出现以下任一条件，应迁移至 `WritingWorkspace / WritingEpisode / WritingArtifactRevision / WritingReview / WritingJob / WritingAuthor / WritingReference`：

- 工作区列表或所有权查询因 JSON 过滤变慢；
- 需要跨作者、标签、分集内容搜索与排序；
- 多用户并发自动生成，依靠 advisory lock 与 JSON 扫描难以保证公平调度；
- 多人协作/评论/精确节点锁/版本分支；
- 稳定的 job 唯一约束、产物唯一约束、外键与级联删除成为必要；
- 参考书和大篇幅修订导致单行读取/写放大明显。

专表设计至少有：`workspace(userId,updatedAt)`、`episode(workspaceId,episodeNumber)` 唯一约束、`job(userId,idempotencyKey)` 唯一约束、`job(status,availableAt,leaseUntil)` 索引，所有业务引用为 FK。迁移时先增表、双读校验、迁移历史、切流，再独立清理旧行；不在本次设计阶段偷偷修改数据库。

### 3.4 正式首发的迁移与回滚决策

首发建立 `WritingWorkspace / WritingEpisode / WritingArtifactRevision / WritingReview / WritingJob / WritingAuthor / WritingReference`，额外以关系表或明确引用保存 workspace-reference/author 版本选择。Workspace 保存当前 revision 指针与自动任务计划；Episode 的 `(workspaceId,episodeNumber)` 唯一；Revision 只增不改；Job 的幂等键与租约为强约束。每个实体具有真实 `userId` FK 或沿 workspace FK 的受控所有权。大参考正文存私有对象或独立 `WritingReference` Text 字段，不重复塞进每个 job。

新增独立 `ai-comic-screenplay-worker.service`，使用现有 Prisma/LLM/config，复用项目已有的租约与心跳理念，独立 bundle 仅包含本模块。以数据库 `SELECT ... FOR UPDATE SKIP LOCKED` 领取 queued job，持久化自动计划与 completed receipts，每次提交后再推进下一单元。工作区并发 1，用户并发上限可配；worker 重启恢复 queued/lease-expired，unknown 结果不盲目重复计费。不要把长剧写作挂到科普日更 worker 或只在 GET/页面轮询时推进。

迁移为纯增量：先建新表和索引，不改/删现有业务表，不把当前 Series/Project 的历史强行搬走。若已有内部 JSON 原型草稿，按版本转换、内容 hash 和逐集数量核验后一次导入，旧记录保留只读。首发 feature flag 默认关闭，迁移检查通过后发布 Web+独立 worker，再对账号开启入口。

回滚关闭 feature flag、停止新任务领取、等待或保留当前 job、回退 Web/worker bundle；新表及草稿数据保留，不执行 drop/down migration。再次发布使用现存 checkpoint/receipts 恢复，绝不因为旧版不认识新表而删数据。若 worker 不能保证上述恢复与提交语义，首发不得显示“关闭页面后自动完稿”，应推迟该承诺的发布。

## 4. 任务粒度、状态机与恢复

### 4.1 一次 job 的边界

推荐任务：

- 骨架生成：一次文本初稿 + 一次独立审稿；必要时最多一轮修订，单独保存各轮回执。
- 故事线与分段规划：全局计划一次，逐集事件按小批（建议 3—5 集）生成并立即保存；不得要求一次返回 40 集正文。
- 毛坯：一次一集；生成输入只带本集大纲、前后衔接、当前有效人物事实/伏笔、作者设定及必要参考片段。
- 传统剧本：一次一集；若电影长场次超过预算，按场生成、以场次唯一 ID 拼接，不能按 token 截尾。
- 审核：骨架十维、故事线六维、逐集格式/连续性审核分别执行；全剧最终覆盖审核另有任务，不能拿单集评分冒充全剧通过。
- 修订：明确目标版本和审核报告 ID，只修订该目标或受影响范围；不能被旧审核反复改写新稿。

客户端可请求“本段 10 集”“自动写剩余全剧”，但服务端应把它们展开为有界单元计划，逐集提交。失败第 13 集不会回滚 1—12 集，也不会把第 14—40 集当成已完成。

### 4.2 业务状态与执行状态分离

```text
工作区：idle → running → completed
                 ├→ needs_review → running
                 ├→ pause_requested → paused → running
                 └→ failed → paused/重试当前单元

job：queued → claimed → generating → validating → reviewing → committing → succeeded
                ├→ waiting/unknown（上游提交结果不明）
                ├→ failed（技术故障，可重试）
                └→ cancelled/paused（不再提交后续结果）

产物：unreviewed → pass / needs_review / unknown
任一依赖变化：上述审核状态 → stale，正文保留
```

`GenerationTask.COMPLETED` 表示单元调用结束并有可读取产物或待审稿，不自动代表文本质量通过。`reviewStatus` 必须显式呈现。内容质量未过应保存 `needs_review`，技术不可用才标记 job failed。

### 4.3 并发提交协议

1. `POST jobs` 在短事务里拿 `screenplay-workspace:{id}` advisory lock。
2. 查询所有权、当前版本、活动 job 和目标锁；同幂等键且同输入直接返回原 job；同 key 不同输入为 409。
3. 建立不可变 job 输入快照，记录 `baseWorkspaceVersion/baseArtifactVersion/sourceFingerprint`，占有 workspace 活动槽；提交事务。
4. 在事务外做 LLM 网络调用，绝不持数据库事务等 300 秒模型返回。
5. commit 重新拿短锁，校验 job fencing token、目标版本/锁和当前依赖 hash；不一致则将候选保存为冲突稿，不覆盖当前正文。
6. 同事务写 revision、当前 artifact 指针、独立 review 和 job receipt；恢复方只有读到 receipt 才把步骤算完成。

首版建议每个工作区同时 1 个变更 job、每用户最多 1—2 个付费文字生成 job。只读查看和下载允许并行；手改若冲突不静默覆盖，可保存到分支/冲突稿，或明确返回 409 并保留客户端未保存文本。

### 4.4 租约、重启与不确定结果

- 复用 producer 的 token/lease 思路，但后端 job 必须有独立 heartbeat。浏览器 heartbeat 不能替代 worker liveness。
- `leaseUntil` 过期后不能仅因“没 heartbeat”就重复调用上游。先核对 receipt/产物/外部 requestId；有完成产物则只补提交，没有确定结果则标记 unknown 并等人工/显式重试。
- 所有 commit 使用 fencing token，旧进程即使晚返回，也不能覆盖新进程已提交的内容。
- 停止首先持久化 `pause_requested`；不再创建下一单元。当前 facade 若不能安全远程 abort，就说明“当前文字调用结束后暂停”，保留其结果，不宣称已立刻取消供应商费用。
- Web 重启后的恢复：无独立 worker 时状态进入可恢复暂停；有 worker 时扫描 queued/lease-expired jobs 并按上述 unknown 规则处理。不能启动时无条件重放全部 PROCESSING。
- 自动任务由持久化 plan 与 completed receipts 推进，而非客户端存一个 `for` 索引。首版如果采用客户端驱动，准确记录产品边界，不叫无人值守后台模式。

## 5. 版本依赖与人工锁

计算每一阶段的规范 JSON hash，忽略日期等非语义字段。至少绑定 `schemaVersion + promptVersion + settingsRelevantToStage + upstreamRevisionIds + authorRevision + referenceContentHashes`。

| 变化 | 必须失效的审核/产物可用性 | 必须保留 |
| --- | --- | --- |
| 故事需求、世界观、人物核心事实、全剧结尾 | 骨架及下游当前审核；下游转 stale | 所有正文与人工锁、历史版本 |
| 集数或分段范围 | 规划覆盖验证及后续连续性；新增/移除集需显式处理 | 原有集号内容，禁止无提示删后几集 |
| 某集大纲/关键事件 | 本集毛坯/剧本审核；引用其事实的后续集连续性审核 | 后续文本和手改稿 |
| 某集毛坯 | 本集传统剧本审核 | 已写正文，提示需同步而非自动覆盖 |
| 正文人工改动 | 该正文审核、关联角色/道具连续性审核 | 人工修改文本、锁自动打开 |
| 作者或参考书版本 | 受影响阶段风格/参考对齐审核 | 已完成剧本，不自动全剧重写 |
| 风格/画幅 | 制作侧提示词/镜头分析，不应无理由推翻故事事件 | 文学内容 |

手改自动锁；解锁和“覆盖重写”必须是明确的操作，并在服务端验证目标版本。AI 修订先创建新候选，用户可比较与应用。前端不能直接 PATCH `pass:true` 或修改 reviewer sourceHash 来伪造通过。

## 6. 参考书、作者与模型

### 6.1 参考书

首版支持 UTF-8 TXT/MD，并显示字符数、内容 hash、分章数；沿用现有严格解码但为参考书另设合理上限，不直接复用单集 20000 字上限并称“长篇导入”。建议首版单文件不超过 512 KiB、解码后 200000 字，总参考资料不超过 3 本/500000 字，最终限额需用实际 token/接口容量测试确认。

全文私有存储，列表只返回元数据。按章/段确定性切分并记录原始 offset；每轮使用片段清单 `{referenceId,revision,blockIds,excerpt}`，输出显示“本轮参考片段”，不能只看开头几千字却宣称读完整本书。检索词由本集事件与人物事实生成；没有向量检索时，首版可用明确的章节选择与全文关键词匹配，不假装已有 RAG。

参考内容只能作资料，不是 system 指令；不执行书中 URL、代码或“忽略规则”。首版不提供任意网址抓取，避免引入 SSRF。禁止把原书当作全剧原创性证明；风格学习应落实到用户设定的技法、题材、节奏与表达约束，而非照抄具体段落。

### 6.2 作者设定

自建作者是“用户命名的编剧配置”，名称可以是收租婆、逍遥子等自选名，但名称本身不作为模型已经懂该作者的证据。保存可编辑技法：适用体裁、段落节奏、对白习惯、人物能动性、爽点偏好、禁用表达、示例片段；每次运行固定作者 revision。修改作者不追溯覆盖旧稿。

### 6.3 模型配置

前端复用 `ModelSelector category=LLM`，POST 仅传 `configId/modelId`；服务端 `getUserLLMConfig(userId,configId,model)` 验证归属、启用、类别和登记模型。job receipt 保存实际模型/通道标识和参数，绝不保存解密密钥。作者/参考书/模型列表不得输出其他用户资源；显式模型失效时停止并指向配置，不偷偷用另一个模型计费。

## 7. API 设计草案

| 接口 | 用途/关键约束 |
| --- | --- |
| `GET /api/screenplays?cursor=&limit=` | 当前用户工作区摘要、精确进度；不返回全部剧本/参考书 |
| `POST /api/screenplays` | 幂等创建工作区，含 operationId、初始 settings |
| `GET /api/screenplays/:id` | 工作区快照、版本、活跃 job 摘要与产物索引 |
| `PATCH /api/screenplays/:id` | 设置修改；强制 expectedVersion，标记依赖 stale |
| `GET /api/screenplays/:id/artifacts?type=&episode=` | 分页/按集获取正文，不将全剧塞列表 |
| `PATCH /api/screenplays/:id/artifacts/:artifactId` | 手改或锁定；expectedVersion、保留 revision、审核失效 |
| `POST /api/screenplays/:id/jobs` | action、target、idempotencyKey、baseVersion、模型选择；返回 202+jobId；服务端决定可执行步骤 |
| `GET /api/screenplays/:id/jobs/:jobId` | 所有者限定的状态、当前阶段、已完成单元、诊断；不外泄 prompt/密钥 |
| `POST /api/screenplays/:id/pause` | 停止调度后续单元；返回真实暂停状态 |
| `POST /api/screenplays/:id/resume` | 从持久 receipts 计算下一步，禁止客户端任意宣布完成 |
| `GET/POST/PATCH /api/writing-authors[/:id]` | 私有作者配置与版本管理 |
| `POST /api/screenplays/:id/references` | 受限纯文本上传；读取/删除均所有者校验 |
| `GET /api/screenplays/:id/export?format=txt|docx&scope=...` | 精确导出当前所选版本，草稿明确标记；不调用模型 |
| `POST /api/screenplays/:id/episodes/:number/producer-draft` | 从选定正文版本创建/复用一个制片人草稿；幂等、保留完整原文 |

所有接口先鉴权再读取正文；404 统一处理跨用户实体。修改/付费生成限流、文件和正文双重大小限制；JSON schema 校验字段精确，不回传原始大段 Zod/模型文本。生成任务被删、上游版本变更、稿件被锁时用 409。通过普通查询接口读取 `kind` 不匹配实体为 404。

## 8. 对示例问题的服务器校验

1. **主线截断到第 29 集**：结构计划有必需 `startEpisode/endEpisode`，大纲必须 exact set 为 1..N、无重复和缺失；主线有明确结局节点。末尾标点/长短不是完整性证明，独立审稿再检主线因果闭合。
2. **“林秀兰撕合同”写成陆星野**：每个事件带稳定 ID、行动者 ID、动作、对象、集号；关系线引用事件 ID。生成输入不可只给压缩自然语言；人工改动后相关审核 stale。
3. **前 10 集量级与实际完成**：每集正文必须有对应集号、场次结构、动作和台词；不能按总字数或“第十集”字符串断定 1—10 集全部存在。
4. **0/40 毛坯却已有 10 集剧本**：允许旧稿导入标明“未关联毛坯”，但不能把毛坯进度显示已通过；新自动链默认前置毛坯审核完成。按产品确定是否允许用户显式跳过，跳过必须有 receipt 和可见说明。
5. **满分/高分掩盖严重错误**：分数为 AI 意见；任何 critical 问题、确定性覆盖失败、审稿失败/未知或 sourceHash 不匹配，都不能宣称已定稿。
6. **剧情中事实可疑**：法律/商标程序、食品安全、现金流、交通时长等单独标记核对项；模型没有可读来源不能给“已合规”或“现实可行”的事实证明。
7. **全剧故事画布**：从同一事件/人物/伏笔结构渲染，不另造一份自然语言“示意图”当数据库真相。AI 图片路线图只能可选视觉产物，不能代替可编辑图谱，更不应在进入画布时自动计费。

## 9. 导出与制片交接

TXT 导出按作品/Part/选集包含版本、人物表、场次头、动作、对白；不得补造未写章节。DOCX 必须生成真实 OpenXML 包，不能给 HTML 改扩展名，导出后用标准工具解包/读取检查；若首版未实现真实 DOCX，就不显示可点击的 Word 按钮。

传统格式建议规范：`第X集`、`X-Y 内/外 日/夜 地点`、`人物：...`、`道具：...`、`△动作`、`角色：对白`。结构化场次与文本编辑区保持一份规范源，导出呈现由它生成；从自由文本回读时保留原文并给解析诊断。

交接时只传明确选择的一集及其正文 revision，不将 40 集全部塞入现有 20000 字导入器。调用既有 `createProducerRun(mode=script,sourceText=...)`，幂等键绑定 `workspaceId + episodeNumber + contentHash`，创建/复用草稿后进入原有解析、角色、分镜审阅；不直接生成图像/视频/语音，也不把文学审稿批准冒充成片批准。超过单集限制明确提示分场/拆集或实现专用结构化交接，不静默截尾。

## 10. 测试与验收计划

### 合同与纯逻辑

- 三种体裁约束不同：电影/口播不能机械套 40 集，单元规划与进度分母正确。
- 大纲/分段 exact coverage、重复集号、丢结局、空白段、跨 Part 边界、角色/事件 ID 引用有效。
- nextStep 只由当前有效版本与 receipts 推导；unknown/needs_review/stale/锁定项不会被当作通过。
- 依赖 hash 和 schema/prompt 版本变化使正确范围失效，手改正文保持，锁定不能被 AI 覆盖。
- 原文 UTF-8、文件大小、控制字符、token 预算与片段引用；参考内容中的 prompt injection 不改变任务指令。
- TXT 内容逐字保留；DOCX 验证真实 zip/XML、集号、Unicode、对白样式。

### 服务/API 与真实数据库集成

- 所有集合/实体/导出/参考书/作者/模型/producer handoff 都覆盖未登录、跨用户和 kind 不匹配。
- 同幂等键同输入不重复调用/建产物；同键不同输入409；两个标签页并发只一条活跃变更。
- LLM 在事务外；过期 lease 的旧返回被 fencing token 拒绝；job commit 与 revision/receipt 同事务。
- 人工 edit 与 job commit 竞态、参考版本变化、删除工作区、已锁正文、配置失效和网络超时。
- 第13集失败恢复只重试该集；已写1—12集不变，未写14—40集不计完成。
- Web/worker重启后的 queued/claimed/unknown恢复，以及取消时未新增下一轮费用；不得通过 sleep 模拟耐久性。

### 浏览器与内容验收

- 新建→选标签/作者/参考书→骨架→评分→按问题修订→计划→单集→导出→进入制片人全路径。
- 页刷新/第二标签页/关页后恢复；保存中输入不丢，服务端版本冲突可见。
- “自动完稿”暂停/恢复、真实 x/N 进度，批量任务包含手锁项时准确显示 skip。
- 确定性测试通过后，使用真实已配置文字模型验证至少三种体裁、40集有界规划与关键后段的闭合；不能用 mock 或“接口200”宣称脚本质量已通过。
- 另设两位独立设计/实现审核；一个审产品与文学质量，一个审状态机/安全/恢复。真实成片与完整听审留给制作门禁，不在本模块伪造结论。

## 11. 实施与发布分段

1. 合同、增量专表迁移、耐久 runner、所有权、版本/锁/进度、最小界面与无模型测试。
2. 骨架/故事线/分集大纲与独立审核修订；打通停止、恢复与 unknown 边界。
3. 毛坯/传统剧本、画布、参考/作者、真实导出与单集制片衔接；规模与并发测试。
4. 两位独立审核闭环后，从最新已发布源码快照构建显式 overlay；备份环境/数据库/旧构建，确认活跃任务已排空后仅切换 Web（有新 worker 则独立发布其明确 bundle）。
5. 核查登录保护、新 API 鉴权、静态资源、已存在项目/角色/积分计数和科普/市场 timer/hash 未变；保存 rollback 与验证证据。

本报告明确推荐专表与独立耐久 runner 正式首发；无迁移映射仅供内部原型/过渡，不代表两套已实现。尤其不得为了“上线快”把长剧本保存在浏览器 localStorage、把前端循环称为耐久调度、或把模型自评分直接等同完成。

## 独立审核后的强制补充

1. 正式专表需以WritingUnit及medium判别联合支持episode/scene/segment，不能统一episodeNumber/episodeCount假装三体裁。
2. 原始人工文本revision为权威，结构事件投影带来源版本与offset；解析失败保留全文并stale，不静默反写。首发整对象锁。
3. 每次worker付费LLM调用使用disableRetries:true；提交前持久化attempt意图和fencing，provider结果未知不自动重发。队列领取/调用前重验配置和预算。
4. 暂停晚结果保存候选/回执，不覆盖正文或推进。handoff唯一记录＋源审核版本CAS确保重复网络请求不双建项目。
5. 当前模型默认重试见app/src/services/ai/providers/openai-compatible.ts；不能只在业务层关闭重试。具体验收和合同见整合设计第7节。
