# 无视频模型动态漫画：管线研究

日期：2026-11-22。范围为源码只读审计与方案设计，未调用付费模型、未改业务数据或应用代码。已读项目 init/taskflow/governance 协议并调用 sequential-thinking；初始化与统一过程记录由主 agent 管理。

## 结论与最小上线范围

已有能力足以做“连续分镜图片＋运镜＋配音字幕”的动态漫画。缺口在产品模式与端到端选择契约，而不是重新造渲染器。建议本轮新增项目 `generationParams.renderStrategy="motion"`，短视频新增请求/计划 `renderMode="motion"`；旧项目 full/hybrid、旧短视频 video 行为保留。无需 Prisma schema 或依赖变更。

### 旧编辑器与 workflow

- `services/agents/types.ts`、`types/project.ts`、`lib/generation-params-normalize.ts` 当前仅接受 full/hybrid，必须同时扩展 motion，避免界面保存后被白名单丢弃。
- `app/api/workflow/route.ts` 当前无条件获取默认 VIDEO 配置并注入 workflow；即使 UI 意图纯图，只要账户有 VIDEO 配置仍会生成视频。motion 应在服务端不装入 video；`workflow/steps/videos.ts` 也需防御性跳过视频，纯 TTS 可继续。`workflow-engine.ts` 的视频 coherence review 亦应以实际视频启用状态为准。
- `services/video-synthesis.ts:802`、`components/preview-player.tsx:298`、`services/jianying-draft.ts:305` 当前视频优先。motion 若定义为强制图片，须通过共享素材选择 helper 统一预览、导出、剪映草稿，不清空或删除旧 videoUrl。
- `SettingsPanel.tsx` 当前只有混合复选框；建议替换为三选项：视频、混合、动态漫画，并解释动态漫画不产生人物自然连续动作。

### 短视频必须一起贯通

1. `lib/short-video/contracts.ts:RenderPlanZ` 目前 video id 必填。新增可选 `renderMode`（缺省按 video），仅 video 模式要求 video id；motion 模式计划不验证、不快照无关 VIDEO 配置。
2. `services/short-video/plans.ts:createRenderPlan` 当前无条件快照 VIDEO、读取视频 capability、创建 VIDEO step 和按分段视频估时。motion 仅创建 IMAGE、可选 TTS、COMPOSE，以 shot.durationSec 估时；视频积分必须为零。
3. `PlanZ` 建议 `renderMode: z.enum(["video", "motion"]).optional()`，运行消费 `plan.renderMode ?? "video"`。新计划显式写 mode，旧 JSON 不注入新字段。当前确认比的是持久化 `run.planHash`，不会按 parse 结果重算；仍不应为旧计划默认扩字段，以免未来 canonical hash 或 UI比较发生隐性改变。
4. `services/short-video/executor.ts:444` COMPOSE 当前强取每镜 VIDEO artifact。motion 必须改选 IMAGE step、验证 COMPLETED 状态、artifactId 与实际 artifact.kind、材料归属，再传 imageUrl（视频模式继续 videoUrl）；图片时长使用 sceneMap.duration，不依赖图片 durationMs。沿用已有临时文件白名单、媒体 materialize 和 synthesizeVideoToPath。
5. `runs.ts:verifyScenes` 当前 IMAGE/VIDEO/TTS 已按 step.output 对比；motion 新建 scene 无 VIDEO step 时 videoUrl 为 null，可兼容。不放松资产防覆盖与时间校验。
6. `components/short-video/workbench.tsx:1379` 当前视频选择与按钮禁用硬依赖 VIDEO，需要显式模式、motion 隐藏视频模型并从请求移除该 id；展示计划模式与零视频步骤。

### 图像一致性与表现力

