# 纯图片动态漫画独立代码复审

时间：2026-11-22 UTC。独立审查者 review_release。审查范围为本轮 git diff 与新增 scene-visuals、相关行为/集成/浏览器测试；不修改业务实现。真实媒体验证先前已由主 agent 单独调度完成。

## 审查结论

**当前实现未发现阻断级问题，可进入完整验证及候选构建。** 这不是最终生产放行：单元/PG/浏览器/类型/lint、精确候选构建和发布前在途审计仍由主 agent 汇总。

## 已核查的关键路径

1. `AssistantExecutionOptionsZ.renderMode` 为 optional literal，无默认值，旧无 marker 的 options 解析保持原序列化。新建计划在服务端按 Project.generationParams 派生 marker；客户端在 full 项目伪造 marker 会被剔除，motion 项目强制 generateVideos=false 并删除 videoConfigId。
2. `createAssistantExecution` 先在 requestId advisory lock 内查原任务，重放比较原 requestedOptions（历史输入缺该字段时回退 previous.options），比较项包含 renderMode，找到原任务后不重新读取模型或创建计划。因此项目后来切换模式、模型失效都不会让同请求重放另建任务。新请求把原始请求与实际执行 options 分开持久化，既有快照不改写。
3. 旧无 marker 的能力查询路径、视频警告/报价、configFingerprint 的 JSON 结构与 assetHash 路径保持原样；motion 标记下不读取/校验 VIDEO 配置、不读取视频 tier、不报价、不报告缺视频配置、不构建 links/video 步骤。图片、LLM、实际图像/地点价格仍进入确认指纹。
4. 按审核建议，服务端新增计划在事务中对 Project 行 FOR SHARE 锁定，再读模式并构建计划，避免用户恰好切换模式时 marker 与项目快照不一致。该锁仅在新建计划分支，不阻碍纯幂等读取原任务。
5. short-video 请求及 PlanZ 的 renderMode 均 optional，未给历史计划注入默认 mode，旧请求/计划 hash 保持；无 mode 按原 video 路径执行。motion configIds 仅 IMAGE/可选 TTS，无 VIDEO 步骤/价格，估时使用脚本时长；旧视频估时仍走供应商能力分段。
6. COMPOSE 不信任 Scene 当前 URL，读取本轮步骤的 artifactId，并校验 step COMPLETED、当前 userId/videoId/runId/operationKey、IMAGE/VIDEO/AUDIO 类型、verifiedAt、非归档，再通过现有 materializeArtifact 核对真实存储。IMAGE/TTS/VIDEO 原生成路径已持久化这些凭证，新增限制与原资产格式兼容。
7. 共享 selectSceneVisuals 仅构造读取视图、motion去掉 videoUrl，不改保存资产；预览和 computeDurations 使用该视图，旧视频实测时长不会污染图片镜。MP4/剪映在选材前检查 missingMotionImages，缺图明确400而非静默丢镜/回退视频。full/hybrid维持视频优先。就绪计数的空白图片边界已反馈并修正为 trim 判断。
8. 旧 workflow 路由按项目策略在加载配置前排除 VIDEO；引擎及媒体步骤也有 motion 防线，并跳过视频连贯评审。图像和可选 TTS 仍沿原账本/任务路径，不新增schema、依赖或生成服务。
9. UI 新计划读取项目模式，已有 planned 助手按持久快照展示，不能静默升级旧计划；短视频计划摘要按 plan.renderMode 显示，不跟随未提交表单模式。产品说明明确图片/配音仍可能收费、连续分镜不保证人物自然连续动作。

## 发现及处理

| 发现                                           | 级别         | 处理/状态                                      |
| ---------------------------------------------- | ------------ | ---------------------------------------------- |
| 只跳过视频生成仍会选旧视频                     | 初期阻断风险 | 已用共享选材贯穿预览/MP4/剪映/就绪；保留原视频 |
| 新 mode 默认值可能破坏旧 hash                  | 初期阻断风险 | 请求/PlanZ均optional；有旧hash回归             |
| 助手按当前项目即时改能力会改变旧指纹           | 初期阻断风险 | 新计划持久marker，旧无marker路径保留           |
| 新计划模式读取与项目快照竞态                   | 改进项       | 已加入Project FOR SHARE锁                      |
| 空白图片被计为可导出                           | 边界改进     | 就绪计数已trim；导出guard原已trim              |
| 浏览器fixture脚本10秒不满足真实ScriptZ最低15秒 | 测试真实性   | 已修为合法15秒单镜fixture；独立补读确认        |

## 测试审查与实测边界

现有新增测试覆盖 request/PlanZ legacy hash、视频报价隔离、无视频配置的旧workflow入口、图片选择与旧时长、缺图400、助手 marker/重放/伪造、无marker确认执行、motion计划实际图像合成/有无TTS/恢复/幂等、不同用户/作品/run/类型/未验证/归档artifact拒绝。PG测试中的模型/语音请求使用替身，真实PG事务、积分账、存储与FFmpeg合成保留。独立真实媒体脚本已通过并留证，详见 review-release-plan.md。

待汇总验证不能以代码审查替代：全部相关与完整回归、核心逻辑定向覆盖率、真实PG运行结果、移动/桌面浏览器截图、全类型与候选构建。任意长配音的现有1.25倍协调上限未被本轮修改；不能宣称已经实现无上限对白适配。人物连续动画、逐帧一致性、自动口型不在本轮交付。

