# 动态漫画独立审核与发布门槛

记录时间：2026-11-22 UTC。角色：独立方案/实现审核及发布验证研究。用户已授权多 agent 研究、审核、开发、复审和验证通过后上线；本轮审计未部署、未调用模型、未运行重测试。已加载项目 init/taskflow/governance 及 ECC verification-loop/security-review，已调用 sequential-thinking。全局权限和生产配置保持现状。

## 当前环境证据

- `GET http://127.0.0.1:3100/api/health`：`ok=true, commit=549ab2e`。
- `ai-comic-drama.service`：active/running，PID 2056659，NRestarts=0；短视频 worker：active/running，PID 2058925，NRestarts=0。工作目录均为本仓库 app。
- 只读资源快照：内存 5.8GiB、available 约 1.1GiB；swap 7GiB 已用 6.1GiB；磁盘剩余约 16GiB。数值仅代表审计时刻，构建前须重查。
- 现有隔离测试容器 `ai-comic-short-video-verify`、`ai-comic-seedance-verify-20261119` 已停止。生产数据库是独立运行中的 `comic-postgres:5432`，不能用其运行测试。
- 上次发布与回退证据：`/backup/short-video-simple-20261120T061605Z`，含 switch.py、rollback.py、audit.mjs、source-manifest.json、旧 Web/worker 与验证回执。只读核对了脚本，未执行。

## 建议先做的可上线范围

使用既有 generationParams JSON 承载显式纯图片策略；复用现有角色与地点参考、图片运镜、冲击、字幕、配音、合成及持久化机制。先保证用户能在无视频配置时完成清晰的图片创作流程，再添加确定性的运镜建议。不要在本轮引入人物分层/骨骼/口型/逐帧动作等新链路，也不要声称连贯分镜等于人物连续动作。

应在方案审查阶段明确“纯图片”的语义：是只控制新视频生成，还是也决定预览和导出选用图片。建议后者，以免按钮表达与成片不一致。旧视频资产应保留，不能以清除 videoUrl 的方式切换模式。

## 发布阻断级风险

1. **旧视频抢占图片**：`services/video-synthesis.ts:802` 当前先取 videoUrl，图片在其后分支。只跳过新视频生成仍会使用旧视频，且视频实长可能改变字幕/配音时轴。纯图片语义需让预览、导出、素材可用性和时长推导统一；缺图却有旧视频的场景要给明确反馈。
2. **参数悄悄丢失**：`lib/generation-params-normalize.ts:426` 只接受 full/hybrid；新增枚举须同步类型、服务端白名单、工作流配置、客户端提交/恢复、round-trip fixture。
3. **遗漏执行入口**：`agents/workflow/steps/videos.ts` 只对 hybrid 部分镜头跳过；`workflow-engine.ts` 会在 config.video 存在时做视频连贯审查。纯图片不能再进入视频生成、视频评审或计费。assistant、producer 与编辑器现有独立入口应按范围核对，避免声称全站统一而只改一条流程。
4. **无视频配置仍阻断**：模型必填校验、能力指纹、预算摘要和默认选项必须遵循策略；不能仅隐藏前端下拉框，也不能自动改用户模型。
5. **覆盖手工编辑**：自动运镜/冲击建议不能覆盖用户显式关闭的 motion=null 或已有 sceneEffects；需解释应用范围，并保留既有取消/重试和 CAS 防护。
6. **未知状态重放收费**：新增分支不得绕过 GenerationTask/operationId、确认预算、归属、租约和停止检查；纯图片视频费用应为零，但图片、TTS等仍按既有规则结算。
7. **生产内存争用**：PG、浏览器、TS/完整构建串行；不得在活跃 app/.next 构建，不得重复并行 tsc 与 Next 类型检查。资源紧张时停测试进程而非生产服务。

## 实施前方案审核标准

