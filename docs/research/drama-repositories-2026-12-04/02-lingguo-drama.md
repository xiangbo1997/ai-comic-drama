# LingGuo-Drama：编剧确认流程和异步生产链路源码研究

研究日期：2026-12-04。仓库：[LingGuoAI/LingGuo-Drama](https://github.com/LingGuoAI/LingGuo-Drama)。固定提交 `8a6924adf8142678919b4d9a08b9d60c49dcfbed`，提交时间 `2026-08-21T20:22:18+08:00`，提交标题 `Delete .idea directory`。本报告为默认分支浅克隆的静态源码审阅，未安装依赖、启动服务、调用模型、生成或观看成片；“已实现”只表示找到实现代码，不表示完成运行验证。未以 stars、README 勾选项或测试文件存在证明产品质量。

## 1. 对咱们项目最有价值的结论

最值得借鉴的是**编剧分阶段确认、单集版本与制片交接的产品组织**，其次是独立 worker、任务事件和有优先级的异步处理方式。项目不是只有 CRUD：源码确有创意定型 → 全剧设计 → 单集生成 → AI 交付的状态机、用户确认和发布动作。[L1][L2][L3]

但它不是可以直接替换咱们现有流程的更成熟底座。其单集质量检查主要为场景数量、时长与结尾卡点存在性；图像参考输入、付费任务恢复、所有权检查和强幂等存在明显局部限制。咱们工作区已经有更细的审核版本绑定、资产 revision/variant/media、租约与 fencing 代码，应吸收交互和合同思路，避免再建一套 Go/MySQL/Redis 技术栈。[L4][L5][L6]

许可需先核对：README 末尾写 `MIT`，但本次提交树中检索 `LICENSE / COPYING / NOTICE` 未发现独立许可证文件。该事实既不能解释为“禁止借鉴思想”，也不能直接当作完整商用授权证明。复制代码、提示词正文或发行衍生版本前应取得明确许可及归属信息；当前推荐路径为源码研究后以本项目架构独立实现。

## 2. 架构与真实调用链

| 层次 | 目录及事实 | 对本项目的启发 |
| --- | --- | --- |
| Web 管理台 | `web/src/pages/`，Vue 3 / Vite / TDesign / Pinia；按剧本、角色、场景、道具、镜头组织 | 可研究生产工作台的信息组织，不搬 Vue 页面到 React |
| HTTP / 业务 | `server/routes/`、`server/app/http/controllers/admin/v1/`、`server/app/services/`；Go / Gin / GORM | 按阶段组织动作，但每动作仍须本项目 userId 校验 |
| 编剧实体 | `script_workflows`、`script_workflow_steps`、`script_episode_drafts`、`script_episode_versions` | 工作区 / 阶段产物 / 单集草稿 / 历史分离 |
| 任务持久化 | `async_tasks`、`async_task_events` 保存 payload、结果、状态、事件 | 单元任务解释性优于单个百分比 |
| 执行队列 | `pkg/asynq`，Redis，独立 `worker` 命令；优先级队列 `critical/default/low`，总并发 10 | 角色素材、文本、长视频应隔离资源优先级 |
| 提供商 | `pkg/openai`、`pkg/video`，存在多个文本、图片、视频客户端 | 可看适配边界，支持与否仍须逐模型实测 |
| 合成 | `pkg/ffmpeg/ffmpeg.go`，裁切、尺寸归一、concat、xfade/acrossfade | 技术路径常规，本项目已有合成，不构成整套迁移理由 |

编剧链路：`ScriptWorkflowService.Create` 验证项目归属并存配置；`StartStage` 验证当前阶段，把任务落库后投递 Asynq；`HandleScriptWorkflow` 构造阶段提示词、调用文本模型、解析 JSON、保存阶段或单集候选；`ConfirmStep / ConfirmEpisode` 人工确认；`PublishEpisode` 事务写入制作剧本并记录来源。[L1][L2][L3]

分镜链路：从已有剧本、项目人物/场景/道具列表构造上下文 → 请求模型输出带 `characterIds / propIds / sceneId` 的分镜 → JSON 兼容归一 → 事务删除旧镜头、创建新镜头。这里的重新生成属于替换整批，不应照搬到已经人工精修、绑定历史媒体的咱们项目。[L7]

图片链路：`GenerateFrameImagePayload` → `HandleGenerateFrameImageTask` → 选择图片配置 → `ImageRequest{Prompt,N:1,Size:"1024x1024"}` → 下载保存 → 帧记录；首帧自动写为镜头主图。该调用点没有把已有角色、地点、道具参考图片作为显式图像输入传入，不能由“前面建了资产库”推导出“镜头图已保证资产一致”。[L5]

视频链路：装载镜头及人物、场景、道具上下文 → 按 single/first_last/multiple 等模式拼装参数 → 调用视频客户端 → 最多 150 轮、每轮 10 秒轮询 → 下载 → 回填镜头 URL。multiple 模式会把用户参考与角色/道具图片合并，超过 4 张直接截断。[L6][L8]

## 3. 能力核验与边界

| 能力 | 证据级别 | 核验结论 |
| --- | --- | --- |
| 分阶段编剧 | 实现 | 状态版本 v1.0/v2.0/v3.0/v4.0；未确认前不得进入部分后续阶段 |
| 逐集重写与历史 | 实现 | 保存 `ChangeRequest`、JSON/文本版本、模型快照与 promptVersion；非完整依赖失效系统 |
| 人工锁 | 实现 | `PublishEpisode` 遇已锁剧本拒绝覆盖；不表示所有生成入口均有相同锁语义 |
| 全剧连续性 | 提示词设计，能力未实测 | 全剧设计含伏笔、关系、角色弧；单集生成提供创意、全剧设计和上集正文，没有看到独立长程事实账本验证 |
| 剧本质量审核 | 局部规则实现 | 场景数 3–5、总时长 90–120 秒、有镜头、有 cliffhanger；并不检查钩子是否兑现、人物因果或是否可拍 |
| 质量不通过的阻断 | 有限 | `ValidateEpisode` warnings 写 report，候选仍成为 waiting_confirmation；`ConfirmEpisode` 检查状态，未读 `passed` 阻断，不可等同硬门禁 |
| 三类资产与绑定 | 实现 | 有角色/场景/道具实体与镜头关系；未看到本项目级不可变资产引用链 |
| 图像一致性 | 部分提示词约束 | 镜头生图没有显式参考图输入；固定追加 realistic/8k 等词还可能与动漫风格冲突 |
| 视频一致性 | 参考输入实现，效果未知 | 多图、首尾帧、style lock 字样存在；不证明人物动作、空间和道具持续正确 |
| TTS / 口型 | 本次未发现完整链路 | 有 voiceId / audioUrl 字段与音效提示词；不能据此宣称独立 TTS、字幕对齐、口型系统已实现 |
| 视频合成 | 实现 | 帧尺寸统一、转场、无音频片段填静音；未验证实际编码结果和听感 |
| 剪映草稿 | 本次未发现 | 不能把 MP4 合并当作可编辑剪映工程导出 |
| 跨进程任务执行 | 实现 | Redis/Asynq 独立 worker；任务可落库可观测，但不自动等于供应商“恰好一次”计费 |

### 3.1 四个必须保留的反面证据

1. **幂等不是强并发幂等。** `AsyncTask.Create` 先查同 key 的 pending/processing 再 insert；字段只有普通 index，而非唯一约束。并发竞争仍可能创建两条；sha1 key 输入包含 type/project/rel/payload，不能替代所有者、唯一约束、提交意图及供应商回执协议。[L9]
2. **Asynq 重试不自动防重复扣费。** `HandleGenerateVideoTask` 的上游 TaskID 存在本次调用局部 `result`，当前所读调用链没有把提交后 TaskID 及时持久化为恢复点；失败返回 err 可触发重试，不能宣称安全续查原任务。需要另补 receipt 与 `unknown` 状态。[L8]
3. **任务取消不等于上游取消。** `TasksController.Cancel` 主要更新数据库状态；视频轮询会检查状态并退出，但不证明供应商停止生成或退费。工作流文本 handler 也没有由此得到跨进程 abort。[L8][L10]
4. **认证不替代对象所有权。** 任务详情和取消方法按 task ID 查询，该局部方法未加 adminId 条件；不能直接复制到咱们多用户 API。这里指出源码风险面，未进行越权请求测试，不是已验证漏洞利用报告。[L10]

此外，`upload.DownloadAndSave` 和 FFmpeg 下载使用 `http.Get`，局部未见公网 IP/重定向校验、超时和限流；本项目应继续使用已有 `safeFetch/url-guard`，不要换回简单下载器。默认管理员 `admin/123456` 是 README 开发部署默认值，不是生产可接受配置。

## 4. 结合本项目：提取清单

以下工作量为单名熟悉本项目工程师的**静态估算人日**，含针对性测试与评审、不含付费生成、上线等待及许可证协商。提案不表示本次已实施。编剧模块工作区虽有源码，当前项目文档仍标暂停，不能当作线上能力。

| 提取项 | 本项目现状与接入位置 | 输入 → 输出 | 价值 / 建议优先级 / 估算 | 验收与限制 |
| --- | --- | --- | --- | --- |
| 编剧阶段的可见确认清单 | 已有 `app/src/services/screenplay/{generation,store,handoff}.ts` 与 `app/src/components/screenplay/`；复用版本、review，不新建灵果状态表 | 当前阶段 revision + review → 可确认项、阻断原因、下一步 | 减少用户“生成完为何不能制作”的困惑；P1，2–4 人日，依编剧恢复计划实施 | 改上游后旧确认 stale；needs_review 不可交接；用户确认必须绑定内容 hash，不能只看 v2.0 |
| 单集候选 → 确认 → 制片的双阶段交接 | 已有 `screenplay/handoff.ts` 核对 pass、contentHash、dependenciesHash，明显比只检查waiting更严格 | 单集不可变 revision → 幂等制片草稿 + 来源回执 | 借鉴交互和来源说明，不另写交接服务；P1，1–3 人日 | 同 revision 重复点击不得多建；锁定文本不被重生成覆盖 |
| 结构化叙事字段与可拍性检查 | `agents/drama-script-agent.ts`、`storyboard-table-agent.ts`、`lib/drama-hook-review.ts` 已存在 | 场景/动作/即时结果/台词 → 指定位置的问题列表 | 借其 action/result 分离，补模型结果含糊时的可解释提示；P1，2–4 人日 | 所有新增检查有明确触发案例；规则通过不可显示“故事质量通过” |
| 任务事件时间线与恢复说明 | `producer-runs.ts`、`assets/worker.ts`、`assets/worker-state.ts` 已有真实租约/回执 | 作业状态、attempt、供应商 receipt → 用户事件列表与可恢复动作 | 借鉴事件表达；P0/P1，2–4 人日 | 排队/提交/上游处理中/下载/待核对分开；不得将模型调用成功写成成片PASS |
| 长短任务隔离与优先级 | 本项目 `lib/generation-concurrency.ts` 是单进程总闸；资产/编剧有各自 worker | 任务类别、渠道、用户公平性 → 获得执行槽 | 借鉴队列分层，不引入 Go Asynq；P1，3–5 人日 | 长视频占满时文本/查看仍可用；重启后已提交任务不重扣费；多实例需共享调度事实 |
| 分镜生成合同兼容层 | `lib/script-import.ts`、`lib/drama-to-scenes.ts` 已有导入、归一与source校验 | 已知版本输入 → 严格内部合同 + 兼容警告 | 借其 legacy字段兼容思想，减少格式错配；P2，1–2 人日 | camel/snake冲突报错或给出明确优先级；未知ID拒绝；不静默改真实台词 |

不建议提取：Go/GORM/MySQL 管理后台整栈；先查后建的任务去重；镜头重拆直接删旧；固定四参考图截断；所有模型统一追加“写实8K”；仅场景数和时长即认为质量合格；以最新活动模型配置替代已确认模型快照；通用 `http.Get` 下载；把“人点确认”作为独立审稿通过证明。

## 5. 最小验证实验

若排入后续迭代，优先用一个**已有三镜剧本和既有素材**做无新媒体调用的流程实验：确认阶段时展示 hash 及待解决问题；修改上游后验证旧确认失效；在一个候选未过审的情况下验证交接停止；同时点击两次交接验证只得一份草稿；关闭页面后重开验证以服务端状态恢复。真实媒体实验另立预算，在锁定素材和模型的前提下比较引用覆盖与动作实现，必须检查编码帧与声音，不以 prompt 和JSON成功代替观看结果。

## 6. 固定提交证据索引

所有链接均指向本次提交，避免默认分支后续更新造成证据漂移。

- [L1：阶段门槛、确认与单集状态](https://github.com/LingGuoAI/LingGuo-Drama/blob/8a6924adf8142678919b4d9a08b9d60c49dcfbed/server/app/services/script_workflow_service.go#L45-L143)
- [L2：生成、规则报告与候选保存](https://github.com/LingGuoAI/LingGuo-Drama/blob/8a6924adf8142678919b4d9a08b9d60c49dcfbed/server/app/jobs/script_workflow_job.go#L20-L145)
- [L3：确认发布、手改锁与来源关联](https://github.com/LingGuoAI/LingGuo-Drama/blob/8a6924adf8142678919b4d9a08b9d60c49dcfbed/server/app/services/script_publish_service.go#L12-L54)
- [L4：提示词与质量规则范围](https://github.com/LingGuoAI/LingGuo-Drama/blob/8a6924adf8142678919b4d9a08b9d60c49dcfbed/server/pkg/prompt/script_creator/script_creator.go#L45-L74)、[规则正文](https://github.com/LingGuoAI/LingGuo-Drama/blob/8a6924adf8142678919b4d9a08b9d60c49dcfbed/server/pkg/prompt/script_creator/script_creator.go#L153-L171)
- [L5：镜头帧生成没有显式参考图参数](https://github.com/LingGuoAI/LingGuo-Drama/blob/8a6924adf8142678919b4d9a08b9d60c49dcfbed/server/app/jobs/generate_frame_image_job.go#L148-L166)
- [L6：多图合并后硬截四张](https://github.com/LingGuoAI/LingGuo-Drama/blob/8a6924adf8142678919b4d9a08b9d60c49dcfbed/server/app/jobs/generate_video_job.go#L392-L420)
- [L7：分镜实体合同](https://github.com/LingGuoAI/LingGuo-Drama/blob/8a6924adf8142678919b4d9a08b9d60c49dcfbed/server/app/jobs/ai_shots_job.go#L29-L78)、[重新生成删除旧镜头](https://github.com/LingGuoAI/LingGuo-Drama/blob/8a6924adf8142678919b4d9a08b9d60c49dcfbed/server/app/jobs/ai_shots_job.go#L409-L442)
- [L8：视频提交、轮询及下载](https://github.com/LingGuoAI/LingGuo-Drama/blob/8a6924adf8142678919b4d9a08b9d60c49dcfbed/server/app/jobs/generate_video_job.go#L501-L581)
- [L9：普通幂等索引和先查后建](https://github.com/LingGuoAI/LingGuo-Drama/blob/8a6924adf8142678919b4d9a08b9d60c49dcfbed/server/app/models/async_tasks/async_task.go#L42-L88)
- [L10：任务详情/取消仅按ID查询](https://github.com/LingGuoAI/LingGuo-Drama/blob/8a6924adf8142678919b4d9a08b9d60c49dcfbed/server/app/http/controllers/admin/v1/tasks_controller.go#L14-L54)
- [L11：Asynq 单元重试设置](https://github.com/LingGuoAI/LingGuo-Drama/blob/8a6924adf8142678919b4d9a08b9d60c49dcfbed/server/pkg/asynq/client.go#L42-L47)、[worker优先级/并发](https://github.com/LingGuoAI/LingGuo-Drama/blob/8a6924adf8142678919b4d9a08b9d60c49dcfbed/server/pkg/asynq/server.go#L22-L35)
- [L12：README 的 MIT 声明](https://github.com/LingGuoAI/LingGuo-Drama/blob/8a6924adf8142678919b4d9a08b9d60c49dcfbed/README.md#L220-L222)
- [L13：普通远端下载](https://github.com/LingGuoAI/LingGuo-Drama/blob/8a6924adf8142678919b4d9a08b9d60c49dcfbed/server/pkg/upload/upload.go#L178-L193)、[FFmpeg处理](https://github.com/LingGuoAI/LingGuo-Drama/blob/8a6924adf8142678919b4d9a08b9d60c49dcfbed/server/pkg/ffmpeg/ffmpeg.go#L210-L311)

本地对照：`app/src/services/producer-runs.ts`、`app/src/services/screenplay/handoff.ts`、`app/src/services/assets/worker.ts`、`app/src/services/assets/generation-provider.ts`、`app/src/lib/generation-concurrency.ts`、`docs/motion-comic/README.md`。本地工作区存在未提交实现；本文以当前源码为能力对照，部署状态以项目部署记录为准。
