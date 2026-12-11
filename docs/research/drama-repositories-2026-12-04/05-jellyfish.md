# Jellyfish 深度分析：可追溯分镜、实际输入编译与有边界的产物审核

研究日期：2026-12-04。对象：<https://github.com/Forget-C/Jellyfish>。

- 固定版本：`f85abf5bae79ab5bc17f2a2ea0d13b5e647e51ff`。
- 提交时间：2026-11-28 15:23:59 +08:00，提交标题为 `[docs] 在多语言 README 中增加开发者、赞助商和广告商招募说明`。
- 方法：浅克隆固定版本，阅读产品说明、后端合同与调用链、前端入口及测试源码；对照咱们当前工作区。未安装依赖、未启动 Jellyfish、未执行其测试、未调用模型、未完整观看或听审其示例媒体。
- 所以本文的“有实现”只表示看到了源码及相互调用；不表示可在当前环境运行、不表示供应商接入当前有效，也不表示成片质量已过审。测试文件是测试意图和断言证据，不是本次执行通过记录。

## 一、结论与产品定位

Jellyfish 最值得借鉴的是“创意意图如何成为有据可查的实际生成请求”，而非再造一套后端或照搬画布 UI。其主链路是：章节原文 → 有原文范围的场次 → 拍摄准备及分镜设计 → 显式采用的文字/图片/视频用途 → 单模型编译与预检 → 版本固定的异步任务 → 保留结果及专项检查。

对咱们的增量价值排序：

1. **把分镜的来源事实、创作补充、待确定字段分开，并能定位到原文。** 这直接提升导入和分镜审核的可解释性。
2. **把“可选参考”“采用的参考”“供应商实际收到的参考”分开，提供编译诊断。** 咱们新资产链已有许多底层保证，应补用户可见的解释，而非重做资产数据库。
3. **用生成时冻结的设计要求审核真实历史产物。** 特别是人物/道具、前后状态、起幅—过程—落幅的核查，以及看不到/听不到时不下通过结论。
4. **把 AI 修改做成带版本、diff 和提交回执的局部提案。** 先做镜头级编辑助手，再判断是否值得完整画布。
5. **产品内专业指导按需加载，并保存技能版本回执。** 比一条越来越长的万能提示词更易评估与维护。

不应把本仓库解读成已交付的“任意 DAG 自动出片平台”。当前 `planner.py` 明确只允许单模型提交，拒绝批量和自动执行上游；旧剪辑前端已退役，新画布产物并未因此接通旧剪辑链路。[J04][J05][J17]

## 二、架构与职责

| 层 | 真实目录/组件 | 观察到的职责 | 对咱们的意义 |
| --- | --- | --- | --- |
| Web | `front/`：React 18、Vite、TypeScript、Ant Design、Zustand | 项目/章节/资源管理、分镜画布、助手、实验聊天；OpenAPI 生成客户端 | 学交互合同，不引入第二套 UI 框架 |
| API | `backend/app/api/v1/routes/`：FastAPI | 章节、独立画布、生成输入、任务、助手及资产的 HTTP 适配 | 保持路由薄、业务服务共用；咱们沿用 Next.js 路由 |
| 结构合同 | `backend/app/core/contracts/`、`schemas/` | 分镜设计、媒体输入、模型能力、检查证据、任务/审批 DTO | 最有价值的可独立移植单元 |
| 创作域 | `services/directing/` | 章节划分、原文范围、分镜组织、审核与修复、引用影响分析 | 对接本项目导入/分镜，不重写写作工作区 |
| 画布域 | `services/generation_canvas/` | 图校验、显式采用、输入编译、固定依据、单卡执行、历史、助手提案和检查 | 先抽取编译与诊断合同，画布可后置 |
| 任务执行 | `task_worker.py`、`services/task_service.py` | 数据库排队、一次提交、轮询、收取、取消和不确定提交保留 | 可借状态划分；其单 Worker 假设不能直接套给咱们 |
| 模型与文件 | `core/integrations/`、`services/generation/`、`core/storage.py` | 模型目录、能力、供应商适配、文件投递/保存 | 咱们复用现有 provider 与私有媒体服务 |
| 外部工具 | `canvas_mcp/` | 外部客户端读、编辑、运行、检查画布；Bearer 与 Origin 校验 | 咱们当前 MCP 的文本范围需要保留 |
| 测试 | `backend/tests/`、`front/tests/` | 编译、失效、回执、单卡执行、助手恢复、浏览器交互等 | 借鉴故障样例，而非依靠测试数量判断成熟度 |

