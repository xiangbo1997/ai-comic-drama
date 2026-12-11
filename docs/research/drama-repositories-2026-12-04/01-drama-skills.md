# 01｜zenstory-ai/drama-skills：最值得提取的是创作合同与质量评测

研究日期：2026-12-04。固定版本：`028d8698c5ce18d66dba4d6e975fa82fb294869e`，提交时间 `2026-12-01T18:14:15+08:00`。仓库地址：https://github.com/zenstory-ai/drama-skills 。本报告基于该版本源码与文档静态核对；没有启动 Dashboard、运行测试、生成媒体、调用供应商或完整观看示例成片。文中的“已实现”仅指存在可定位实现，不等于运行成功、已商用或成片质量达标。

## 1. 结论

它不是只有提示词的 skill 集合：有十二个阶段技能、Python 文件工作流、本地浏览创作台、生成任务适配器、FFmpeg 剪辑及可选 Remotion 字幕/画面文字层。其主要价值在“把编剧意图逐级交接到镜头和成片，并明确哪些事情机器能检查、哪些必须审稿”。咱们已有更适合多用户服务的数据库、资产版本、任务租约、预算和供应商体系，建议提取合同、评测题面、审查方法与技术测量算法，保留现有服务架构。

优先级：**P0 跨阶段来源覆盖及状态合同、成片测量与独立复核分离；P1 多题材盲评与审稿定位；P2 离线交接包和创作者阶段导航**。不建议把其文件系统、local Dashboard 和整套付费确认命令嵌入现有 Web。

## 2. 许可证与复用方式

