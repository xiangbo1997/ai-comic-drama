# huobao-drama：制作工作台、多模态引用和交付恢复源码研究

研究日期：2026-12-04。仓库：[chatfire-AI/huobao-drama](https://github.com/chatfire-AI/huobao-drama)。固定提交 `9c08538cc380f0c397cc8a793573cacdf35dcb44`，提交时间 `2026-12-02T21:50:45+08:00`；提交标题为 frontmatter 纯数字 name 修复及 v5.0.4 发布。本文审阅默认分支浅克隆源码；未启动桌面版、Web、数据库或测试，未发起付费生成，未观看仓库教程或检查其真实成片。代码存在不表示模型效果已验证，测试存在不表示本次已运行。

## 1. 对咱们项目最有价值的结论

火宝最值得研究的是**把剧本、资产、分镜、引用、任务和导出连成用户可操作的工作台**：`@人物/@地点/@道具` 与 `#角色音色`、角色固定样貌与造型分离、视频原任务恢复、模型通道并发控制和编辑前快照。这些比再增加几个“生成按钮”更有价值。[H1][H2][H3][H4]

咱们已有人物一致性、统一资产不可变版本、独立 worker、候选与审核、剪映导出等代码基础，应该重点借鉴引用体验、任务解释及多模态输入预检。不能因为它采用 Mastra 或可编辑 SKILL.md 就判断生成质量更高；实际审核范围、引用传达与音画表现都要另测。

**直接复用受明确许可证限制。** 根 `LICENSE` 为 `Attribution-NonCommercial-ShareAlike 4.0 International`；第158–164行只授权非商业目的的复制、分享及改编。它不是 MIT/Apache 的商用代码来源。当前推荐仅提取产品与工程思想，以本项目合同独立实现；若要复制代码、提示词/技能全文、UI素材或分发改编版，应先获得适用的商业授权并核对署名、相同方式共享及第三方素材归属。不是“换文件名或改几行即可绕开”。[H0]

## 2. 架构：当前仓库已不是早期 Go 版

| 层 | 当前源码 | 评价 |
| --- | --- | --- |
| Web | `frontend/`，Nuxt 3 / Vue 3 / TypeScript，多语言 | 交互与信息架构可研究；React项目无需迁移框架 |
| API | `backend/src/index.ts`，Hono | 单服务入口，路由覆盖剧集、资产、任务、合成、技能 |
| 数据 | Drizzle + better-sqlite3 / WAL，`schema.ts / sqlite-schema.ts` | 本地/桌面部署轻；不是本项目Postgres多用户替代方案 |
| Agent | Mastra；script_rewriter、extractor、storyboard_breaker、prompt_generator | 角色边界明确，配工具读写数据库 |
| 技能 | `backend/workspace/skills/`，四类agent专属目录，支持语言变体与刷新 | 便于编辑，但也需版本、权限、验证和回滚 |
| 媒体任务 | `services/generation.ts` + adapters；`sysTask` 存参数、stage、taskId、resultUrl | 不是只有前端轮询，存在重启恢复分流 |
| 并发调度 | `services/task-queue.ts` | provider/config维度限额，执行排队为进程内Map |
| 后期 | FFmpeg、字幕、剪映草稿 ZIP | 真实后期代码；不等于完整语音转录对齐或成片审听 |
| 桌面 | Electron、启动资源、数据迁移、更新器、打包诊断 | 对桌面产品有价值；当前本项目重点不是桌面发行 |

`backend/src/index.ts` 启动时确实 `await resumeInterruptedTasks()`；这是判断恢复能力的调用证据，不能只看到内存池就写“所有任务重启即丢”。[H4]

## 3. 从原文到成片：逐段核验

### 3.1 文本与资产

`script_rewriter` 处理小说到格式化剧本；`extractor` 读取当前集原稿及已有角色/场景/道具，再使用去重保存工具；`storyboard_breaker` 将剧本拆为段落；`prompt_generator` 专门生成资产图及视频提示词。技能不是“README 中未来计划”：`agents/skills.ts` 明确按agent映射加载全文、扫描子目录、选择语言变体、刷新缓存，工具目录也有相应落库动作。[H5]

资产图提示词区分角色三视图、地点无人物空景、白底单品道具；造型卡保留固定appearance，仅替换styling，并可用主图做参考。它为一致性提供输入约束，注释里的“锁死五官”不能作为真实一致性效果证据。`ensure*FinalPrompt` 在失败时返回空字符串供调用方回退，这种行为不能作为本项目“必需资产约束仍完整满足”的证明。[H2][H6]

道具提取技能把单集通常0–3件、日常物品排除、按名字去重写成规则。[H7] **不可原样迁入咱们项目**：手机、筷子、水杯、门窗、温控器完全可能是关键叙事或物理演示对象；“通常0–3”只能作为预算提示，不能静默删除第4件关键道具；同名物件也不能代替instance身份。本项目已有资产 revision、variant、instance、media、approval 和 binding，粒度更强。

### 3.2 分镜段落和模型提示词

该项目的一个“分镜”实际是**一个视频生成段落**，技能建议8–15秒、2–4个子镜头，不跨场景；子镜头描述保存在 `description` 中，以【镜头N】组织。视频提示词再按时间分段，要求对应原描述，不新增台词和子镜头。[H8]

这是值得吸收的“叙事镜头与供应商生成单元分离”，但有三点限制：

- 技能中的500字/分钟总时长估算，与对白4.5字/秒+表演余量是不同估算口径，不应作为固定的可播时长事实。
- “统一每3秒一段”是提示词风格，不是模型一定准确执行时间轴的保证，短尾段和特殊动作需按模型能力编译。
- 咱们已有 `shot-timing.ts`、`generation/video-segmenter.ts`、`segmented-video.ts` 和制作分镜合同。应保留内部一镜一动作、来源和台词，再派生provider生成段；不能直接把Scene改成15秒多镜头字符串，破坏图片动态漫、语音与既有审核。

### 3.3 引用交互和输入编译

前端 `MentionTextarea.vue` 有缩略图、人物/地点/道具/音色分组、键盘选择、引用高亮、光标定位、整段删除和“选中即绑”的提示。编辑引用可以让用户看到自己在调用哪个资产，比自由文本中输入名字更明确。[H1]

音色端有服务端校验：只接受当前分镜已绑定角色；同名歧义、无音色、未绑定直接报错；输出音频数组按实际音频顺序编号，不借用图像顺序。音频预检在付费任务前检查本地文件、扩展名、大小、真实音频流、时长、总时长和提供商可读方式，必要时将M4A/AAC转WAV，缓存键由内容hash得出。[H3][H9]

这些具体阈值是**外部仓库当前实现选择**，不能抄成供应商最新官方合同。例如其不同provider最短样本为1秒或2秒、单段≤15秒、总样本≤15.05秒；实际接入须重新核对当时官方API、模型和通道，不把该代码表当平台规范。

VolcEngine adapter 中有图片/视频/音频分开的reference输入，超过实现配置的9/3/3上限直接拒绝，而非slice；还检查只有音频、无视觉参考的组合。对比灵果的统一截四图，这种**超限显式失败**更适合咱们的质量原则，但上限和新模型支持仍应基于官方能力重新确认。[H10]

## 4. 可靠性：可借鉴细节与不能夸大的部分

### 4.1 通道并发与持久恢复是两层

`task-queue.ts` 用 `serviceType:provider:configId` 作key，图片默认并发4、视频默认2，可通过配置调节；独立bucket和FIFO有助于减少同通道429，统计提供running/queued/limit。**该池是单进程Map和闭包，不是分布式耐久队列。** 多进程各自放行时，配额会叠加；挂掉后不能由Map重建job。[H11]

但 `generation.ts` 另存sysTask并恢复：

| 重启时可查事实 | 实际处理 | 对本项目的意义 |
| --- | --- | --- |
| 视频有 resultUrl | 先继续下载/入库；失效签名URL可查原task | 交付失败应恢复交付，不必重生成 |
| 视频有 taskId，无resultUrl | 绑定原configId/provider/baseUrl，继续查询原任务 | 防止用另一个渠道查询错任务 |
| queued，有configId，且未记录taskId/resultUrl | 原配置有效则安全重新排队 | 提交前和提交后必须分清 |
| 视频可能提交，无taskId/resultUrl | 标记 `submission_unknown`，提示先核对上游 | 不确定不能自动再付费 |
| 其他中断图片等任务 | 标记 `interrupted` | 不是所有类型都能无损续跑 |

这些分流有实现和启动调用，但不是跨进程恰好一次的充分证明。原任务恢复用 `activeTasks` 内存集合防同进程重复，未提供本项目资产worker那样的数据库fence/lease跨进程提交保护；逐项集成仍需保持咱们已有规则。[H4]

`video-prompts.ts` 则直言批量prompt任务按集存Map、重启后状态丢失。任务结束后检查实际 `videoPrompt` 是否落库，而不是仅看agent回复，值得保留；但完成条件仅为非空，不能证明生成内容遵守原文、时间轴或引用约束。[H12]

### 4.2 历史快照与编辑安全

快照包含脚本文本或完整分镜字段、图视频路径、人物/造型和道具关系；覆盖/重拆前自动抓取，回滚前再抓当前稿，以减少AI覆盖损失，最多保留每类型10份。[H13]

回滚分镜的实现会删除现有分镜并创建新ID，因此不是可直接搬用的“版本回退”模块。咱们已有镜头/资产/审核/生成attempt/费用关联，重建ID可能使旧任务晚到、引用和审查关系失配；应通过不可变revision和新当前指针独立实现，不复制其删除重建语义。10份保留也是该产品选择，不应删除咱们已锁定生产来源和审计回执。

### 4.3 导出与声音

存在FFmpeg整集合成、格式归一、无音频填充、ASS烧录、SRT/ASS输出与剪映草稿ZIP代码，说明“后期导出”有源码支撑。[H14]

字幕时间轴按镜头实长和台词字符比例分配，属于**估算对齐**，不是ASR/forced alignment；可以导出字幕，不证明视频原生台词的实际起止同步。剪映导出会过滤没有落盘文件的镜头，仅无可用片段时报错，故“能导出ZIP”不证明全剧集镜头齐全。合成链也会先挑有URL的镜头，应在咱们项目继续要求完整性清单或用户明确选择片段，不静默少镜后宣称完整成片。[H14]

本次未找到四个agent之外独立的成片审听/科学事实验证链。生成任务completed、字幕文件存在、多语言界面或一张三视图均不构成成片质量通过证据。

## 5. 安全与部署适配边界

火宝有SSRF防护工具、媒体签名链接、桌面诊断和访问口令等实现，不宜概括为“没有安全”。但 `auth.ts` 的默认逻辑是未设置 `HUOBAO_ACCESS_TOKEN` 时无需鉴权，桌面模式返回无需token；设计更接近单实例工作室/本机工具，不是本项目多租户用户隔离。会话和媒体签名依赖进程随机secret，重启也有相应生命周期影响。[H15]

本项目继续使用已有账户、userId、私有对象、safeFetch、供应商可读短签及费用预算。尤其技能在线编辑和agent文件读写不能直接对普通用户开放共享目录：需要用户范围、不可变版本、审查、大小限制、受控变量和发布回滚，避免一次改技能影响所有人的生成。

桌面Electron/SQLite/自动升级是另一条完整产品路线，当前任务仅研究，不应顺势替换线上数据库或启动自动更新服务。

## 6. 能赋能本项目的提取方案

以下均为**独立重写提案**，不复制受限制源码与技能正文；估算为熟悉本项目工程师人日，含针对性测试和评审，不含商业授权、模型账单及上线等待。编剧代码存在与线上开放分开记录；不在本次研究中解除暂停。

| 项 | 本地已有基础 / 建议接入文件 | 合同与预期变化 | 优先级 / 估算 | 关键验收 |
| --- | --- | --- | --- | --- |
| 可视资产引用编辑器 | `editor/[id]/components/SceneEditor.tsx`、`StoryboardTablePanel.tsx`、`components/assets/`、`services/assets/scene-generation.ts` | 输入可用资产instance/revision/media；UI可显示@标签，但存稳定ID与引用范围，编译成现有binding manifest | P1，4–7人日 | 同名不同ID不串；改名保留引用；已过期/未过审媒体不可冒用；提交前显示实际传入与缺失参考；键盘与移动端可用 |
| 模型通道并发预算 | `lib/generation-concurrency.ts`、`generation/jobs/{image,video}.ts`、`assets/worker.ts` | 在既有全局槽基础增加provider+config限额，已提交上游任务和本地下载占槽策略分离 | P0/P1，3–5人日 | 两渠道互不堵；单渠道达到配额后排队；重启/多实例不超放；429退避有上限；不能绕过用户预算 |
| 视频原任务恢复UI | `generation/jobs/operation.ts`、`generation/jobs/video.ts`、`ai/providers/async-video.ts`、`SceneVersionStrip.tsx` | 基于receipt显示“继续查询原任务/重新下载/待核对”；绑定原config和输入hash | P0，3–6人日，先核对现有恢复覆盖 | 下载失败不新提交；原配置删除不能换默认渠道；未知提交不重复计费；旧回执不覆盖新候选 |
| 原生视频音色引用预检 | `app/src/types/ai.ts`、`services/ai/providers/`、`lib/assets/`，现有TTS继续保留 | 增加provider capability及voice sample ID/revision/hash；计划显示授权来源、编码/时长/可达性结果 | P2，5–9人日，需选模型实测 | 仅所绑角色；同名歧义拒绝；超限在计费前失败；样本转码留hash与回执；完整听审确认声音归属和台词 |
| 叙事镜头到生成段的编译 | `lib/shot-timing.ts`、`generation/video-segmenter.ts`、`segmented-video.ts`、`video-director.ts` | 保留shot来源和动作单元；按provider时长/参考能力组合为segment，带子镜头映射，不强制每3秒 | P2，4–7人日 | 不跨地点；不新增台词；时长包含对白余量；实际编码镜头逐一对照；图片动态漫不受影响 |
| 资产设计与造型输入预览 | `services/assets/generation.ts`、`generation-provider.ts`、`lib/assets/contracts.ts` | 基准不变量、允许变化、实际参考和未传达项显式展示；复用现有variant而非另建styling表 | P1，2–4人日 | 换装必须引用已选主图；改基准后衍生稿stale；参考不足暂停；不能凭三视图自动审核通过 |
| 重拆前的版本差异与恢复入口 | `agents/artifact-store.ts`、`services/drama-script.ts`、`screenplay/store.ts`、`SceneVersionStrip.tsx` | 使用现有revision，给人工锁、分镜增删、媒体绑定差异；恢复建新revision，不删除镜头身份 | P1，3–5人日 | 回退前可撤销；正在运行任务晚到不覆盖；资产绑定和审核指向对应版本；保留生产审计数据 |
| 受控prompt配置与回归集 | `lib/prompts/agent-prompts/`、`services/agents/`、`screenplay/generation.ts` | 先补prompt版本、批准发布、灰度、前后对比，再考虑UI编辑 | P2，4–8人日 | 每attempt记录prompt hash；旧版本可复现；非管理员无共享修改权限；回归失败不得发布 |

以上工期有重叠，不应把行数相加作为准确总工期；真正排期应以现有代码缺口和独立试验结果为准。可先做恢复和引用两个小切口，用已有素材验证产品价值，再决定音色、多段视频与可编辑prompt平台。

## 7. 不建议搬走的内容

- 整套Nuxt/Hono/Mastra/SQLite/Electron替换当前Next/Postgres；本项目不是缺一个框架名称。
- CC BY-NC-SA代码和prompt正文直接加入可商用闭源代码库。
- 名称作为稳定资产身份、同地点不同时段新建全身份；本项目应分别用variant与instance状态。
- “最多3件道具”与排除日常物品作为硬删除；会伤害关键叙事和生活物理演示。
- 把全部子技能全文持续注入所有请求；有token、可预测性与变更面成本，先做任务范围选择与版本。
- 进程内Map作为跨进程队列/锁；或者认为加入SQLite任务表就已解决所有重启和重复计费。
- 仅按字符比例生成字幕后宣称听审/对齐通过；或缺镜导出后宣称整集完成。
- 快照恢复删除镜头重建ID；固定最多10份快照删除生产来源；三视图主图自动等于批准。

## 8. 固定提交证据索引

- [H0：许可证名称](https://github.com/chatfire-AI/huobao-drama/blob/9c08538cc380f0c397cc8a793573cacdf35dcb44/LICENSE#L1)、[非商业范围](https://github.com/chatfire-AI/huobao-drama/blob/9c08538cc380f0c397cc8a793573cacdf35dcb44/LICENSE#L153-L164)
- [H1：资产与音色引用编辑器](https://github.com/chatfire-AI/huobao-drama/blob/9c08538cc380f0c397cc8a793573cacdf35dcb44/frontend/app/components/MentionTextarea.vue#L1-L145)
- [H2：角色固定样貌与造型卡](https://github.com/chatfire-AI/huobao-drama/blob/9c08538cc380f0c397cc8a793573cacdf35dcb44/backend/src/services/character-stylings.ts#L1-L54)
- [H3：音色引用服务端解析及约束](https://github.com/chatfire-AI/huobao-drama/blob/9c08538cc380f0c397cc8a793573cacdf35dcb44/backend/src/services/character-voice-references.ts#L7-L52)
- [H4：任务原配置恢复和重启分流](https://github.com/chatfire-AI/huobao-drama/blob/9c08538cc380f0c397cc8a793573cacdf35dcb44/backend/src/services/generation.ts#L739-L805)、[启动调用](https://github.com/chatfire-AI/huobao-drama/blob/9c08538cc380f0c397cc8a793573cacdf35dcb44/backend/src/index.ts#L95-L100)
- [H5：专属技能加载、语言变体、热刷新](https://github.com/chatfire-AI/huobao-drama/blob/9c08538cc380f0c397cc8a793573cacdf35dcb44/backend/src/agents/skills.ts#L38-L161)
- [H6：三类资产final prompt与失败回退](https://github.com/chatfire-AI/huobao-drama/blob/9c08538cc380f0c397cc8a793573cacdf35dcb44/backend/src/services/final-prompt.ts#L35-L102)
- [H7：道具提取和名称去重规则](https://github.com/chatfire-AI/huobao-drama/blob/9c08538cc380f0c397cc8a793573cacdf35dcb44/backend/workspace/skills/extractor/SKILL.md#L28-L68)
- [H8：段落级分镜和对白时长规则](https://github.com/chatfire-AI/huobao-drama/blob/9c08538cc380f0c397cc8a793573cacdf35dcb44/backend/workspace/skills/storyboard-breaker/SKILL.md#L8-L38)、[description到视频prompt的规则](https://github.com/chatfire-AI/huobao-drama/blob/9c08538cc380f0c397cc8a793573cacdf35dcb44/backend/workspace/skills/prompt-generator/video-prompt/SKILL.md#L8-L71)
- [H9：计费前本地音频探测、转码及渠道交付](https://github.com/chatfire-AI/huobao-drama/blob/9c08538cc380f0c397cc8a793573cacdf35dcb44/backend/src/services/reference-audio.ts#L36-L105)
- [H10：视频多模态参考上限显式拒绝](https://github.com/chatfire-AI/huobao-drama/blob/9c08538cc380f0c397cc8a793573cacdf35dcb44/backend/src/services/adapters/volcengine-video.ts#L32-L99)
- [H11：通道key、进程内Map和限额](https://github.com/chatfire-AI/huobao-drama/blob/9c08538cc380f0c397cc8a793573cacdf35dcb44/backend/src/services/task-queue.ts#L15-L90)
- [H12：批量提示词任务内存状态和实际落库核对](https://github.com/chatfire-AI/huobao-drama/blob/9c08538cc380f0c397cc8a793573cacdf35dcb44/backend/src/services/video-prompts.ts#L1-L22)、[单镜核对](https://github.com/chatfire-AI/huobao-drama/blob/9c08538cc380f0c397cc8a793573cacdf35dcb44/backend/src/services/video-prompts.ts#L69-L95)
- [H13：快照保留策略](https://github.com/chatfire-AI/huobao-drama/blob/9c08538cc380f0c397cc8a793573cacdf35dcb44/backend/src/services/snapshots.ts#L8-L53)、[分镜删除重建式恢复](https://github.com/chatfire-AI/huobao-drama/blob/9c08538cc380f0c397cc8a793573cacdf35dcb44/backend/src/services/snapshots.ts#L199-L269)
- [H14：字幕字符权重分配](https://github.com/chatfire-AI/huobao-drama/blob/9c08538cc380f0c397cc8a793573cacdf35dcb44/backend/src/services/subtitle.ts#L67-L103)、[剪映导出过滤可用镜头](https://github.com/chatfire-AI/huobao-drama/blob/9c08538cc380f0c397cc8a793573cacdf35dcb44/backend/src/services/jianying-export.ts#L118-L145)、[合成媒体归一和字幕](https://github.com/chatfire-AI/huobao-drama/blob/9c08538cc380f0c397cc8a793573cacdf35dcb44/backend/src/services/ffmpeg-merge.ts#L191-L272)
- [H15：默认访问口令策略及媒体签名](https://github.com/chatfire-AI/huobao-drama/blob/9c08538cc380f0c397cc8a793573cacdf35dcb44/backend/src/middleware/auth.ts#L5-L75)

本地对照：[全局并发闸](../../../app/src/lib/generation-concurrency.ts)、[资产图片输入编译](../../../app/src/services/assets/generation-provider.ts)、[资产worker](../../../app/src/services/assets/worker.ts)、[镜头视频任务](../../../app/src/services/generation/jobs/video.ts)、[成片合成](../../../app/src/services/video-synthesis.ts)、[剪映导出](../../../app/src/services/jianying-draft.ts)、[当前产品边界](../../motion-comic/README.md)。本报告可与同目录其他四仓库报告比较，授权与真实实现边界应随方案保留。