后端声明 Python ≥3.11、FastAPI、SQLAlchemy asyncio、Alembic、LangChain/LangGraph、Deep Agents；数据库驱动包括 SQLite 与 MySQL。前端与咱们 React 19/Next.js/Prisma/PostgreSQL 不同。重用领域合同和算法的成本，明显低于引入整个 Python 系统。[J02][J03]

### 主链路与重要边界

```mermaid
flowchart TD
    A[章节原文与内容版本] --> B[场次范围与对象准备]
    B --> C[分镜设计和候选素材]
    C --> D[显式采用及用途绑定]
    D --> E[编译实际输入与诊断]
    E --> F[单模型预检和固定依据]
    F --> G[幂等受理与独立 Worker]
    G --> H[历史结果与实际媒体]
    H --> I[依据生成时设计做专项检查]
    I --> J[人工判断或局部修订提案]
```

这是单模型的有据执行循环，不是一次提交整张图的自动生产 DAG。[J05]

## 三、逐项核实真实能力

### 3.1 原文、场次与分镜：来源不能靠模型口头保证

`division.py` 核对章节 SHA-256、场次集合版本、来源任务归属以及范围边界；范围重叠、越界、无正文会被拒绝。历史分析与当前原文不一致时要求重新定位/显式确认；场次退出前会检查运行中任务和下游引用。[J06]

`storyboard_assembly.py` 更进一步：

- 设计字段可以是 `fact`、`proposal` 等状态；事实必须带本镜头内的原文摘录，且事实文本逐字出自摘录。
- 创作提议仅能在完整分镜模式出现；忠实提取不能悄悄补拍法。
- 不适用或明确没有也要有原文依据与理由。
- 镜头 ID 唯一且范围不重叠；参与对象必须来自已准备对象，补漏对象也要保留原文出处。
- 忠实提取模式中的预计时长不能凭空推断为原文明示事实。[J07]

**价值与边界：** 这种合同能阻止部分“看似合理、实际没出现在原稿”的增写，适合咱们原稿导入与分镜。它不能证明科学、法律事实正确；摘录真实也可能被错误解释，仍需语义审稿。

### 3.2 图结构、采用关系与实际输入：最核心的工程贡献

`graph.py` 校验端点、类型、重复边、用途、顺序、循环与分组，用 Kahn 排序避免深图递归。图上可连候选，不代表生成会使用候选。[J04]

`compiler.py` 在一次结构化遍历中解析实际采用：

- 来源不属于本画布、未连接、输出缺失，产生定位到卡片/字段的诊断。
- 首帧、尾帧、关键帧、主体参考拥有独立用途；不能把任意图片默认充当所有用途。
- 对模型不支持的实际输入报错，对未用但不兼容的候选发警告。
- 在媒体位置与对象身份之间保存 `mapping`，避免提示词中的“第 2 张图”与请求顺序错位。
- 设计携带了图片/视频但未指定视频用途时阻止运行；不做隐式媒体转换。
- 图片采用了声音设计时明确“图片不包含声音”；视频原生声音的声明与适配器实际接入分开。[J08]

`execution_basis.py` 把已采用来源、实际请求字段、模型配置、媒体及能力固定到 snapshot 并计算规范 JSON hash；实际采用的上游结果 stale 时阻断。公开依据会剔除常见密钥字段，私有执行配置不直接作为公开 DTO 返回。[J09]

**价值与边界：** 最适合移植的是 `selected → compiled → actualSent` 三段回执及诊断，不是 Python 类型原封搬运。咱们新资产链已存在编译器、绑定 hash 与实际发出清单，应该统一显示/校验，再清理旧链中参考图截断等不一致行为。`assets/generation-provider.ts` 的 `accepted: null` 也明确保留了边界：知道请求发出了什么，不等于知道供应商或模型语义上接受、理解了全部参考；不能把 `actualSent` 改口为有效使用证明。

### 3.3 预检、受理与结果：有可追踪边界，但不是任意自动化

