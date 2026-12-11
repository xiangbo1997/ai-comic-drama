# 03｜0xsline/short-drama：可用作创作知识库，不能当生产引擎

研究日期：2026-12-04。固定版本：`8979a428c31a865421d661bdb606e24314b683a0`，提交时间 `2026-04-18T02:26:39+08:00`。仓库地址：https://github.com/0xsline/short-drama 。范围为固定版本完整文件树、核心 SKILL 与八份参考手册的静态阅读，并结合本项目源码映射。没有执行 skill、生成文本或媒体，也未验证商业转化/留存。

## 1. 判断与定位

这是一个**Markdown 编剧技能包**：核心 `SKILL.md`、`README.md`、`LICENSE` 与八份 `references/*.md`，没有服务端、前端、模型调用器、数据库、worker、图像/视频生成、音轨合成或自动测试运行代码。所谓 `/start`、`/episode`、`/review` 等是给宿主 AI 助手遵循的命令式流程说明，不是本仓库实现的 HTTP API 或 CLI parser。其“状态恢复”也只是要求宿主读取 `.drama-state.json` 与已有稿件。

因此可取价值集中在**阶段化创作输入、按需知识卡、角色目标与冲突、钩子多样性、文本审查清单和语言格式选择**。咱们已有结构化剧本、独立承诺兑现审查、状态版本和生成系统，适合把它筛选为经过审定的可选创作参考，不值得整体替换。

## 2. 许可证、时效与数据可信度