方案须列出具体入口、字段、选材规则、旧数据默认值、失败反馈和修改文件所有权；数据结构尽量不变，无 schema/依赖调整。至少覆盖：没有视频模型、已有视频后切图片、图片缺失、没有 TTS、显式关闭运镜、长配音、刷新恢复、切回原模式。若某入口不在本轮范围，应在产品和交付文档写清，不能默默采用不同语义。

## 验证顺序与验收

1. 定向 TDD：先用行为测试复现无视频模式阻断/旧视频抢占等实际缺口，记录 RED；新增策略/normalizer/预算/选材单测达到相关核心逻辑 80% 以上覆盖。不能用只比对代码字符串的测试替代执行验证。
2. 服务/路由：验证新策略持久化重读、老 full/hybrid 默认兼容、模型校验、任务不提交视频且不产生视频账、配音仍可运行；跨用户/非法枚举/CAS/进行中修改不得绕过原防护。有数据库行为时使用专用隔离库。
3. 浏览器：375px 和 1280px，选择策略、刷新保存、模型提示、确认预算、已有素材预览、关闭运镜、导出入口与失败恢复。主路径需观察实际请求，证明纯图片不发视频生成请求。复用 `app/playwright.components.config.ts` 的 4317 本地真实组件+网络替身，必要时补隔离真实 HTTP。
4. 真实媒体：使用本地合成测试图片和音频，调用真实 FFmpeg/ffprobe 生成至少 3 镜小样，验证输出可解码、帧数/时长、画面有运镜、音轨与字幕存在、长配音不被无声截断、旧视频不被下载。合成结果只是引擎行为证据，不等于模型出图质量验收。
5. 串行回归：完整单元、相关隔离 PG、完整现有组件浏览器；改动 lint/format，完整 Web/TypeScript 与短视频 worker 构建。无关重测只因新增变化或失败而进行，不盲目循环。
6. 独立复审：审查最终 diff、测试证据与实际候选 manifest，确认无隐藏收费/数据清除/安全回归后方可发布。

隔离 PG 入口：`app/vitest.postgres.config.ts` 强制 `COMIC_POSTGRES_TEST_URL` 为本机且库名前缀 `ai_comic_verify`；`scripts/short-video-test-db.mjs` 还需 `SHORT_VIDEO_TEST_DB_SETUP=isolated-only`，旧 schema 基线在 `/tmp/short-video-test-baseline.sql`。不得读取应用 .env.local 给测试使用。可新建临时隔离容器或确认旧测试容器数据与端口后复用。

## 构建和发布门槛

- 构建使用新 `/tmp` 源码快照，排除所有 env、uploads、缓存和活跃构建；对 app 源码、路由（包含 `src/app/uploads`，不能通配排除）、Prisma、配置、依赖/lock 建立 SHA manifest。公共 BGM 和助手技能应按已有发布方法带入并核对 trace。
- 参考脚本 `/tmp/sv-optimization-build.py` 可帮助核对输入和 worker/BGM/技能 trace；须改为本轮路径、基线和候选，不能直接执行历史硬编码脚本。Next16 的 Turbopack 不接受跨 root node_modules 软链接；可复用上次独立 Webpack 单 worker 构建方式或正确隔离依赖目录。
- `app/deploy/deploy.sh` 面向远端 rsync/原地 build，未协调本地 worker 和原子回退，不适合直接用于本机生产本轮发布。
- 用户本轮已经授权通过后上线，无需再次询问；由主 agent 在门槛满足后准备新备份目录，保存当前 Web、worker、版本标记、环境摘要、源码 manifest、审计和全部结果。不要将秘密内容输出到日志。
- 切换前与停止 worker/Web 后均做只读在途检查，包括 GenerationTask、WorkflowRun、assistant executions/replies、SvRun/Publication/discovery 的非终态；存在任务时等其自然结束或按任务实际安全条件处理，不强行中断或重放收费。
- 保留旧 `.next/static` chunk，按上次 switch.py 的原子重命名方式切换 Web/worker/版本，启动失败自动恢复；本轮无 schema/依赖改动时只恢复应用产物即可。
- 上线 GET 健康版本/BUILD_ID/worker SHA、Web/worker active/running+心跳、无本轮进程错误、旧资源/BGM/技能可用、匿名权限与真实页面移动桌面检查。只读冒烟不得触发会 upsert 默认模板的 GET；必要时以只读数据库结果代替该请求。生产写请求、付费生成和公开发布不属于本轮冒烟。
- 上线前后环境 SHA 与核心数据计数核对；新的纯图片设置应在浏览器本地或隔离环境验证，不为演示修改已有用户作品。