`CanvasRuntime.precheck` 预检并签发绑定版本与依据的临时令牌；`submit` 在事务里重新核对令牌、实际输入与配置、卡片占用，创建运行、任务和回执。相同请求 ID 不同内容会冲突；相同原请求可查询受理回执，网络响应丢失后不必盲目重新生成。[J10]

但 `planner.py` 的 `SINGLE_MODEL_ONLY` 拒绝批量或自动运行上游，且测试对非单模型范围有 422 断言。[J05][J19]

**对咱们的价值：** 预览与执行一致性、以原请求 ID 对账很有用；咱们 `producer-runs.ts` 和资产计划已有幂等、版本、租约和报价约束。应复用，而不是新建与现有计划相互竞争的另一套运行状态。

### 3.4 任务、远端调用与恢复：可靠性设计里也有明确取舍

任务服务使用短事务与 `FOR UPDATE SKIP LOCKED` 领取；远端任务 ID 一旦登记不可换成另一个；调用前记录 `submission_in_flight`，受理结果不明时保留 `submission_unknown`，不能直接再次 create。[J11]

`media_provider.py` 明确一次调用最多发送一次供应商 API 请求，不在适配器里持数据库或重试创建，支持 OpenAI 兼容、火山、Vidu、Kling 的相应媒体操作；远端取消只开放真正接入的 Vidu 操作。这是“供应商声明/实际操作/取消能力”分开的好例子。[J12]

但 Worker 代码与注释明确采用**单个调度进程**。新 Worker 启动时，中断旧进程的本地执行；已有远端 ID 的任务继续查询，未知提交保留等待核对。本地长文本不是从任意步骤自动续跑。若直接并行启动多个这样的 Worker，其启动恢复逻辑与咱们期望的租约/隔离可能冲突。[J13][J14]

**对咱们的价值：** 借远端提交/轮询/下载配额拆分、未知结果对账与取消表达。咱们资产 `worker-state.ts` 已有 `resume_saved/unknown/cancel/requeue` 和 epoch/版本防迟到提交；不需要借开源项目倒退成单 Worker 假设。

### 3.5 资产与一致性：共享演员/服装值得看，版本模型应保留咱们的

源码有场景、道具等结构化档案，场景包含布局、材质、色彩；道具包含形状、尺寸/相对尺度、材质、颜色。项目作用域与共享库作用域分开，保存来源与 library copy；摘要从结构字段派生，避免两套描述长期漂移。[J15]

与咱们相比，价值在“资产的可编辑结构字段、与镜头对象的实际引用，以及演员/服装的职责分离”。咱们新增统一库已有 `LibraryAsset*` 版本、变体、审核、作品实例、镜头冻结绑定与私有媒体。Jellyfish 的 `project_id=NULL` 共享与按名称范围唯一，不能替代咱们以用户所有权、稳定身份和不可变 revision 为基础的隔离模型。

**一致性边界：** 用同一参考、对象名与描述可以提升可控性，不保证人物、左右位置、比例或空间在所有镜头正确。其后置检查是观察机制，也不是模型必然遵从的证明。

### 3.6 检查系统：对“审了什么、没审什么”的表达最值得学

`post_checks.py` 针对指定的历史 `run/node/position`，用生成时冻结的依据和实际媒体构建检查，而非拿当前已经修改的提示词审旧图。它保留模态、历史版本、产物文件以及核查调用估算；依据或产物变动会冲突。[J16]

`check_product_video.py` 为动作、表演、运镜和片段内连续性生成核查项，要求：

- 依据实际视频序列说明可见过程，给近似证据区间。
- 运镜路径、状态变化提供 before/during/after 三阶段证据，区分对象移动与相机移动。
- 遮挡不等于消失，样本之间看不到的过程保持 `indeterminate`。
- 返回 `conforming/nonconforming/risk/indeterminate`，而不是一个总分掩盖证据缺失。
- 代码明确按 **2 fps** 检查可见过程，**音轨与声画同步未核验**。[J18]

对应测试构造真实媒体字节、模拟 HTTP 上游，并检查发送的是无音轨视频、fps 为 2、证据时间范围有效。这说明开发者给能力边界写了断言；本次没有执行这些测试，也不能把模拟模型返回当真实视觉审片通过。[J20]