根许可证为 MIT，权利人精确文本为 `Copyright (c) 2025 0xsline`。主要条件原文：`The above copyright notice and this permission notice shall be included in all copies or substantial portions of the Software.`；免责原文包括 `THE SOFTWARE IS PROVIDED "AS IS"`。商业使用与修改可行，复制大段 skill/手册须保留声明；改编案例、使用真实作品题材和外部平台服务条款仍需各自处理。证据：[LICENSE:1-21](https://github.com/0xsline/short-drama/blob/8979a428c31a865421d661bdb606e24314b683a0/LICENSE#L1-L21)。

参考资料缺少可核验的研究来源、采样口径与更新时间。诸如“高转化率”“稳定流量”“黄金5秒”“钩子叠加效果翻倍”“首卡点第8–12集”等，只有作者经验性描述，没有本次可核实的实验或后台数据。报告只将其记录为**创作启发**，不认定为事实预测、市场需求或平台规则。提交时间距本次研究已有数月，也不代表其手册经过当期监管/平台规范核对。

另有内部描述不一致：README 功能表称“8类爽感要素配比”，而 `SKILL.md` 的知识表与 `references/satisfaction-matrix.md` 实际按“五大爽点类型”组织。应以实际手册结构为准，不把 README 数字直接写进本项目产品宣传。证据：[README.md:27-36](https://github.com/0xsline/short-drama/blob/8979a428c31a865421d661bdb606e24314b683a0/README.md#L27-L36)、[SKILL.md:44-55](https://github.com/0xsline/short-drama/blob/8979a428c31a865421d661bdb606e24314b683a0/SKILL.md#L44-L55)、[references/satisfaction-matrix.md:11-29](https://github.com/0xsline/short-drama/blob/8979a428c31a865421d661bdb606e24314b683a0/references/satisfaction-matrix.md#L11-L29)。

## 3. 文件结构与阶段流程

| 文件/阶段 | 内容 | 实现事实与限制 |
| --- | --- | --- |
| `SKILL.md` | 完整编剧流程和输出模板 | Markdown 指令；宿主执行能力与遵循程度未知 |
| `/start` | 题材、受众、调性、结局、集数、语言 | 要求保存 `.drama-state.json`，无 schema validator、事务或租约 |
| `/plan` | 三幕、核心冲突、节奏、卡点、爽点与结局 | 输出 `creative-plan.md`；无覆盖检查或事实版本关系 |
| `/characters` | 主配角、关系与四层对抗 | 输出角色文档；文字档不等于图像身份/音色一致性 |
| `/outline` | 分集目标、钩子和卡点 | 指示生成目录；没有耐久自动调度 |
| `/episode` | 单集/集数范围/next、国内或英文格式 | 输出 `episodes/epNNN.md`；无需假设能关页自动生成全季 |
| `/review` | 节奏、爽点、台词、格式、连贯性五维评分 | 是自检提示，无独立 reviewer 绑定、原文引用 validator 或版本指纹 |
| `/compliance` | 红线、高风险、价值观自查 | 文本提示，不是法律/平台审核服务 |
| `/overseas` | 英文与国内题材语境适配 | 模型写作要求，不是翻译引擎或地域政策适配器 |
| `/export` | 合并元信息、角色、梗概、分集正文 | Markdown 剧本导出模板；没有 MP4/剪映/DOCX 实现 |

流程和状态原文：[SKILL.md:5-57](https://github.com/0xsline/short-drama/blob/8979a428c31a865421d661bdb606e24314b683a0/SKILL.md#L5-L57)、[SKILL.md:63-125](https://github.com/0xsline/short-drama/blob/8979a428c31a865421d661bdb606e24314b683a0/SKILL.md#L63-L125)。导出只写 `export/剧名-完整剧本.md`，并建议外部网页转 DOCX，因此不能宣传本仓库自带 Word/PDF/视频导出。证据：[SKILL.md:385-440](https://github.com/0xsline/short-drama/blob/8979a428c31a865421d661bdb606e24314b683a0/SKILL.md#L385-L440)。

八份手册分别为题材、开篇、付费点、节奏、爽点、反派、钩子、内容自检。它的好设计是**按阶段加载**，不是每次把全文塞入 prompt：start 加题材，episode 加开篇/节奏/爽点/钩子，compliance 加自检。[SKILL.md:42-57](https://github.com/0xsline/short-drama/blob/8979a428c31a865421d661bdb606e24314b683a0/SKILL.md#L42-L57)。

## 4. 有价值的内容及筛选原则

### 4.1 以目标与冲突驱动角色，避免角色只有外貌

`villain-design.md` 强调对手动机可信、资源和利益可见、挑战升级；可以提取“对手目标—可用手段—限制—失败代价”的卡片。它的四层反派和比例是特定商业长短剧套路，不适用于所有喜剧、温情、科普或广告。参考：[references/villain-design.md:7-10](https://github.com/0xsline/short-drama/blob/8979a428c31a865421d661bdb606e24314b683a0/references/villain-design.md#L7-L10)、[references/villain-design.md:51-61](https://github.com/0xsline/short-drama/blob/8979a428c31a865421d661bdb606e24314b683a0/references/villain-design.md#L51-L61)。

咱们的 `WritingCharacterZ` 与角色圣经已有身份、功能/关系等合同，增量是让作者明确“本场争取什么、选择什么策略、对方能怎样阻挡”，不是新增一个叫“反派系统”的页面。更不能把“对手一定跪地/被开除”当通过标准。

### 4.2 五类钩子作为生成候选，实际兑现才是质量条件

悬念、反转、情绪、信息、危机五类能帮助创作者跳出“身份碾压”单一路径。手册本身提出悬念应与主线有关、下一集回应、新信息不等于完全揭底；反转要有铺垫。[references/hook-design.md:11-45](https://github.com/0xsline/short-drama/blob/8979a428c31a865421d661bdb606e24314b683a0/references/hook-design.md#L11-L45)、[references/hook-design.md:49-83](https://github.com/0xsline/short-drama/blob/8979a428c31a865421d661bdb606e24314b683a0/references/hook-design.md#L49-L83)。

本项目已在 `services/drama-hook-review.ts:11-25` 审核 opening conflict、causal escalation、promise payoff、ending bridge、shootability，并要求实际 scenes 原文证据。接入只应扩大候选表达；**不能用五类标签齐全代替兑现，也不能把“最后掐断”评为优秀结尾**。在本项目，突然换一个悬念而未兑现开场承诺仍应待修。

### 4.3 集间承接与节奏多样性

手册指出非首集回应上集悬念，再推进本集；当集阶段性结果可自然生出新问题。这可以转换为“上一集 promise → 当前集回应句/动作 → 新后果”的连续性检查。[references/rhythm-curve.md:19-29](https://github.com/0xsline/short-drama/blob/8979a428c31a865421d661bdb606e24314b683a0/references/rhythm-curve.md#L19-L29)、[references/rhythm-curve.md:48-62](https://github.com/0xsline/short-drama/blob/8979a428c31a865421d661bdb606e24314b683a0/references/rhythm-curve.md#L48-L62)。

但其固定“前30秒—中间1至1.5分钟—最后30秒”不能覆盖1分钟作品，更不能覆盖本项目15–30秒科普/短视频；“每集一定三场”“每场不得停顿”等也可能破坏情绪和理解。建议仅将“每个段落是否改变信息/关系/行动”作为审稿问题，时间预算由目标形式、实际口播与动作决定。

### 4.4 五维自检适合作者辅助，不足以签发交付资格

`/review` 五维是可理解的 UI 语言，附问题严重程度和修改建议，这值得借用。但其“45–50优秀，可直接导出”的分数阈值没有置信和审稿独立性要求，也没有机械检测/原文证据核验。[SKILL.md:328-379](https://github.com/0xsline/short-drama/blob/8979a428c31a865421d661bdb606e24314b683a0/SKILL.md#L328-L379)。

咱们应保留现有 `contentHash / dependenciesHash / unknown / stale / 人工确认`；可把“对白区分度、情绪变化、重复套路”加到补充建议，不取代已有审核门禁，不把五维总分当成片质量证明。

### 4.5 双语格式与本地化可作为受控选项

国内 `△` 动作/音乐标记与英文 `INT./EXT.` 场景头有模板价值。文化转换提示比逐字翻译更有用，但手册以“欧美”为整体概括，并有未经数据支持的题材S/A/B等级。证据：[SKILL.md:231-299](https://github.com/0xsline/short-drama/blob/8979a428c31a865421d661bdb606e24314b683a0/SKILL.md#L231-L299)、[SKILL.md:445-459](https://github.com/0xsline/short-drama/blob/8979a428c31a865421d661bdb606e24314b683a0/SKILL.md#L445-L459)、[references/genre-guide.md:142-195](https://github.com/0xsline/short-drama/blob/8979a428c31a865421d661bdb606e24314b683a0/references/genre-guide.md#L142-L195)。

接入时把 `language / locale / scriptFormat` 分开，避免用户切英文后悄悄改角色身份、剧情和伦理判断。本项目已有多体裁 Writing contract，可先仅导出格式化文本，地域内容适配作为带差分的建议；真实口播时长仍需重新测量，不能沿用中文字数预算。

### 4.6 内容自检按证据和来源重建

手册可提醒欺凌美化、对未成年人的不当描写、诈骗操作细节等审核关注点，但其清单措辞不等于法律原文或最新平台规则。[references/compliance-checklist.md:1-54](https://github.com/0xsline/short-drama/blob/8979a428c31a865421d661bdb606e24314b683a0/references/compliance-checklist.md#L1-L54)、[SKILL.md:475-505](https://github.com/0xsline/short-drama/blob/8979a428c31a865421d661bdb606e24314b683a0/SKILL.md#L475-L505)。

建议将它变为 `policyCard(ruleId, jurisdiction, sourceURL, effectiveDate, reviewStatus)` 的候选资料，未核验卡片不签发“合规通过”。这只是内容风险提醒；科普场景的科学正确性仍须绑定可读原始科学来源，不能由该手册代审。

## 5. 本项目已有能力与增量映射

这里以本次工作区源码为基线，不等同已部署；剧本模块当前仍需按其暂停/发布状态处理。

| 本项目证据 | 已有 | 这次应补什么 |
| --- | --- | --- |
| [app/src/lib/screenplay/contracts.ts:25-71](../../../app/src/lib/screenplay/contracts.ts) | 多体裁规格与设置 | 受众/语言/类型知识卡检索可选项，避免改变基础任务协议 |
| [app/src/lib/screenplay/contracts.ts:158-214](../../../app/src/lib/screenplay/contracts.ts) | 人物、事实、骨架、单元与事件结构 | 对手资源、策略、代价及连续性问题，先扩提示与审稿样例 |
| [app/src/lib/screenplay/contracts.ts:333-388](../../../app/src/lib/screenplay/contracts.ts) | 分阶段审核维度与unknown等状态 | 台词声音、套路重复等补充维度，保留原文证据和依赖身份 |
| [app/src/services/screenplay/generation.ts](../../../app/src/services/screenplay/generation.ts) | 版本化 prompt、生成与审核 | 按阶段选择少量审定知识卡；不是整份外部 SKILL 当 system |
| [app/src/services/drama-hook-review.ts:11-25](../../../app/src/services/drama-hook-review.ts) | 承诺兑现与真实分镜证据 | 五类钩子候选、反例和题材差异，避免标签充数 |
| [app/src/services/screenplay/export.ts](../../../app/src/services/screenplay/export.ts) | 开发中的剧本文档导出 | 国内/英文格式样式可借；不要新增无渲染引擎的“DOCX已实现”承诺 |
| [app/src/services/assets/](../../../app/src/services/assets)、`lib/assets/contracts.ts` | 真实视觉资产与状态/版本绑定 | 本仓库对此没有新增技术能力，不重做资产与生成链 |

## 6. 提取清单、输入输出、验收

时间为单工程师净开发粗估，不含内容专家审定、生成调用等待及完整成片复核。

| 提取项 | 接口/落点 | 输入 → 输出 | 优先级/估时 | 可验证的验收 |
| --- | --- | --- | --- | --- |
| 审定知识卡 | `services/screenplay/generation.ts`、新 `lib/prompts/writing-reference-cards.ts` | 体裁/阶段/用户选择 → 有版本、适用范围、反例的少量卡 | P1，2–3人日 | 同一题面无卡/有卡可对比；没有不适用“付费点”自动混入科普；总上下文有上限 |
| 对手策略卡 | `WritingCharacterZ` 的提示输入、骨架/规划 prompt | 人物目标/资源/限制 → 2–3种不同策略与后果 | P1，1–2人日 | 角色行为有动机，普通关系片不强加四层boss；不凭空制造职权/财力 |
| 集间承接检查 | `services/screenplay/generation.ts` 独立review、plan事件 | 上集末尾/本集正文 → 对应承接证据与缺口 | P1，2–4人日 | “上集威胁消失”“伏笔无回应”“回应早于问题”有定位；允许显式闪回/跳集 |
| 钩子多样化候选 | `lib/prompts/agent-prompts/drama-script.ts`，保持现有审核 | 同一承诺+题材 → 悬念/情绪/行动等不同方案 | P1，1–2人日 | 三方案真实差异；不得只换形容词；通过既有承诺兑现审核而非自评 |
| 语言/格式导出 | `services/screenplay/export.ts`、writing contract | 同一已锁 revision+format → 场景头/对白排版文本 | P2，2–3人日 | 事件/人物/对白不被偷偷改写；未完成集显式标缺；英文不是默认自动改编西方背景 |
| 自检关注点资料整理 | 内容文档及管理侧卡片库 | 手册建议+官方可读来源 → 待核/已核规则卡 | P2，1–2人日结构，审定另计 | 每条“强制规则”有有效期和原始出处；不把模型自查算法律或平台许可 |

建议 first slice：先抽“钩子候选/回应上集/对手有动机”三类卡，在本项目既有文本审稿之外做 A/B，再决定是否扩展schema或UI。它的最大收益来自内容质量与作者控制，不是服务端工程复用。

## 7. 不应引入的做法

1. 把本仓库当自动化生产平台：没有图像/视频、生成API、剪辑或支付实现。
2. 用 `.drama-state.json` 覆盖现有 revision、worker、ownership、idempotency 与审核指纹；简单集号列表不够处理版本依赖和并发。
3. 将“受辱—亮身份—全场震惊”作为所有题材默认骨架；这与本项目现有不靠羞辱/身份宣言充当钩子的审核原则冲突。
4. 机械执行首5秒、三幕比例、四层反派、卡点频率、每集悬崖等经验数值，拿它们决定审核通过。
5. 采信“已验证爆款”“高转化率”“效果翻倍”等无来源措辞；观众需求和转化必须另做实际研究与发布后数据复盘。
6. 自检45分就签发交付通过；文本审稿不是实片、音频或字幕检查。
7. 因有“compliance”命令就宣称满足所有监管与平台规则；清单不是官方规范，地区与时效未核。
8. 把免费分发科普/系列一律改为付费断点设计；其商业卡点只适用于用户明确选择的收费剧集，并需真正内容回报。

## 8. 研究验证结论

已核对完整文件类型、固定commit、MIT精确文本、实际输出/状态模板、八份参考资料核心内容、五维审稿与导出边界，以及本项目现有相关合同。未运行宿主skill、未验证其可持续写完50–100集、未测试独立审稿、未获得观看/留存/付费数据。所有集成收益均为待验证建议；本次交付是研究文档，没有新增生产能力。