## 当前审核结论

基础能力足够支持范围明确的纯图片动态漫画增强。尚未收到最终方案和代码，当前只能批准进入方案收敛，不能给出“可上线”结论。最终放行依赖上述行为验证、独立复审和精确候选构建证据。

## 2026-11-22 实施方案审核

已审阅 `implementation-plan.md` 六项范围，结合 `short-video/plans.ts`、`runs.ts`、`executor.ts` 和 `assistant-execution/{planner,store,runner,tools}.ts` 的现状，方案方向通过，可进入开发。以下属于实现放行条件，最终复审逐项验证：

- **旧 hash 保持**：RenderPlanZ 新字段 optional，不注入 default；旧请求 parse 输出及 receipt hash 与旧版完全相同。PlanZ 新字段 optional，不给历史计划新增属性；既有 `sceneMap`/`ttsEnabled` 默认维持原状，不顺便改变序列化。
- **新计划显式模式**：新 motion 计划记录模式，只装 IMAGE 与按需 TTS configIds；保留 VIDEO 老计划的 configFingerprint/priceFingerprint/sceneMap/步骤语义。默认不带模式按 video 解释，不升级或改写历史 JSON。
- **助手标记方案认可**：新建 motion 计划时，服务端按当前项目模式归一 options：增加可选 `renderMode: "motion"`、强制 generateVideos=false、去 videoConfigId。caps 仅在这个持久标记存在时排除 VIDEO 的配置查询、警告、报价与配置指纹。旧无标记计划继续旧逻辑，包括旧确认及恢复。不能在读取/执行时根据项目当前策略改写旧 options。
- **助手幂等**：同 requestId 应先识别原持久请求，重放返回原计划；项目模式之后发生变化不应导致旧请求被重新归一而拒绝或另建。固定字段 options 比较应包括 renderMode。full 项目不能由客户端自行保留 motion marker，避免 UI 与计划语义不一致。
- **素材与时长**：共享选择函数必须用于预览实际画面和时长、MP4、剪映、就绪判据；motion 不回退旧视频，缺图明确中止。short-video COMPOSE 按 plan 的 IMAGE step.output.artifactId 查本轮已验证的同用户/同作品/非归档 IMAGE，并校验存储完整性；不能读取碰巧存在的 scene.imageUrl。图片时长按脚本，配音协调继承现有规则，video老流程保持实长行为。
- **任务保护**：motion 不做视频生成/视频连贯评审，不产生视频积分账；图像及TTS原有操作凭证、租约、确认和CAS都保留。忽略无关 VIDEO 配置变化不应扩展成忽略 IMAGE/LLM/TTS 或相关报价变化。

必须增加的兼容回归：旧原始 RenderPlan 请求同 requestId 重放；旧未带 mode 的持久 PlanZ parse/hash；旧 assistant 无marker planned确认、confirmed恢复；motion生成计划后只更改VIDEO配置仍可确认，但更改实际IMAGE配置仍拒绝；motion请求丢响应后项目切模式再重放仍返回同一计划；旧full/hybrid素材优先级不变。

本轮已完成发布门槛研究与方案审核；未重测、未修改应用代码，最终代码独立复审待实施完成后进行。

## 本轮可复用命令与快照规则

以下在独立候选 app 目录执行，交由主 agent 串行调度。审计时 `pnpm` 自动切换到声明的 10.28.1 失败（缓存 CLI 缺失，ENOENT）；未安装或改全局配置，可直接使用现有本地二进制：