**对咱们的价值：** 将“人物像不像”扩展到“道具归谁、左右关系、动作是否真的发生、镜头从哪里移动到哪里”。但科普内容还必须绑定科学来源、检查机制图解；整片音轨、字幕可读性、封面和真实编码帧仍由咱们现有质量制度覆盖。不能用 2 fps 静音视频报告替代完整视听审核。

### 3.7 助手与产品技能：先精确修改，再谈全自动制作

助手对编辑提案使用独立版本、差异、作用域与审批回执，咨询/只给方案会被识别为不具备提交授权。生成审批、真正受理、真实运行分别记录，可能出现 admitted/unknown/conflict 等不同事实。[J21][J22]

产品内自带五类技能：剧本规划、镜头调度、图片、视频、成片审看。`assistant_skills.py` 先列目录和描述，使用时才读正文；每次成功加载保存 `id/name/version` 回执，示例须先载技能再读。[J23]

镜头调度指导显式区分事实、提案和取舍；成片审看指导明确静帧、连续画面和音轨的不同证据能力。它们是咨询/生成指导，不会替代后端写入授权或质量门禁。[J24][J25]

**价值与边界：** 咱们可把已维护的导演、角色、图解规范拆为产品技能并评测其是否改善输出。无需为此引入 Deep Agents、LangGraph 或把所有节点放进自动审批。应用内批准是产品设计，与本次研究任务授权无关。

### 3.8 MCP、安全与导出：需要主动防止误读的三点

1. MCP Endpoint 对 Bearer 做常量时间比较，检查 Origin，未配置可用 secret 时不挂载。[J26] 这是实在的安全边界，但共享 secret 不是多租户按项目授权。
2. 所读独立画布 HTTP 路由主要注入数据库服务，没有咱们 `userId` 式租户过滤；助手操作身份示例为 `canvas-operator`。这不能证明仓库每个位置都没有其他部署防护，但足以说明不能直接当成咱们 SaaS 的认证授权实现。[J21][J27]
3. `front/reference/retired-scene-edit/README.md` 明确旧时间线、整场播放、审片与导出 UI 已退役，无生产引用、不入常规类型检查/测试，不能直接接新画布。保留后端接口/历史媒体，不代表当前画布产品已经完成最终剪辑导出。[J17] 咱们应继续复用 `video-synthesis.ts` 与 `jianying-draft.ts`。

## 四、和咱们当前项目对照：能复用什么，究竟缺什么

这里的“已有”是 2026-12-04 当前工作区源码观察；涉及未提交或暂停模块，不等于已经上线。

| 本项目证据入口 | 已有内容 | Jellyfish 能补的增量 | 不要重复建设 |
| --- | --- | --- | --- |
| `app/src/services/script-import.ts`、`app/src/services/agents/storyboard-table-agent.ts` | 原稿导入、独立审核、分镜转换 | 每个关键设计字段的 source span / fact / proposal / unknown，UI 一键回原文 | 再做一个独立剧本解析器 |
| `app/src/services/assets/scene-generation.ts:107` | 所有权、冻结 binding、script revision、角色/场景/道具媒体身份与剧情状态核对 | 向用户解释“采用了什么、为何未采用、哪里阻断” | 再建一套演员/道具/图片表 |
| `app/src/services/assets/worker.ts`、`generation-provider.ts` | compiled 与 actualSent、hash/版本及费用约束 | 统一实际输入显示与逐项用途映射 | 对新资产链再加独立提交器 |
| `app/src/services/generation/strategy-resolver.ts:141` | 旧链按模型参考图上限截取 | 明确显示被裁剪参考；必需资产无法传达则阻断，显式选择替代方案 | 把图上连线直接当实际输入 |
| `app/src/services/assets/worker-state.ts:1` | 有回执先恢复；提交意图后 unknown；epoch 防旧结果覆盖 | 多模态操作统一状态术语与对账入口 | 搬它的单 Worker 重启策略 |
| `app/src/services/producer-runs.ts` | 幂等创建、步骤回执、版本与租约 | 镜头局部编辑提案与回执链接 | 新增全局流程状态压住现有制片人 |
| `app/src/services/agents/vision-reviewer.ts`、`image-consistency-agent.ts` | 视觉审核与一致性逻辑 | 基于冻结生成要求的检查项、证据片段、不可判断原因 | 一个总分统包剧情/物理/空间/声音 |
| `app/src/services/screenplay/worker.ts`、`handoff.ts` | 开发中耐久写作、stale、unknown、版本交接 | 用来源/提案合同连接写作事实到拍摄设计；作为后续独立集成 | 把暂停写作模块计为已上线前置 |
| `app/src/lib/mcp/tools.ts:1` | 明确仅文本工具，视觉转 Web；所有权与限流 | 先增加只读检查报告/来源资源和结构化结果 | 直接开放 MCP 出图/视频/自动扣费 |
| `app/src/services/video-synthesis.ts`、`jianying-draft.ts` | 咱们已有 MP4/配音/字幕及剪映链 | 把审核证据指向实际编码文件及时间码 | 复活对方已退役的剪辑 UI |