固定版本根 `LICENSE` 为 **MIT License**，精确权利人文本是 `Copyright (c) 2026 drama-skills contributors`。关键条件原文：`The above copyright notice and this permission notice shall be included in all copies or substantial portions of the Software.`；并有 `THE SOFTWARE IS PROVIDED "AS IS"` 免责条款。商业使用、修改与再分发由许可证允许，但直接引入脚本、提示词或大段参考文本须保留版权及许可声明。证据：[LICENSE:1-21](https://github.com/zenstory-ai/drama-skills/blob/028d8698c5ce18d66dba4d6e975fa82fb294869e/LICENSE#L1-L21)。

MIT 不能自动证明示例改编原著、人物名称、供应商模型、参考媒体和字体都取得可商业分发授权。参考原著样本宜只借其“题面和评价方法”，实际产品评测先换成自有或授权文本；不直接把示例长篇内容随产品发布。没有对全部第三方素材完成权属核验。

## 3. 架构与真实工作流

| 层 | 主要目录/实现 | 实际作用与边界 |
| --- | --- | --- |
| 创作路由 | `skills/short-drama/SKILL.md` | 项目配置、阶段切入、Lookdev、Dashboard 与导出；不是后台自动创作服务 |
| 开发与原著 | `short-drama-develop`、`short-drama-novel-analyze`、`short-drama-breakdown` | 创意开发、原著分集映射、对标拆解；分析质量仍依赖执行 skill 的模型 |
| 剧本与视觉 | `short-drama-write`、`short-drama-assets` | 单集剧本、角色/地点/造型/道具/声线文字设定 |
| 分镜与提示词 | `short-drama-storyboard`、`short-drama-image-prompts`、`short-drama-video-prompts` | 静态首尾帧与动态演出分离，来源、设定与参考用途显式化 |
| 模型执行 | `short-drama-produce/scripts/production_tool.py`、`provider_adapters.py` | 任务预览、输入指纹、确认回执、适配器执行、异步结果回收 |
| 剪辑渲染 | `short-drama-edit/scripts/edit_tool.py`、`assets/remotion` | 片段、静帧运镜、声音/字幕/画面文字、合成及技术测量 |
| 审查 | `short-drama-review` | 角色分离的审查方法与报告格式；不能据目录存在认定其自动独立运行 |
| 工作台 | `short-drama/scripts/dashboard_server.py`、`creator_views.py`、`assets/dashboard` | 本地 loopback HTTP、原文编辑、阶段视图；不等于 SaaS 租户系统 |
| 回归素材 | `tests/`、`evaluations/`、`.github/workflows/ci.yml` | 单元/HTTP/浏览器等检查配置及跨题材文本盲评材料；本次未重跑 |

路由依据：[skills/short-drama/SKILL.md:17-40](https://github.com/zenstory-ai/drama-skills/blob/028d8698c5ce18d66dba4d6e975fa82fb294869e/skills/short-drama/SKILL.md#L17-L40)。十二个技能以仓库实际 `skills/` 目录为准，不把 `maintainers/` 下的维护技能算进创作阶段。

主链为：输入/开发 → 剧本 → 视觉设定 → 分镜 → 图片/视频提示词 → 模型执行 → 剪辑 → 审查 → 交接导出。当前“creator-first”版本以每集五份核心 Markdown 为创作事实来源：`剧本.md`、`视觉设定.md`、`分镜.md`、`图片提示词.md`、`视频提示词.md`。后期另有剪辑单；运行回执在内部目录。仓库还保留早期 JSONL evaluation/reference-run 文件，不能误读为当前创作者必须维护两套事实来源。[skills/short-drama/SKILL.md:11-13](https://github.com/zenstory-ai/drama-skills/blob/028d8698c5ce18d66dba4d6e975fa82fb294869e/skills/short-drama/SKILL.md#L11-L13)、[skills/short-drama/scripts/project_tool.py:1-9](https://github.com/zenstory-ai/drama-skills/blob/028d8698c5ce18d66dba4d6e975fa82fb294869e/skills/short-drama/scripts/project_tool.py#L1-L9)、[DESIGN.md:126-159](https://github.com/zenstory-ai/drama-skills/blob/028d8698c5ce18d66dba4d6e975fa82fb294869e/DESIGN.md#L126-L159)。

## 4. 值得深入借鉴的实现

### 4.1 结构不变量、语义不变量、创作建议分层

skill 把引用悬空、路径越界、时长算术、必要字段与付费确认作为机械检查；对白能否自然演完、空间是否成立、因果是否保留交审稿，不用关键词扫描伪装语义理解。`creator_markdown_check.py` 的实现会核对每镜 source 场次、时长与视频提示词一致性、图片条目引用、出场设定、首尾帧正文以及未覆盖场次；输出错误与警告分别处理。[skills/short-drama/scripts/creator_markdown_check.py:2881-2972](https://github.com/zenstory-ai/drama-skills/blob/028d8698c5ce18d66dba4d6e975fa82fb294869e/skills/short-drama/scripts/creator_markdown_check.py#L2881-L2972)、[skills/short-drama/scripts/creator_markdown_check.py:3025-3048](https://github.com/zenstory-ai/drama-skills/blob/028d8698c5ce18d66dba4d6e975fa82fb294869e/skills/short-drama/scripts/creator_markdown_check.py#L3025-L3048)。

这对咱们的直接价值是：**已经确定的安全/来源合同继续强校验；不可靠的“某种拍法一定更好”不做统一硬门禁**。本项目的口播估计已有安全边界，不能简单照搬“所有语速都是 warning”放松既有质量要求。涉及实际音频时长、字幕截断、缺失物理演示等已知缺陷，仍必须阻止交付。

### 4.2 从“镜头有文字”升级为“镜头有来源、起止状态和知情时机”

分镜规则不是只要求景别和运镜：SHT-01 场次覆盖、SHT-06 静态帧不写动作序列、SHT-10 首尾状态不抢跑、SHT-12 控制揭晓时机、SHT-14 运动物件归属和轨迹、SHT-20 镜号稳定、CON-01 前镜终态接后镜起态。证据：[skills/short-drama-storyboard/references/stage-contract.md:11-41](https://github.com/zenstory-ai/drama-skills/blob/028d8698c5ce18d66dba4d6e975fa82fb294869e/skills/short-drama-storyboard/references/stage-contract.md#L11-L41)。

其额外区分 `人物` 与 `造型`，把连戏锁限定到实际入画范围：眼部/手部特写没必要重复整身服装；已用主体/造型参考或首帧锁定时，动态提示词可以聚焦动作。锁词语法可机械查，正文是否正确保留及是否获豁免由语义审核。证据：[skills/short-drama-assets/references/continuity-and-locks.md:29-47](https://github.com/zenstory-ai/drama-skills/blob/028d8698c5ce18d66dba4d6e975fa82fb294869e/skills/short-drama-assets/references/continuity-and-locks.md#L29-L47)。这能减少咱们多资产提示词堆叠和静态/动态职责混淆，但“保留同一句话”并不能保证模型实际画对。

### 4.3 审稿必须有证据、影响、局部修改范围

独立 reviewer 优先；自检必须标明。每条问题单含 `位置 / 证据 / 影响 / 修改要求 / 规则`，支持 Blocker、Major、Minor、Note。保留强钩子和亮点，复审聚焦本次修订，避免模型反复整集重写。未查看关键音画材料时应 provisional，不能 approve。证据：[skills/short-drama-review/SKILL.md:9-30](https://github.com/zenstory-ai/drama-skills/blob/028d8698c5ce18d66dba4d6e975fa82fb294869e/skills/short-drama-review/SKILL.md#L9-L30)、[skills/short-drama-review/SKILL.md:45-72](https://github.com/zenstory-ai/drama-skills/blob/028d8698c5ce18d66dba4d6e975fa82fb294869e/skills/short-drama-review/SKILL.md#L45-L72)。

**实现层次提醒**：这些是可执行 skill 的规范和 Dashboard 可解析报告合同，不能称为代码已经自动完成独立审查。咱们应把它映射到已有结构化 review 和 target revision/hash，避免只复制报告文字。

### 4.4 按条目指纹确认、不可变输入与远端结果回收

生产层实际执行时检查 active run、适配器能力、确认 fingerprint、确认码未消费、输出是否可覆盖；把确认输入复制到私有快照后才消费凭证。`collect_job` 按原供应商 task ID 回收结果，区别于重新提交付费任务。证据：[skills/short-drama-produce/scripts/production_tool.py:2743-2800](https://github.com/zenstory-ai/drama-skills/blob/028d8698c5ce18d66dba4d6e975fa82fb294869e/skills/short-drama-produce/scripts/production_tool.py#L2743-L2800)、[skills/short-drama-produce/scripts/production_tool.py:2930-2985](https://github.com/zenstory-ai/drama-skills/blob/028d8698c5ce18d66dba4d6e975fa82fb294869e/skills/short-drama-produce/scripts/production_tool.py#L2930-L2985)。

优势是避免“改别的镜头导致所有确认失效”和“断网就重付费”；但当前实现是本地文件锁和本地回执，不足以代替咱们数据库事务、租约 fencing、跨用户所有权与账单事务。所谓 collect 不额外扣费是该工具对本地提交门禁的设计，不能替所有供应商承诺查询/下载永远免费。模型规格须以本项目已核验配置为准，不照抄 skill 里随时间变化的模型版本/时长描述。

### 4.5 真正检查成片，但明确测量的边界

`render()` 要求 FFmpeg/ffprobe，按字幕/画面文字路线检查依赖，支持 FFmpeg 与 Remotion/外部 overlay。`verify()` 测最终 MP4 时长、画幅、fps、响度 LUFS、真峰 dBTP，观测分段色彩、切点帧变化与音量跳变；画内文字、台词转写完整性和边界帧人工核对明确保留“未测”。证据：[skills/short-drama-edit/scripts/edit_tool.py:2888-2941](https://github.com/zenstory-ai/drama-skills/blob/028d8698c5ce18d66dba4d6e975fa82fb294869e/skills/short-drama-edit/scripts/edit_tool.py#L2888-L2941)、[skills/short-drama-edit/scripts/edit_tool.py:4784-4898](https://github.com/zenstory-ai/drama-skills/blob/028d8698c5ce18d66dba4d6e975fa82fb294869e/skills/short-drama-edit/scripts/edit_tool.py#L4784-L4898)。

这与咱们质量优先原则吻合：需要从“任务成功”走到“编码文件上的可定位证据”。技术自检和画面抽查不能替代完整回听与真实观看理解；色彩/切点异常仅是复核线索，不能直接判叙事失败。

### 4.6 不用工作流完备性冒充文本质量

`evaluations/content-quality-rubric.md` 八维 100 分量表只评文本，要求 A/B 匿名、引用双方证据，明确“不按文件数、schema、提示词、文本长度加分”；另有16个跨题材固定题面与独立会话评审配置。证据：[evaluations/content-quality-rubric.md:1-32](https://github.com/zenstory-ai/drama-skills/blob/028d8698c5ce18d66dba4d6e975fa82fb294869e/evaluations/content-quality-rubric.md#L1-L32)、[evaluations/content-quality-config.json:1-26](https://github.com/zenstory-ai/drama-skills/blob/028d8698c5ce18d66dba4d6e975fa82fb294869e/evaluations/content-quality-config.json#L1-L26)。本次看到的是评价资产与配置，没有复现其胜率或证明评委独立、公平。

对咱们应采用“固定输入、候选随机编号、同样预算、逐维证据、分开看文本/分镜/成片”的回归；科普题面另核科学来源与演示保真，不能拿短剧量表替代物理事实审核。

### 4.7 导出完整性与质量资格分开

`build_creator_export()` 明确是当前文件的 handover snapshot，不断言审核通过或用户采用；manifest 和 sha256 校验只证明交接内容是否完整。`verify_export_directory()` 检查篡改与路径安全。证据：[skills/short-drama/scripts/project_tool.py:2210-2225](https://github.com/zenstory-ai/drama-skills/blob/028d8698c5ce18d66dba4d6e975fa82fb294869e/skills/short-drama/scripts/project_tool.py#L2210-L2225)、[skills/short-drama/scripts/project_tool.py:2808-2837](https://github.com/zenstory-ai/drama-skills/blob/028d8698c5ce18d66dba4d6e975fa82fb294869e/skills/short-drama/scripts/project_tool.py#L2808-L2837)。建议咱们区分“可下载草稿”和“可交付成片”，而不是把导出功能写成质量认证。

## 5. 与本项目的实际差距

本项目基线取本次未提交工作区，**不是当前生产部署清单**。`docs/motion-comic/README.md` 记录剧本撰写暂停、资产首版已实现但未上线；后续部署状态需独立核验。

| 本项目现有证据 | 已有能力 | 借鉴的增量 |
| --- | --- | --- |
| [app/src/services/drama-hook-review.ts:11-25](../../../app/src/services/drama-hook-review.ts)、[app/src/lib/drama-hook-review.ts:78-114](../../../app/src/lib/drama-hook-review.ts) | 五维独立文本审核、原镜号与原文证据、hash、口播预算 | 增补人物策略、台词区分度、跨题材契约；保持承诺兑现审核，不退回“喊叫就是钩子” |
| [app/src/services/agents/storyboard-table-agent.ts:26-39](../../../app/src/services/agents/storyboard-table-agent.ts) | 九宫格创作表，sourceSceneIndex 可选 | 增加完整来源 coverage；九格是概要视图，不能默认承接所有镜头的拍摄计划 |
| [app/src/lib/assets/contracts.ts:73-110](../../../app/src/lib/assets/contracts.ts) | 版本化状态、start/end state、关系、范围绑定 | 加知识揭晓边界、屏幕文字出现时机和镜头可见范围；不重建已有资产体系 |
| [app/src/lib/assets/contracts.ts:173-233](../../../app/src/lib/assets/contracts.ts) | 必需参考完整性、provider 能力和 DAG 检查 | 补 prompt 编译职责：静态身份/动态表演、参考用途及实际使用回执 |
| [app/src/lib/shot-timing.ts:20-24](../../../app/src/lib/shot-timing.ts) | 中/英文速率估算与镜长约束 | 允许按项目/角色保存校准值，同时保存估算置信与未计入素材；最终用实测配音校准 |
| [app/src/services/screenplay/worker.ts](../../../app/src/services/screenplay/worker.ts)、`generation.ts` | 开发中的耐久编剧、独立 review 与 revision | 使用新评测题面验证改 prompt 的收益；不因仓库存在就称编剧已上线 |
| [app/src/services/video-synthesis.ts](../../../app/src/services/video-synthesis.ts)、`docs/motion-comic/verify-media.mjs` | 合成与现有媒体验证工具 | 差分补响度/真峰、切点音量与帧异常线索，不复制另一套独立合成系统 |

## 6. 可执行提取包

以下为单工程师净开发时间的粗估，非排期承诺，不包含供应商等待、采购、制作返工和完整成片复核。

| 提取包 | 输入 → 输出 | 接入位置 | 优先级/估时 | 验收 |
| --- | --- | --- | --- | --- |
| 跨阶段来源覆盖 | 已审脚本 revision + 分镜列表 → 每场/每关键事件覆盖、未拍理由、定位问题 | `services/agents/storyboard-table-agent.ts`、`lib/drama-to-scenes.ts`、`types/drama.ts` | P0，3–5人日 | 删除关键场/重复镜号/引用不存在场次可检出；可解释省略不误报；改九格概要不暗删生产镜头 |
| 连戏及揭晓合同 | 相邻镜 start/end、资产状态、观众/角色知识 → 结构检查+独立语义 findings | `services/assets/scene-generation.ts`、`lib/assets/contracts.ts`、`services/agents/storyboard-agent.ts` | P0，4–7人日 | 道具凭空换手、尾帧提前露底、衣物可见范围差异有定位证据；合法跳切/闪回可声明 |
| 最终 MP4 技术测量 | 成片 hash、实际编码文件、timeline → 数值/未知/复核时间码 | `services/video-synthesis.ts`、`docs/motion-comic/verify-media.mjs`，可抽独立 service | P0，3–5人日 | 静音、音轨缺失、超真峰、错误fps、切点音量跳变有测试样本；未转写台词不得标完整通过 |
| 盲评回归集 | 授权题面+基线/候选 prompt → 匿名A/B、证据、分维分数、人工抽检 | [app/tests/fixtures/](../../../app/tests/fixtures)、新离线 [app/scripts/](../../../app/scripts) 评测入口 | P1，2–4人日框架，另计样本审核 | 至少覆盖爱情、悬疑、喜剧、家庭、科幻/科普；同题同预算、多次生成；证据错误单列，保留tie |
| 定位式审稿 UI | 现有 review+target revision → 镜头/句子跳转和局部返修 | `DramaScriptPanel.tsx`、`StoryboardTablePanel.tsx` | P1，2–3人日 | 未变更文本不被整段重写；新 revision 旧审稿转 stale；技术通过与内容通过分开 |
| 离线交接清单 | 已选 revision+media hash → manifest/sha256+草稿/交付资格说明 | `services/screenplay/export.ts`、`services/jianying-draft.ts`、export routes | P2，2–4人日 | 文件缺失/篡改可检出；不泄露签名URL、用户密钥或别人的资产；草稿可导出但不冒充交付 |

推荐先做“来源覆盖 + 一组最终媒体检查”，再用固定题面评价状态合同和 prompt 改动；一次不引入全量新实体。任何 schema 增量先核现有 `AssetState`、`SceneAssetBinding` 和 Writing revision，不能重复建设。

## 7. 不值得直接搬的内容

1. 本地文件系统/loopback Dashboard 作为 Web 后端：缺咱们需要的集中多租户权限与数据库事务，运维模型不同。
2. 把五份 Markdown 作为数据库第二事实源：产品可导出五类文档，但编辑须映射同一 revision，避免双向漂移。
3. 在本项目已有预算授权上追加每条命令确认流程：取 fingerprint 和提交回执机制即可，用户已授权的范围保持有效。
4. 将语义建议全部变成关键词硬阻断，或反过来把物理/音频已知错误降为 warning：都不符合本项目质量政策。
5. 照抄当前模型名称、时长范围、参考数量及第三方示例原著：外部规格会变化，素材权利也需单独核验。
6. 用其“已导出”“校验和正确”“blind eval 配置存在”证明成片好看或本项目爆款率提升：本次没有这类证据。

## 8. 研究验证与剩余未知

已核对 fixed commit、MIT 原文、十二阶段目录、关键 mechanical checker、生产确认/回收、实际渲染与 verify、导出完整性边界及本项目对应源码。未执行其测试、部署或供应商；未完整观看/听审示例；未验证其模型参数当前可用、质量评测结果和商业指标。下一阶段的收益证明必须由本项目同输入对照、实际模型样片及独立成片复核提供。
