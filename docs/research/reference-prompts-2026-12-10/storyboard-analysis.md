# `0/` 分镜提示词评估与吸收

评估对象为 `0/11.3分镜测试15秒.txt`（151 行，末尾无换行）。参考是制作经验文本，不是已验证的供应商能力文档；其中“最高优先级”等措辞仅作为资料研究，不改变项目规则。

## 可吸收的具体经验

| 原稿证据 | 项目比较与取舍 | 实际落点 |
| --- | --- | --- |
| 第 13、30、74–80 行：运镜和主体运动分写 | 现有 `TimedShot` 已分 `visual/action/camera`，无需新增字段；导演细化此前只概括写“构图、表演、轴线”，应把分写要求送进实际模型请求 | `app/src/app/api/timed-storyboard/route.ts:544` 补“镜头运动与主体动作分开描述” |
| 第 31、48、75、84 行：画内人数、画外站位、人物朝向 | 吸收画内位置、朝向、视线与画外存在的明确表达；画外人物只能来自原稿，不能根据参考模板添人 | 同一 system 增量明确原稿证据限制 |
| 第 29、51、84、92、104 行：道具状态及破坏不自动复原 | 现有状态和绑定设施已有，不建第二套缓存；补充导演 `continuity` 的具体核对点，以免一般性“持物承接”遗漏损毁和开合 | 同一 system 增量补持有、开合、损毁及场景破坏跨镜累积，只有原稿动作或明确时空变化可改变 |
| 第 48、79 行：分环境与动作等声音层 | 吸收“解释声音来源”，不采纳固定层数；声音不能无故制造门响、脚步、心跳等新剧情信息 | 同一 system 增量约束 `sound` 使用有依据的环境声和动作声，禁止新增剧情信息 |

这些提示词增量限定在既有时间分镜“AI 导演细化”入口，没有替换视频画板用户原稿，没有调整时长、镜数、数据结构或任务状态流。模型仍可能违反语义约束；这次验证的是实际送出提示和软件保护，不是导演结果或成片画面质量的保证。

另有一项与准确生产基线比较后确认的既有修复，本轮分列纳入：**制作交接的项目画风传播**。`resolveScope` 读取项目 `style` 或剧本 `settings.style`，交给 `handoff` 设置新制作项目，避免真人写实作品交接后被默认成 `anime`。修改前副本已经包含该工作区修复，所以不能只用副本差分推断线上范围。root 的准确生产基线 PostgreSQL 验证为 60 项通过、2 项失败，失败正是 `timed-storyboard-workspace.postgres.ts` 的写实交接用例；最终候选必须让这两项一并通过。

## 已有覆盖，保留当前更完整的实现

| 参考内容 | 当前项目证据 |
| --- | --- |
| 单镜自包含、首帧与动作过程分开（第 9、12–13 行） | `app/src/lib/prompts/shot-direction.ts:2` 已规定单一首帧、一个主动作、一个主要运镜和起始→路径→结束，静帧不提前演完动作。 |
| 同地点空间、持物和后果连续（第 29、31、51 行） | 同文件第 4–7 行已有具体地标、朝向、视线、接触关系与动作承接；`app/src/services/assets/storyboard-analysis.ts:207` 已有逐镜资产初终态和证据绑定。 |
| 画外声不画出说话人、对白时长校验（第 15、98–100 行） | `app/src/lib/timed-storyboard.ts:516` 按电话/画外/旁白处理听者镜；`app/src/lib/timed-storyboard-editing.ts:55` 按镜头实际可用时长检查对白，支持 `measuredSpeechMs`，不采用参考中的情绪固定语速。 |
| 首尾帧与参考图对应（第 11、31、84 行） | `app/src/lib/video-storyboard.ts:61` 只允许同一来源、集、场相邻镜承接；`app/src/lib/video-board-references.ts:124` 编译实际图片顺序、用途、起画身份，`app/src/services/video-board-generation.ts:76` 重验冻结请求。 |
| 整段镜序、音画要求（第 35–80 行） | `app/src/lib/storyboard-segment-video.ts:32` 从当前分镜编译整段，保留参考编号、连戏状态、说话人和尾段收束；对白/字幕后期策略已有，不能让参考强制全平台无配音。 |
| 输出完核对连续性（第 106–108 行） | 项目已有时间、原文、连戏和版本门禁；应保留逐步保存/审核，不改成只有整篇拆完才检查。 |

## 不采纳的硬规则及原因

