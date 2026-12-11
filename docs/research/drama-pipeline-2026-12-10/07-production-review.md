# 独立制作方案与 skill 实用性审核

日期：2026-12-10。审核人：独立 `audit_production` agent，未参与前述项目分析或 skill 检索。范围：汇总 README、01/02 项目报告、03 检索 A、05 工作流，以及两路候选的关键原文和代码。已补读 04 第二路正式报告，并对 shuohao、ai-film、透明人物资产及受限许可作独立原文抽查。本轮只读固定源码，不运行外部脚本、不调用模型、不观看生成片，不宣称动态或成片验收通过。

## 审核结论

核心判断有证据支持：**三视图不必合一张；资产实体、具体视角图片、镜头构图与视频首帧必须分开；资产写了编号不等于实际挂了图。** 用户要求的五环节都有覆盖，两个项目的主顺序主要是先提资产清单、再在分镜中引用，报告对此已准确解释。推荐借鉴绑定和恢复机制、保留现有模型与质量门禁的方向合理。

未发现需要推翻上述核心结论的证据。两项文档歧义已由主 agent 修复，并于本审核末尾记录复核。整体结论为**修订后的文档可作为静态调研交付；不能作为选定模型已跑通或成片质量通过的证据**。

## 本轮发现与修订记录

### P2 · PROD-001（已修复并复核）· 通用流程图将分镜首帧变成所有路线的必经项