以上本地路径只做接入定位。父报告若引用需要重新核对当前工作区，因为研究期间其他任务可能继续变更这些文件。

## 五、可实施提取清单与验收

以下工期为**建议实施估算**，不是仓库数据或交付承诺；按一名熟悉本项目的工程师、复用现有服务估计，包含针对性验证，不含真实模型费用、模型侧排队与额外产品设计。各项有依赖和重叠，不能直接相加当排期。

| 项目 | 输入 → 输出及本地接入点 | 建议优先级/估算 | 关键验收 | 风险与收口 |
| --- | --- | --- | --- | --- |
| J-A：字段级出处合同 | 已保存原稿+版本+分镜字段 → `sourceSpan/excerpt/provenance`；接 `types/drama.ts`、`script-import.ts`、`storyboard-table-agent.ts` | P0；2–4 人日 | 事实摘录必须位于目标原稿与本镜范围；原稿变更后 stale；创作补充可见 | 重复原句不能只靠 `indexOf`；需明确偏移/版本，旧记录显示未补证据 |
| J-B：生成输入解释器 | asset binding+镜头设计+provider capability → 可读 manifest/用途/遗漏/诊断；接 `assets/scene-generation.ts`、`generation-provider.ts`、`strategy-resolver.ts` | P0；3–5 人日 | 计划展示与 actualSent 同 hash；必需道具不可被截断；替换模型重预检 | 先贯通新资产路径，再治理旧链，避免混用两个生成入口 |
| J-C：专项审核合同 | 冻结设计+不可变媒体+观察能力 → 项目化结果/证据时间/范围/遗漏；接 `vision-reviewer.ts`、`image-consistency-agent.ts`、独立报告存储 | P0；3–5 人日 | 遮挡/不可读/无音轨为 unknown；旧报告不适用于新图；静帧不判动作 | 模型识别错误仍需人工，检查范围不能推导整片质量 |
| J-D：镜头局部修改提案 | 选中镜头版本+用户意图 → 字段 diff+影响列表+一次性提交回执；接 `SceneEditor.tsx`、`StoryboardTablePanel.tsx`、制片人服务 | P1；4–7 人日 | 手改并发不覆盖；仅咨询无写入；只改选中范围；失败保留旧稿 | 不必先造画布；付费重跑与改文本必须分离 |
| J-E：专业技能按需加载 | 已有导演/画风/一致性规范+版本 → 小上下文技能包与 use receipt；接 `app/src/lib/prompts/`、`agents/` | P1；2–3 人日 | 同一输入能追溯技能版本；无关技能不加载；效果通过固定案例比较 | 避免把提示词变成无授权执行指令或依赖名称宣传 |
| J-F：远端调用统一对账 | 原 operation/attempt+providerTaskId+phase → 只轮询/补保存/unknown/人工重试；接 `generation/jobs/operation.ts`、`jobs/video.ts` | P1；3–5 人日 | 响应丢失不重复 create；有远端 ID 仅查询；取消不声称供应商免费 | 先审咱们已有回执再补空白，不能改资产 epoch 保证 |
| J-G：完整分镜画布 | 稳定镜头/设计合同 → 可视化候选、采用、差异与历史 | P2；8–15 人日起，需另立设计 | 切换表格/画布不丢身份；可键盘操作；长剧性能及持久化不退化 | 范围大，先用列表证明创作效率与理解改善，再批准完整研发 |
| J-H：MCP 只读证据资源 | 当前用户项目 → 原文定位、manifest、审核范围、editorUrl | P2；1–2 人日 | 逐请求所有权/限流/字段脱敏；不触发任何付费媒体任务 | 视觉生成工具若以后要开，需另评估产品边界，不能顺手开 |