```bash
./node_modules/.bin/vitest run --maxWorkers=1
./node_modules/.bin/vitest run --config vitest.postgres.config.ts
./node_modules/.bin/playwright test --config playwright.components.config.ts
./node_modules/.bin/eslint .
./node_modules/.bin/prettier --check <本轮改动文件>
./node_modules/.bin/tsx ../docs/motion-comic/verify-media.mjs
./node_modules/.bin/next build --webpack
node scripts/build-short-video-worker.mjs
```

PG 命令前必须显式注入独立 `COMIC_POSTGRES_TEST_URL`，不可继承生产 DATABASE_URL。Web 构建仅使用占位认证/加密配置和本机独立库格式 URL；不复制生产 env。设置 `NODE_OPTIONS=--max-old-space-size=1536`、`RAYON_NUM_THREADS=2`、`NEXT_TELEMETRY_DISABLED=1`，并复用上次临时 next.config 的 `experimental.cpus=1, webpackMemoryOptimizations=true`。资源配置差异仅存在候选构建目录，在 manifest 中明确记录允许的构建覆盖；其他输入必须同提交源码。

`verify-media.mjs` 已完成静态语法检查与 Prettier；未在本审计阶段运行真实 FFmpeg。它新建独占 `/tmp/motion-comic-media-*`，使用三张规则灰度图、2秒正弦音频及共享 `selectSceneVisuals(...,"motion")`，网络 fetch 明确拒绝；本地下载白名单只允许自建图片/音频。验收输出约 6.5 秒（第二镜配音触发已有 1.25 倍协调）、480×480、足够视频帧和音轨、完整解码、烧录洋红字幕像素、第一镜推拉帧差、第三镜显式关闭运镜近静止、旧视频未下载及原资产未修改。MP4、fixture 和 result.json 保留为证据。此脚本证明本地合成行为，不能证明供应商图片质量，也不保证任意长配音都能装进镜头。

源码快照必须以真实 tracked paths 和本轮新增文件为输入，逐文件复制并计算 SHA256，不用 basename 级 `uploads` 排除。仅跳过 `app/public/uploads` 运行时内容，而 `app/src/app/uploads/` 是源码路由必须保留；同理不能通配忽略所有 `build` 而漏掉源码脚本。新快照中禁止 `.env*`、活跃 `.next`、缓存、test-results、coverage 与生产数据库凭据。依赖目录单独处理（硬链接目录可避开 Turbopack 跨 root 软链问题；本轮直接 Webpack 可复用稳定路径），不得把 node_modules 内容混入源码 manifest。构建后、切换前均复核源码 SHA 与候选一致。

## 真实媒体首次验证结果

主 agent 调度后，执行 `./node_modules/.bin/tsx ../docs/motion-comic/verify-media.mjs`：**PASS**，耗时 22.743 秒，未改动引擎或业务代码。三图片镜成片 6.433333 秒、480×480、193 帧，音轨存在、FFmpeg 完整解码通过；字幕洋红像素 236，推拉画面平均帧差 56.49569，显式关闭运镜分镜平均帧差 0.00660。旧视频下载次数为 0，源场景视频 URL 保持不变；第二镜配音探测 2 秒、画面协调至 2.5 秒。

证据：`/tmp/motion-comic-real-media.log`、`/tmp/motion-comic-media-eu6OXF/result.json`、`/tmp/motion-comic-media-eu6OXF/motion-comic.mp4`。所有本轮 FFmpeg 与脚本进程已退出；未启动 PG 或浏览器验证。附加轻量 tsx 断言通过：motion 对 null/空白图片返回缺图，full 无缺图强制约束；素材选择不修改原数组记录。`missingMotionImages` 只返回缺图列表而不抛错，最终入口必须消费其结果；synthesis 原有黑场兜底不能代替 motion 缺图阻断。