- 位置：05《建议的依赖关系》Mermaid，`F → G[生成单镜构图或首帧…] → H`；README 主流程也宜明确“按路线”。
- 证据：同份 05 已写本地 jimeng 的分镜图可选；02 区分经典首尾帧与全能多资产参考；zenstory 分镜规范允许 `无（文生视频）`，见 [format-spec.md:79–85](https://github.com/zenstory-ai/drama-skills/blob/fae8c424cfce276224f8368ae8c311e2225d3546/skills/short-drama-storyboard/references/format-spec.md#L79)。
- 影响：用户可能理解为每个镜头都必须先花费生成分镜图，再生成视频；与研究到的直接资产参考路线相矛盾。
- 修订：在逐镜绑定后分支：经典图生视频经构图/首尾帧；支持资产多参考或明确纯文字的路线可直接进入请求编译。首帧用途必须与身份、空间、风格参考分开。

### P2 · PROD-002（已修复并复核）· 推荐 zenstory 时应直接注明其 audit/pass 不是媒体合格

- 位置：03 zenstory“有执行代码”段和 README 推荐项。
- 证据：生产工具 [production_tool.py:3156](https://github.com/zenstory-ai/drama-skills/blob/fae8c424cfce276224f8368ae8c311e2225d3546/skills/short-drama-produce/scripts/production_tool.py#L3156) 明确只核对任务历史和输出字节；[3398–3401](https://github.com/zenstory-ai/drama-skills/blob/fae8c424cfce276224f8368ae8c311e2225d3546/skills/short-drama-produce/scripts/production_tool.py#L3398) 返回 `scope: operational_evidence_only` 和 `quality_verdict: not_assessed`。输出校验 [2472](https://github.com/zenstory-ai/drama-skills/blob/fae8c424cfce276224f8368ae8c311e2225d3546/skills/short-drama-produce/scripts/production_tool.py#L2472) 核对目标和 staging 路径，随后安全落盘并计算哈希，并不在该步骤证明人物一致、视频动作或可听懂对白。
- 影响：报告虽已有静态/效果边界，但用户后续采用时仍容易把工具命令名 audit 和 status pass 当自动看片通过。
- 修订：补一两句明确区分 `run succeeded`、运行证据 `audit pass`、人工/视觉与声音质量结论；媒体技术解码和主观复核另做，未知留待核对。

## 独立复核的主要事实

| 主张 | 独立证据 | 判断 |
|---|---|---|
| zenstory 的 REF 是实际文件，PLAN 是外部挂图计划 | [format-spec.md:60–71](https://github.com/zenstory-ai/drama-skills/blob/fae8c424cfce276224f8368ae8c311e2225d3546/skills/short-drama-storyboard/references/format-spec.md#L60)；[production_tool.py:1409–1453](https://github.com/zenstory-ai/drama-skills/blob/fae8c424cfce276224f8368ae8c311e2225d3546/skills/short-drama-produce/scripts/production_tool.py#L1409) 在需要发送这些图的任务上拒绝待补与 PLAN | 成立；不能将“出首帧”例外和“视频挂图”混为一谈 |
| zenstory 生产有真实输入快照与续收 | [production_tool.py:2779](https://github.com/zenstory-ai/drama-skills/blob/fae8c424cfce276224f8368ae8c311e2225d3546/skills/short-drama-produce/scripts/production_tool.py#L2779) 冻结确认输入；[provider_adapters.py:1688–1707](https://github.com/zenstory-ai/drama-skills/blob/fae8c424cfce276224f8368ae8c311e2225d3546/skills/short-drama-produce/scripts/provider_adapters.py#L1688) 提交、记录 ID、轮询；[collect_job:2930](https://github.com/zenstory-ai/drama-skills/blob/fae8c424cfce276224f8368ae8c311e2225d3546/skills/short-drama-produce/scripts/production_tool.py#L2930) 取回已有任务 | 成立；实际远端兼容与“返回丢失前未拿到 ID”等未知提交仍须实测，不宜称绝对不重复扣费 |
| zenstory 不强制同张三视图 | [sheet-prompt-guide.md:7–24](https://github.com/zenstory-ai/drama-skills/blob/fae8c424cfce276224f8368ae8c311e2225d3546/skills/short-drama-image-prompts/references/sheet-prompt-guide.md#L7) 按需求选全身多视图、头肩或状态图 | 成立 |
| zenstory 审稿不等于机械内容证明 | [short-drama-review/SKILL.md:54–72](https://github.com/zenstory-ai/drama-skills/blob/fae8c424cfce276224f8368ae8c311e2225d3546/skills/short-drama-review/SKILL.md#L54) 明确机械硬门禁与语义审定，并要求未看音画标未知 | 成立；适合借鉴职责区分，不能直接照搬审美条款为硬门禁 |
| manju-laoli 资产引擎不是出图执行器 | [sd-asset-engine/SKILL.md:26](https://github.com/lixiaoxiao9888-create/manju-laoli-skill/blob/daee36fc2c095a78e1ebf12b8a9741fff9740bdd/sd-asset-engine/SKILL.md#L26) 明示本包不持图，默认 M1 输出接线计划 | 成立，报告没有将编号当实图 |
| Seedance2 Generator 的同图三视图是作者具体约定 | [SKILL.md:294–310](https://github.com/liangdabiao/Seedance2-Storyboard-Generator/blob/a00599df82bae19110d0ede2ab69a8ee5400060f/.claude/skills/seedance-storyboard-generator/SKILL.md#L294) | 成立，不能推广为所有模型前提 |
| shuohao 有独立视图真实脚本 | [character-refs/SKILL.md:38–66](https://github.com/eternityspring/shuohao-skills/blob/53a3cc91143840576ce23df4343dd053ca95321a/skills/character-refs/SKILL.md#L38)、[core.mjs:26](https://github.com/eternityspring/shuohao-skills/blob/53a3cc91143840576ce23df4343dd053ca95321a/skills/character-refs/scripts/core.mjs#L26)、[models.mjs:149](https://github.com/eternityspring/shuohao-skills/blob/53a3cc91143840576ce23df4343dd053ca95321a/skills/character-refs/scripts/models.mjs#L149) | 成立，适合“人物主锚→独立角度/大脸→过期标记”专题；不是视频执行器 |
| ai-film 支持同板或独立文件 | [character-asset/SKILL.md:34–50](https://github.com/62656456/ai-film-skills/blob/5fda5740853969c3dcb690b5b386dd1acc4c5f02/skills/character-asset/SKILL.md#L34) 三视图加中景，可一张或四张承载 | 成立；仍是其 skill 的交付规范而非普遍必要条件 |
| compiler 许可限制 | [LICENSE](https://github.com/mariozhaofan-pixel/script-visual-asset-compiler/blob/aefeca02d4201a482c1bcaae3a8ef91d2e451da4/LICENSE) 限个人评估/学习/非商业内部测试，商业及再分发需书面许可 | 不纳入当前产品可直接复用推荐；公开可读不等于许可开放 |
| storyboard-character-assets 不是角色多视图视频管线 | [SKILL.md:38–46](https://github.com/wangxiangchaosheng-wq/storyboard-character-assets/blob/fcc22bce62c6d29a8bfe5b34a9e27aba0aad5dd1/SKILL.md#L38)、[79](https://github.com/wangxiangchaosheng-wq/storyboard-character-assets/blob/fcc22bce62c6d29a8bfe5b34a9e27aba0aad5dd1/SKILL.md#L79) 默认少量角色、单人物/单动作/单道具/半身透明 PNG，禁角色表 | 只宜借透明人物排版/Alpha 校验，不推荐作本需求主线 |

两个项目在 01/02 所记的分镜生图差别和角色工业设定表，已结合报告引用及关键源码抽样核对，未发现相反证据；工程异常与路由调用链由另一独立工程审核覆盖。项目报告均明确未运行、未实测效果，不存在把静态审核写成真实看片通过的问题。

## 推荐顺序与使用边界

1. **整条绑定/生产骨架：zenstory**。重点提炼真实参考、用途与顺序、输入冻结、任务句柄与续收，不直接替代现有审核和任务系统。
2. **角色参考专题：shuohao character-refs**。独立视图和依赖过期设计与用户“三视图是否一张”直接相关。其 H3 效果、不同模型混用一致性、额度/耗时等是作者经验，本轮没有证明，不进入产品保证。
3. **应用交互与实际资产消费：LocalMiniDrama**；关系模型和 worker 编排参考 LingGuo。先补齐各自报告列明的缺口再评估移植。
4. **创作规范备选：ai-film、Seedance2、manju-laoli**。各自较强的是任务/提示词/编译约束，是否真正生成媒体要单独证明；有许可缺口者仅先研究，受限授权者不引入产品。

文件数量、脚本数量和测试数量不作成熟度分数，也不据此预测费用、成功率或用户观看效果。

## 后续才可作出的验证结论

- 在隔离项目中以真实资产文件走一张角色近景，检查请求实际附件顺序、用途和不可变摘要。
- 用两人加场景加关键道具检查超额行为，确保没有静默丢图后仍显示“已关联全部”。
- 测试多视图同板与独立单图两种输入，检查身份、服装、背面细节、构图是否被拼板污染；该试验前不能宣布哪种普遍更好。
- 对中断/超时执行只读续查，模拟下载失败、上游已有任务与本机重启，确认不重复提交且有失败/未知状态。
- 实际编码帧与真实声音逐镜复核，再检查整集接缝、字幕、声轨及封面。独立审核未完成的项保留待核对。

上述是剩余验证条件，本轮未执行，不能填写“通过”。

## 修订后复核

- PROD-001：05 Mermaid 已在逐镜绑定后分为经典图生视频首尾帧路线与多参考直出路线，README 明确“按路线”；不再强制所有镜头先出分镜图。纯文字路线不是本产品推荐主线，本报告只记录该能力存在，不要求为此新增产品入口。
- PROD-002：03 已补 `audit` 的 `operational_evidence_only`、`quality_verdict=not_assessed` 和固定源码 L3398；README 与 05 保持真实编码帧、声音及独立成片审核要求。
- 04 第二路：抽查独立视图与附件传递源码、ai-film 的一张/四张规则、compiler 许可、透明人物用途，叙述与关键原文一致。shuohao 缺图投产包仍可导出的限制已明确，没有夸成可直接提交视频。
- 对两项修订和第二路报告，未发现新增交付阻断项。剩余边界为上述动态与成片验证未执行；本次审核结论仅对调研文档有效。