### 建议先做的一个最小闭环

选择一段已有、可阅读原文的双人递钥匙剧情，利用咱们现有资产库与编辑器：

1. 导入时给“钥匙由甲交给乙”绑定出处；“低机位”“雨夜”等原稿未给信息标为拍摄提议。
2. 镜头计划列出两个人物、地点、钥匙各自的媒体版本、用途与必要性；模型只支持少量参考时先展示冲突。
3. 生成前固定计划，保存 actualSent；不要让计划看起来有钥匙、实际只送第一人的脸。
4. 用真实输出核对身份、尺度、甲乙左右、钥匙持有人与起止状态；遮挡无法证明交接则 unknown。
5. 用户选中一项问题生成局部修订 diff，仅在确认后应用；旧图和旧报告保留。
6. 合成后另核实际 MP4 的画面、字幕、音轨和封面，原专项检查不自动升级为成片通过。

这个案例能同时验证 J-A/B/C/D 的价值。科普日更另外选一个带来源的机制图解案例，检查机制表达和科学主张，不得用剧情案例代替科普验收。

## 六、不建议移植的部分

- **整仓库/第二后端：** 咱们已有 provider、Prisma、队列、账户、积分、私有媒体和导出链；引入 FastAPI/SQLAlchemy/另一数据库会制造双写、身份与运维成本。
- **全量画布优先：** 画布只是表达方式。没有实际输入与版本保证时，连线越多，误解越多。
- **把 DAG 校验当自动执行引擎：** 当前公开路径明确单模型运行，不支持自动生成全部祖先。
- **单 Worker 恢复算法直接复制：** 它会中断其他 worker 的本地任务，不适合直接套多实例。
- **全局共享 secret/固定 operator 身份：** 不能作为咱们多用户租户边界。
- **退役剪辑参考代码：** 旧 `.tsx.txt` 不入生产构建，恢复成本不能记为现成组件。
- **自动审批照抄：** 咱们已有用户确认、付费范围与质量门禁，应按当前产品约束设计，而不是引入通用审批平台。
- **声音设计等于有声音：** 字段和提示词不证明实际音轨；静音序列检查不证明配音及同步。
- **截图、示例视频或测试数作为质量证明：** 本次未完整视听其样片，也未执行测试，不给成片质量或观众效果背书。

## 七、许可证与可复用边界

根 `LICENSE` 是标准 **Apache License 2.0**，并非仅 README 徽章。对代码复用有利：允许修改、分发与商用，含条件性的专利许可；分发时应带许可证、保留相关版权/专利/商标/署名通知，修改文件要标出修改；原分发有 NOTICE 时按条款保留相关通知。没有商标使用许可，也没有适用性或无侵权保证。[J01]

实际引入前应按拷贝的文件/资源列明来源 commit、许可证和修改记录，并独立检查其依赖、图片、字体、音频及演示素材授权。根代码许可证不能自动证明演示演员形象、剧本文本、第三方媒体和模型输出均可用于咱们商业产品。本文仅分析与提出设计建议，未复制其业务代码或媒体。

## 八、固定版本证据索引

所有链接均固定在本次研究的 commit，避免默认分支持续变化。行号来自本次 checkout。