- `generation/image-orchestrator.ts` 已有角色定妆/三视图、场景锚图、稳定 seed；iterate 多参考图有前镜锚能力。seed 与参考图均不保证逐帧连续动作。
- `agents/workflow/steps/images.ts` 当前三镜并发；不要为本轮强制整片前镜链，避免吞吐回退与错误逐镜扩散。优先复用稳定人物/场景参考。
- `video-synthesis/filters/motion.ts` 已有 zoomIn/Out、panLeft/Right、震屏、闪白、定格，图片默认缓推。首版可加确定性的按分镜节奏运镜 preset；不要在未审查时自动覆盖用户已有 sceneEffects。
- 角色转身/走路的多图连续动作、抠图分层视差、口型应作为后续功能；本轮没有必要接新模型或自动逐帧生成。

### Assistant

`generateVideos=false` 已让 planner 跳过视频 blocker/step，适合作为已有能力复用。缺口：UI 默认 true；`describeAssistantCapabilities` 无条件加载视频配置、警告缺视频，并可能加视频 link step。motion 应默认 false，且服务端拒绝/忽略该模式的视频生成意图；能力选项与工具类型需明确是否启用视频，避免模型配置变化使无关视频进入 fingerprint 或阻断纯图执行。

## 必须覆盖的验收

- 契约：旧无 mode 且有 video 请求成功；旧无 video 请求失败；motion 无 VIDEO 配置成功；非法模式/空 id 拒绝；motion 无关 VIDEO id 不参与配置快照。
- PG：motion 计划只有 IMAGE/TTS/COMPOSE、预算不含视频；禁用/不存在 VIDEO 不阻断；预算不足与重放幂等仍成立；文本/图片/配音变化仍被 verifyScenes 拦截。
- worker/真实本地媒体：用本地合成图片与音频、mock 模型完成 motion 到 MP4，ffprobe 核对时长/画幅/音轨；断言 submitVideoJob 从未调用。至少覆盖两镜和配音/无配音，以及已有素材 COMPOSE 失败恢复不重复收费。
- 回归：旧无 renderMode 的 video 计划完成与恢复，旧 full/hybrid 行为不变。
- 三端：有 imageUrl+videoUrl 的旧镜，motion 预览/视频/草稿一致用图片；退出 motion 旧视频仍可用；motion 缺图片应提示而非暗中用旧视频。
- browser：没有 VIDEO 配置仍能选择动态漫画并看到计划；TTS 缺配置应阻止；手机无溢出；选择视频模式依然必须选视频模型。

## 发布与风险

测试和构建使用隔离数据库/目录，不在运行的 .next 构建；不通过真实付费调用验证。上线核对在途任务与 Web/worker 候选一致，保留旧静态资源和回退产物。保留原自动付费提交开关，不扩大授权；功能部署不等于代用户生成作品。前后审查所有新分支与旧 plan 恢复路径，不引入数据库迁移。

## 本轮实现与定向验证

短视频核心按审核后的方案实现：RenderPlanZ/PlanZ 的 renderMode 均 optional；motion 排除 VIDEO 模型、步骤及报价指纹，旧请求和计划不注入新字段。COMPOSE 校验本轮素材的用户、作品、任务、operationKey、类型、verifiedAt 与 archivedAt，并按脚本图片时长合成。runs.validatePlan 按持久化模式重读价格。

TDD：新增契约测试先失败（motion缺video、renderMode未识别），实现后通过；新增报价测试先因调用VIDEO报价失败，实现后通过。定向单元2文件18项通过，7个改动文件ESLint及格式检查通过。pnpm shim因缺失指定版本store链接不可运行，改用现有 node_modules 对应CLI，无依赖变更。

新增隔离PG用例尚未在本子任务运行，由主agent统一串行调度：双镜无视频模型真实MP4合成（有/无配音），ffprobe轨道与时长检查，纯本地恢复不重复扣费，6种素材凭证篡改拒绝。命令：`COMIC_POSTGRES_TEST_URL=<隔离测试库> node node_modules/vitest/vitest.mjs run --config vitest.postgres.config.ts tests/integration/short-video.postgres.ts`。不使用生产数据库，不调用收费服务。