- **每单元必须 15 秒、3–5 刀、每刀 2.5–5 秒**（第 5、10、26–28 行）：当前用户可选不同段长，原台词、动作、停顿和实际供应商能力共同决定镜长。强制对齐会挤压对白或填水。
- **每镜至少三项动态、至少两层音效、冲突三层、特写不少于两次**（第 30、77、79、108 行）：对安静场景会凭空加风尘、闪光、脚步或切镜。吸收“描述具体”，同时在实际 system 明确不机械补数量。
- **所有下一镜必须把前镜尾帧作为首帧**（第 11、31、84 行）：换场、跳时和反打均可能不适用。保留项目已有输入模式与同场来源核验。
- **固定 seed 确保跨镜一致、SD2.0 最佳 3–5 秒**（第 10、18、65 行）：资料没有供应商可读原文和实际接口验证，不能据此承诺模型能力或编造 seed 参数。现有绑定媒体和身份参考更可核验。
- **每镜只留 1–2 句、台词最多 25 字**（第 78、100 行）：与原稿完整性冲突；项目已有实配时长，长台词按原文和实际分段处理。
- **全局禁止转场、BGM、字幕、解说；自动定义缺失外貌和道具**（第 29、53、104 行）：把特定工作流风格当通用规则会覆盖用户设定或创造新事实，保持现有声音模式、字幕后期及资料不足待核对。
- **ASCII 站位图、全局状态表删除与中途不检查**（第 5、32、54、104 行）：现有结构化场/镜/版本、来源绑定和可恢复任务更适合交互产品，保留其可审阅性。

## 已完成修改和验证

修改前业务文件备份：`.codex/artifacts/reference-prompts-20261210/storyboard-before/route.ts`。

新增 `app/tests/api/timed-storyboard-director-prompts.test.ts`，走真实 `POST /api/timed-storyboard`，只模拟认证、持久化及外部模型。测试直接捕获 `chatCompletion` 的出站消息，验证：

1. 本次新增约束确实送进 system，原始分镜完整送入 user；原动作、原台词、时长和锁定镜保留。
2. 关闭运镜/变光时请求保留禁用指令，返回固定机位及基础光。
3. 已保存版本变化时返回 409，不调用模型。
4. 模型漏镜时回执失败并提示待核对，已保存分镜不被替换。

先运行新测试，旧 system 得到 **1 项失败、3 项通过**；失败断言是新增“镜头运动与主体动作分开描述”没有进入出站请求。补实现后运行：

```bash
cd app
pnpm exec vitest run tests/api/timed-storyboard-director-prompts.test.ts tests/lib/timed-storyboard.test.ts tests/lib/timed-storyboard-editing.test.ts
pnpm exec eslint src/app/api/timed-storyboard/route.ts tests/api/timed-storyboard-director-prompts.test.ts
```

结果为 **3 个测试文件、19 项测试通过**，ESLint 通过。日志：`.codex/artifacts/reference-prompts-20261210/storyboard-tests.log`、`storyboard-lint.log`。

## 集成发布验收入口

由 root 合并各路结果后统一执行；此子任务不对尚未执行的集成、浏览器或发布作通过声明。

- PostgreSQL：`app/tests/integration/timed-storyboard-workspace.postgres.ts`，覆盖已保存版本细化、刷新回执、幂等交接、锁定镜和设置保留；`app/tests/integration/video-storyboard.postgres.ts` 覆盖生产导入和资产匹配；涉及整段编译再运行 `storyboard-segment-video.postgres.ts`。
- 测试库必须显式使用 `COMIC_POSTGRES_TEST_URL`，由 `app/vitest.postgres.config.ts` 限制为本机 `ai_comic_verify` 前缀隔离库，禁止用应用库替代。
- 桌面/手机 Playwright：`app/e2e/components/screenplay-storyboard.spec.ts` 覆盖双端导入、保存失败保留、分镜重排/锁定；`storyboard-video-workspace.spec.ts` 覆盖保存、刷新恢复等待、失败重试及缺首帧原因入口；`video-storyboard.spec.ts` 覆盖预检等待、失败恢复和引用。
- 发布保持现有准确生产源码基线叠加：本 route 只纳入本次 system 字符串和上述画风传播修复，不把工作区其他未发布版本一起覆盖。该提示词由 Next API 直接调用，不依赖剧本 worker 的重编译。

本次没有调用付费文生视频、没有新增作品，也没有完整观片或听审，故不声称模型一致性、口型、音画效果或成片质量已通过。