## 补充复审与发布工具准备

最后补查 review-report 纯函数/API及对应回归：motion 使用图片视图，不再因缺视频降低完整性，也不会提示视频尾帧衔接；缺图含空白仍为 bad，full/hybrid 保留原提示。PipelineProgress 已传递策略并提示需补齐图片，旧视频计数不再误导 motion；浏览器脚本 fixture 已修为合法15秒单镜。

原有横移方向差异已修复并独立补查：FFmpeg 的 panLeft 采样窗从右向左，画面内容相应向右；CSS 同名关键帧现由负 translateX 移至正 translateX，panRight 反向，预览与导出方向一致。平移幅度仍限制在放大后的裁剪余量内。新增单元断言核对两组关键帧符号与余量；真实浏览器在起点、中点、终点核对画面覆盖，并读取 DOMMatrix.m41 验证实际平移方向，测试不是仅检查枚举名。主 agent 报告定向单元5/5通过；已读取 `/tmp/motion-comic-browser-final.log`，最后方向/预览浏览器4/4通过。该小修独立放行，无新阻断。

本轮参数化发布工具已准备在 `/tmp/motion-comic-release-tools/`，包含 audit.mjs、switch.py、rollback.py、smoke.mjs、README.md，JS `node --check` 与 Python AST 检查通过，未执行任何生产审计、切换、冒烟或回退。路径使用 MOTION_RELEASE_DIR/MOTION_BUILD_DIR，无历史sv-simple指针；隔离next.config覆盖仅允许显式 build-overrides.json 原始/候选SHA及原因，其他输入严格匹配manifest。由主 agent 独立复核并执行。

## 最终小修放行

只读补查最终 preview-impact-css.ts、motion-comic-pan.test.ts 及 motion-comic.spec.ts 的方向和覆盖断言后，代码层面最终放行。已读取完整浏览器 `/tmp/motion-browser-all.log` 的97/97、隔离PG `/tmp/motion-postgres.log` 的7文件111/111结果。方向修复后的定向浏览器4/4另有独立日志，不能将之前97项说成方向修复后重新全量。最终全单元覆盖率及独立Web/worker构建仍由主 agent执行和汇总，未在本次重复启动。发布工具保持冻结，未改应用或工具。

## 候选构建与输入独立核查

候选 `/tmp/motion-comic-build-9zq3_bk8` 的1086个 manifest 输入逐一核对通过：工作区原始SHA与记录一致，候选SHA仅 `app/next.config.ts` 按显式 sourceSha256/buildSha256/reason 白名单覆盖，其他输入完全一致。21个BGM均补入manifest并逐SHA一致；补入的是公共运行时素材，未改变已编译源代码。Prisma/schema、package与lock对线上549ab2e无差异；候选app无.env文件。

助手消息路由NFT实测候选和当前线上均为29个技能路径，保留 `.claude`/`.agents` 来源后逐路径集合完全相同、无缺失或新增；此前历史文档58不是本轮单路由门槛。构建日志核对：第二轮Web编译67秒、完整TypeScript59秒、单worker生成70/70页、worker构建成功。第一轮1280MiB Node堆在TS阶段OOM的失败日志独立保留，不混记为通过。

应用提交 `dfc4b3a1295e9b2dd0704c3511379fc482a013e9`，候选BUILD_ID `NMsJkSTNLbBhRMN8-jQuq`，worker SHA256 `53962696c607d4cb97e18b1d111604db6111f7a6e5426a605a337fce28afcb80`。release/tools中的四个脚本与先前冻结版本逐字节相同；source-manifest/override形状与switch校验兼容，没有放宽源SHA。release元数据门禁文件由主agent写入后还需核对其值，switch会在停机前强制验证。此次仅只读核查候选与日志，不重测、不部署、不改应用或工具。

release gate落盘后已最终核对通过：build-verification必填布尔门禁、短commit与完整application-commit/HEAD、release及候选manifest字节、override内容、workerSHA/BUILD_ID、原envSHA/版本标记均一致；app工作区干净、候选无env、无历史switch结果或备份目录冲突。参数化switch兼容且仍严格核对每个原始源码SHA。独立审核放行由主agent执行已授权发布；审查者没有执行切换或重测试。

## 停机状态守卫修复复审

首次switch在停机后严格inactive审计失败，尚未rename任何.next；自动恢复旧549ab2e，两服务重新active/running，候选完整，attempt1日志/脚本/结果已保存在release/attempts。主agent结合systemd日志确认Next wrapper正常TERM后返回143，使已无进程的Web unit处于failed状态。

独立复审修正后的实际脚本与attempt1逐行diff：仅在两次stop之后新增两个指定unit的MainPID/ControlPID全部为0断言，再reset-failed这两个unit，然后继续原严格inactive与只读数据库在途检查。不会修改unit文件/退出码策略，不清理仍运行进程，不放宽源码SHA或数据库守卫。此前一次写入遗漏已被独立读取拦截；实际落盘后/tmp与release/tools脚本逐字节相同、AST通过、候选与重试前置状态完整，审核放行主agent重试。审查者未执行部署。