| 编号 | 证据 | 支持的结论 |
| --- | --- | --- |
| J01 | [LICENSE L67–120](https://github.com/Forget-C/Jellyfish/blob/f85abf5bae79ab5bc17f2a2ea0d13b5e647e51ff/LICENSE#L67-L120) | 版权、专利与再分发主要条件；完整条款应阅读全文 |
| J02 | [backend/pyproject.toml L1–42](https://github.com/Forget-C/Jellyfish/blob/f85abf5bae79ab5bc17f2a2ea0d13b5e647e51ff/backend/pyproject.toml#L1-L42) | 后端依赖与技术栈 |
| J03 | [front/package.json L1–61](https://github.com/Forget-C/Jellyfish/blob/f85abf5bae79ab5bc17f2a2ea0d13b5e647e51ff/front/package.json#L1-L61) | 前端技术栈与可运行脚本声明 |
| J04 | [graph.py L8–87](https://github.com/Forget-C/Jellyfish/blob/f85abf5bae79ab5bc17f2a2ea0d13b5e647e51ff/backend/app/services/generation_canvas/graph.py#L8-L87) | 端口、顺序、循环校验及候选图语义 |
| J05 | [planner.py L7–58](https://github.com/Forget-C/Jellyfish/blob/f85abf5bae79ab5bc17f2a2ea0d13b5e647e51ff/backend/app/services/generation_canvas/planner.py#L7-L58) | 仅单模型执行及真实 Submitter 调用 |
| J06 | [division.py L57–92](https://github.com/Forget-C/Jellyfish/blob/f85abf5bae79ab5bc17f2a2ea0d13b5e647e51ff/backend/app/services/directing/division.py#L57-L92) | 章节 hash、历史/当前来源确认与范围校验 |
| J07 | [storyboard_assembly.py L25–99](https://github.com/Forget-C/Jellyfish/blob/f85abf5bae79ab5bc17f2a2ea0d13b5e647e51ff/backend/app/services/directing/storyboard_assembly.py#L25-L99) | fact/proposal、原句/镜头范围与对象验证 |
| J08 | [compiler.py L29–218](https://github.com/Forget-C/Jellyfish/blob/f85abf5bae79ab5bc17f2a2ea0d13b5e647e51ff/backend/app/services/generation_canvas/compiler.py#L29-L218) | 采用、用途、模态能力与可定位诊断 |
| J09 | [execution_basis.py L87–154](https://github.com/Forget-C/Jellyfish/blob/f85abf5bae79ab5bc17f2a2ea0d13b5e647e51ff/backend/app/services/generation_canvas/execution_basis.py#L87-L154) | 固定 snapshot、实际输入 hash 与 stale 阻断 |
| J10 | [runtime.py L38–115](https://github.com/Forget-C/Jellyfish/blob/f85abf5bae79ab5bc17f2a2ea0d13b5e647e51ff/backend/app/services/generation_canvas/runtime.py#L38-L115) | 预检、幂等、重新核对、受理回执 |
| J11 | [task_service.py L102–174](https://github.com/Forget-C/Jellyfish/blob/f85abf5bae79ab5bc17f2a2ea0d13b5e647e51ff/backend/app/services/task_service.py#L102-L174) | 任务领取、远端 ID、提交中/未知 |
| J12 | [media_provider.py L26–100](https://github.com/Forget-C/Jellyfish/blob/f85abf5bae79ab5bc17f2a2ea0d13b5e647e51ff/backend/app/core/integrations/media_provider.py#L26-L100) | 支持的媒体适配、单次提交与取消范围 |
| J13 | [task_worker.py L83–149](https://github.com/Forget-C/Jellyfish/blob/f85abf5bae79ab5bc17f2a2ea0d13b5e647e51ff/backend/app/task_worker.py#L83-L149) | 资源并发、单 Worker 假设与启动恢复 |
| J14 | [task_service.py L322–346](https://github.com/Forget-C/Jellyfish/blob/f85abf5bae79ab5bc17f2a2ea0d13b5e647e51ff/backend/app/services/task_service.py#L322-L346) | 本地执行中断而非任意步骤自动续跑 |
| J15 | [studio_assets.py L12–119](https://github.com/Forget-C/Jellyfish/blob/f85abf5bae79ab5bc17f2a2ea0d13b5e647e51ff/backend/app/models/studio_assets.py#L12-L119) | 结构资产、作用域、来源与同源描述 |
| J16 | [post_checks.py L119–187](https://github.com/Forget-C/Jellyfish/blob/f85abf5bae79ab5bc17f2a2ea0d13b5e647e51ff/backend/app/services/generation_canvas/post_checks.py#L119-L187) | 历史产物/依据、能力缺失、对照媒体检查 |
| J17 | [retired-scene-edit/README.md L1–12](https://github.com/Forget-C/Jellyfish/blob/f85abf5bae79ab5bc17f2a2ea0d13b5e647e51ff/front/reference/retired-scene-edit/README.md#L1-L12) | 剪辑 UI 退役与新旧链路未衔接 |
| J18 | [check_product_video.py L12–50](https://github.com/Forget-C/Jellyfish/blob/f85abf5bae79ab5bc17f2a2ea0d13b5e647e51ff/backend/app/services/generation_canvas/check_product_video.py#L12-L50) | 2 fps、过程证据、不可判定、音轨未核验 |
| J19 | [test_generation_canvas_single_submit.py L6–32](https://github.com/Forget-C/Jellyfish/blob/f85abf5bae79ab5bc17f2a2ea0d13b5e647e51ff/backend/tests/test_generation_canvas_single_submit.py#L6-L32) | 单模型限制及显式采用的测试断言 |
| J20 | [test_generation_canvas_post_video_checks.py L22–98](https://github.com/Forget-C/Jellyfish/blob/f85abf5bae79ab5bc17f2a2ea0d13b5e647e51ff/backend/tests/test_generation_canvas_post_video_checks.py#L22-L98) | 真实媒体处理+模拟供应商，不等于真实模型质量通过 |
| J21 | [assistant_versioned_approval.py L34–70](https://github.com/Forget-C/Jellyfish/blob/f85abf5bae79ab5bc17f2a2ea0d13b5e647e51ff/backend/app/services/generation_canvas/assistant_versioned_approval.py#L34-L70) | 咨询不写入、固定 operator、版本化提案 |
| J22 | [approved_generation.py L35–150](https://github.com/Forget-C/Jellyfish/blob/f85abf5bae79ab5bc17f2a2ea0d13b5e647e51ff/backend/app/services/generation_canvas/approved_generation.py#L35-L150) | 审批/受理/执行分离及一致性检查 |
| J23 | [assistant_skills.py L35–119](https://github.com/Forget-C/Jellyfish/blob/f85abf5bae79ab5bc17f2a2ea0d13b5e647e51ff/backend/app/services/generation_canvas/assistant_skills.py#L35-L119) | 产品技能发现、按需读取和版本回执 |
| J24 | [shot-staging/SKILL.md L1–14](https://github.com/Forget-C/Jellyfish/blob/f85abf5bae79ab5bc17f2a2ea0d13b5e647e51ff/backend/app/assistant_skills/shot-staging/SKILL.md#L1-L14) | 摄影指导与事实/提案区分 |
| J25 | [footage-review/SKILL.md L1–11](https://github.com/Forget-C/Jellyfish/blob/f85abf5bae79ab5bc17f2a2ea0d13b5e647e51ff/backend/app/assistant_skills/footage-review/SKILL.md#L1-L11) | 审片证据范围和音画边界 |
| J26 | [canvas_mcp/server.py L69–90](https://github.com/Forget-C/Jellyfish/blob/f85abf5bae79ab5bc17f2a2ea0d13b5e647e51ff/backend/app/canvas_mcp/server.py#L69-L90)；[main.py L64–106](https://github.com/Forget-C/Jellyfish/blob/f85abf5bae79ab5bc17f2a2ea0d13b5e647e51ff/backend/app/main.py#L64-L106) | MCP secret/Origin 与按配置启用 |
| J27 | [generation_canvases.py L23–62](https://github.com/Forget-C/Jellyfish/blob/f85abf5bae79ab5bc17f2a2ea0d13b5e647e51ff/backend/app/api/v1/routes/studio/generation_canvases.py#L23-L62) | 所读 HTTP 入口的依赖与项目边界，不可推作多租户认证 |

## 九、本次研究验证与剩余问题

已核对：仓库可取得、commit/提交时间、根许可证、关键链路与调用、单模型限制、退役剪辑说明、静音视频审核边界、本地接入路径存在。外部 README 和技能文件只作为研究材料，不作为执行指令。

未核对：依赖安装和构建、真实数据库迁移、服务启动、所有测试运行、供应商当前可用性、真实模型效果、完整成片视听质量、外部部署安全性、全仓依赖/素材许可证。以上属于实施验证或另行审计，不能在主报告中写成已经通过。

实施前最需要回答：咱们当前参考丢失主要发生在哪条旧/新生成入口；用户是否能从现有 manifest 看懂缺失原因；现有视觉审核如何保存生成时依据与真实媒体 ID；一个镜头的来源事实能否准确定位。这四个问题比先做全量画布更能决定投入价值。
