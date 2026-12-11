# GitHub AI 漫剧 skill 调研 A（2026-12-10 UTC）

范围：查找真实 `SKILL.md`，重点核查剧本→分镜、资产提示词/出图、资产关联、视频投产。对四个仓库做固定提交静态检查；没有安装或运行外部代码，没有调用付费服务，没有据此宣称成片质量、供应商当前兼容性或模型限额已经实测。

## 结论先行

- **首选深入借鉴 `zenstory-ai/drama-skills` 的数据关联与生产恢复机制**。本轮四项中，它同时有清晰的阶段 skill、可读 Markdown 数据契约、真实参考文件绑定、生产执行脚本及 provider adapter；适合对照本项目的“分镜关联资产→视频”实现。仍须本地接口适配与审核，不应直接全量安装替代现有流程。
- `liangdabiao/Seedance2-Storyboard-Generator` 适合参考“资产编号＋分镜时间轴＋参考图槽位”的轻量创作结构；**仓库没有独立执行脚本或许可证文件**，它生成的是制作文档和提示词，不能等同一键生成视频系统。
- `lixiaoxiao9888-create/manju-laoli-skill` 的资产清单、空间连续性、接线单、校验/编译/看板工具丰富；**当前明确不持有图**，默认 M1 是编号占位和接线计划，不能把图号已经写入当真实资产已挂载。
- `cyuanxv/ai-mandrama-skills` 是端到端操作经验文档（含代码块），不是可直接执行的通用流水线。其个案费用、排队时长、并发限制等只可视为作者经验，不能转述为当前模型事实。

## 检索与复核证据

初始 Exa 三条定向查询均返回 `401 missing EXA_API_KEY`，遂降级到 GitHub 无认证 repository search；没有继续重试 Exa。完整 query、请求 URL、结果和抓取时间保存在 `skills-a-search-github.json`；四仓 SHA、全部 skill/代码/许可路径保存在 `skills-a-inventory.json`。检索命中总数是 GitHub 原样返回值，不代表本轮已审核数量，也不是热度证据。

| GitHub 查询 | 使用结果 |
|---|---|
| `storyboard skill` | 发现 Seedance2-Storyboard-Generator、manju-laoli-skill、shuohao-skills、drama-skills 等 |
| `漫剧 skills` | 补充 ai-mandrama-skills 等 |
| `seedance skill` | 补充提示词类候选；未把多个风格变体当独立完整生产能力 |
| `ai video skills` | 发现通用视频技能生态，但本报告优先核实中文剧情管线四项 |

清单生成小脚本首次因缩进错误未执行，修正后成功；没有执行任何被调查仓库代码。

## 一、zenstory-ai/drama-skills

- 提交：`fae8c424cfce276224f8368ae8c311e2225d3546`。
- MIT，见 [LICENSE](https://github.com/zenstory-ai/drama-skills/blob/fae8c424cfce276224f8368ae8c311e2225d3546/LICENSE#L1)。仓库有 13 份 SKILL.md（包括维护技能），68 份 `.py/.sh/.js/.ts` 文件（含测试等，不全是生产脚本）。
- 真实 skill：`skills/short-drama/SKILL.md` 总控；`short-drama-assets`、`short-drama-image-prompts`、`short-drama-storyboard`、`short-drama-video-prompts`、`short-drama-produce`、`short-drama-edit`、`short-drama-review` 等分工。

**链路与实际资产绑定。** `short-drama-assets` 将人物、本体/造型、地点、道具、角色声线与连续性锁分层写入《视觉设定.md》，不把单镜姿势误作角色恒定资产，见 [assets SKILL L9–26](https://github.com/zenstory-ai/drama-skills/blob/fae8c424cfce276224f8368ae8c311e2225d3546/skills/short-drama-assets/SKILL.md#L9)。分镜以 `SHOT-*` 关联剧本场次和出场设定；`REF-*` 指向项目内真实可读图片，`PLAN-*` 仅指外部工具挂图计划；每张图有顺序、用途、控制与不得控制范围，见 [format-spec L43–85](https://github.com/zenstory-ai/drama-skills/blob/fae8c424cfce276224f8368ae8c311e2225d3546/skills/short-drama-storyboard/references/format-spec.md#L43)。这正好回答“分镜关联资产”：角色名字出现在提示词里不足以完成关联，至少要落实真实文件、槽位顺序与用途。

**有执行代码，不止文档。** `production_tool.py` 解析引用，生产前拦截待补图与 PLAN 占位，见 [源码 L1394–1450](https://github.com/zenstory-ai/drama-skills/blob/fae8c424cfce276224f8368ae8c311e2225d3546/skills/short-drama-produce/scripts/production_tool.py#L1394)。`prepare_job` L1819、`confirm_job` L2067、`run_job` L2743、`collect_job` L2930，及批量函数 L3446/L3550/L3673，说明其确有预览、确认、执行、取回、断点路径。`provider_adapters.py` 有图片/视频/语音/音乐适配实现；例如 [Seedance 执行 L1651–1707](https://github.com/zenstory-ai/drama-skills/blob/fae8c424cfce276224f8368ae8c311e2225d3546/skills/short-drama-produce/scripts/provider_adapters.py#L1651) 把引用编译进请求、创建任务，并在首次轮询前记录 task ID。此处是源码存在性核实，未用真实 key 验证远端接口。其 `audit` 明确返回 `scope=operational_evidence_only` 和 `quality_verdict=not_assessed`，只审运行证据，不作成片质量判定，见 [源码 L3398](https://github.com/zenstory-ai/drama-skills/blob/fae8c424cfce276224f8368ae8c311e2225d3546/skills/short-drama-produce/scripts/production_tool.py#L3398)。

**三视图策略。** 不是“一律必须三视图同图”。指南按下游垫图需求选全身多视图、头肩特写、换装/状态图；同板多状态需明确分栏，不得串混；场景先全景母图再延展正反打。见 [sheet-prompt-guide L7–24](https://github.com/zenstory-ai/drama-skills/blob/fae8c424cfce276224f8368ae8c311e2225d3546/skills/short-drama-image-prompts/references/sheet-prompt-guide.md#L7)。这是更适合通用产品的设计：支持资产图册和按镜头选图，避免把一个拼版规定成所有生成模式唯一入口。

**限制与依赖。** Python 3.9+；剪辑阶段还依赖媒体工具/可选模板。供应商接口需用户配置凭据与模型；接口配置在项目外，密钥从环境读取；外置适配器应固定版本。`short-drama-produce` 仅解析真实引用图与角色参考音频；续接视频路径有 independent_starts/relay_external 分流，不能把“底层 adapter 能接 reference_video”直接夸成“所有 Markdown 多段续接已全自动”。见 [produce SKILL L55–75](https://github.com/zenstory-ai/drama-skills/blob/fae8c424cfce276224f8368ae8c311e2225d3546/skills/short-drama-produce/SKILL.md#L55)。源码里的限额/供应商参数未独立查当前官方文档。

## 二、liangdabiao/Seedance2-Storyboard-Generator

- 提交：`a00599df82bae19110d0ede2ab69a8ee5400060f`。
- 真 skill 路径：[`.claude/skills/seedance-storyboard-generator/SKILL.md`](https://github.com/liangdabiao/Seedance2-Storyboard-Generator/blob/a00599df82bae19110d0ede2ab69a8ee5400060f/.claude/skills/seedance-storyboard-generator/SKILL.md#L1)。不能因普通 `rg --files` 忽略 `.claude` 隐藏目录而误判无 skill。
- Git 跟踪文件中 1 份 SKILL.md，0 份 `.py/.sh/.js/.ts`，未发现 LICENSE/COPYING 文件。公开可见不等于具备可直接复制商用的明确授权。

**覆盖。** 从文章/小说/故事输入生成完整剧本、C/S/P 编号资产提示词、Seedance 时间轴分镜与声音说明；使用 `@图片N` 指代参考槽位。仓库内有多个示例项目及图片素材，说明输出形态可复核，但不证明生成成功率。见 [SKILL 资产流程 L172](https://github.com/liangdabiao/Seedance2-Storyboard-Generator/blob/a00599df82bae19110d0ede2ab69a8ee5400060f/.claude/skills/seedance-storyboard-generator/SKILL.md#L172)、[分镜 L323](https://github.com/liangdabiao/Seedance2-Storyboard-Generator/blob/a00599df82bae19110d0ede2ab69a8ee5400060f/.claude/skills/seedance-storyboard-generator/SKILL.md#L323)。README 推荐另装即梦 CLI；**本仓自身不负责真实上传、生成任务状态持久化与计费幂等**。

**三视图。** 明确先确定全身正面，再三视图＋面部特写；提供一张拼版：左 1/3 大脸，右 2/3 正侧背，建议 16:9 或 21:9。见 [SKILL L294–310](https://github.com/liangdabiao/Seedance2-Storyboard-Generator/blob/a00599df82bae19110d0ede2ab69a8ee5400060f/.claude/skills/seedance-storyboard-generator/SKILL.md#L294)。这是该 skill 的制作习惯；它没有证明所有视频模型必须用这个版式。

**可借鉴与缺口。** 适合轻量原型的资产编号、时间轴、尾帧衔接记录。缺少真实资产文件校验、槽位提交编译、失败后回收、版本失效与生产审核证据。15 秒“集”与真实短剧分集概念要区分；不可照搬到 1–3 分钟一集而不重新计时。

## 三、lixiaoxiao9888-create/manju-laoli-skill

- 提交：`daee36fc2c095a78e1ebf12b8a9741fff9740bdd`，根及 `short-drama-director/` 均有 MIT LICENSE。
- 11 个 skill：总控 `short-drama-director`＋10 个内部专精模块；27 份匹配代码文件，主要是编译、校验、状态/包、看板与自测。

**覆盖与真实边界。** [`sd-asset-engine/SKILL.md` L12–35](https://github.com/lixiaoxiao9888-create/manju-laoli-skill/blob/daee36fc2c095a78e1ebf12b8a9741fff9740bdd/sd-asset-engine/SKILL.md#L12) 将剧本提成角色/场景/道具三清单和提示词，沿总控图 N 编号，并明确“本包不持有图”。M0 文字档案、M1 编号＋接线单（默认）、M2 已入库，是文档交付形态，不等价实际媒体资产库。

[`compile_feed.py` L3–10](https://github.com/lixiaoxiao9888-create/manju-laoli-skill/blob/daee36fc2c095a78e1ebf12b8a9741fff9740bdd/short-drama-director/scripts/compile_feed.py#L3) 从 project_state.json 结构化分镜编译投喂稿；[`export_feed_bundle.py` L16–44](https://github.com/lixiaoxiao9888-create/manju-laoli-skill/blob/daee36fc2c095a78e1ebf12b8a9741fff9740bdd/sd-feed-engine/scripts/export_feed_bundle.py#L16) 导出段、镜与图 N 引用；这是真实可用的文本工具，但不是向生成供应商提交媒体的实现。源码自述“100%符合”不作为我们独立质量结论。

**三视图。** 当前总控升级摘要规定角色资产版式为 16:9 四格纯图板或 3:2 八格拼版二选一，还区分面部锚点/无脸全身等；场景采用五宫格。见 [总控 L52–68](https://github.com/lixiaoxiao9888-create/manju-laoli-skill/blob/daee36fc2c095a78e1ebf12b8a9741fff9740bdd/short-drama-director/SKILL.md#L52)。因此它也不是“三视图同图”一个固定答案，且规则繁多，借用时应提炼本项目所需字段，避免搬入整套流程锁与提示词负担。

**适合借鉴。** 场景空间母版、单道具实例、人物/造型状态、跨段站位、接线计划与真实图的状态区分。**不适合照搬。** 以不回传图片为前提的“缺图不阻塞下游”只能用于文本规划；若本产品要真调用图生视频，缺少真实参考文件必须阻断生成，不可将 M1 误标 M2。

## 四、cyuanxv/ai-mandrama-skills

- 提交：`0142fc16742b38b63ca896fd855fb747f5202155`，MIT。
- 两个真实 skill：`skills/ai-mandrama-pipeline/SKILL.md` 与 `skills/edge-tts-chinese-roleplay/SKILL.md`；0 份独立 `.py/.sh/.js/.ts` 跟踪文件，但 SKILL/reference 内有代码块和案例。

**覆盖。** 已有剧本/分镜表→角色三视图→单镜参考生图→单镜视频→配音→拼接，目录规范和参数示例具体。见 [pipeline SKILL L18–39](https://github.com/cyuanxv/ai-mandrama-skills/blob/0142fc16742b38b63ca896fd855fb747f5202155/skills/ai-mandrama-pipeline/SKILL.md#L18)。它偏从制作输入开始，并非对长小说/剧本解析的强结构化实现。

**关联与三视图。** [L60–93](https://github.com/cyuanxv/ai-mandrama-skills/blob/0142fc16742b38b63ca896fd855fb747f5202155/skills/ai-mandrama-pipeline/SKILL.md#L60) 示例要求正/侧/背横排一张图；人物镜头以 image2image 挂该角色三视图，多人镜用多张角色参考并在提示词解释位置。它没有独立资产 ID/版本/文件有效性校验器。

**限制。** [L117–151](https://github.com/cyuanxv/ai-mandrama-skills/blob/0142fc16742b38b63ca896fd855fb747f5202155/skills/ai-mandrama-pipeline/SKILL.md#L117) 的提交循环可能在提交结果不明时再次提交，若真接付费供应商需改为先查询已提交任务，不能直接照抄。14 镜、并发=1、作者排队耗时/费用都是特定经验，不是普遍事实；macOS 字体路径也不能直接用于 Linux。所谓 9:16 示例 [L190–194](https://github.com/cyuanxv/ai-mandrama-skills/blob/0142fc16742b38b63ca896fd855fb747f5202155/skills/ai-mandrama-pipeline/SKILL.md#L190) 是横屏缩放加黑边，不是构图重排。可参考技术踩坑，不能当成片质量验收方案。

## 给当前产品的建议（调研推导，非四仓实测结论）

1. 资产有“同一角色身份→造型/状态→具体图版本/视角”三个层次；镜头关联到选定版本及控制用途。角色、场景、道具分开，不把“所有资产”统一为三视图。
2. 可先产角色设定板供审核/锁外观，同时保存正面、侧面、背面与面部特写的独立文件；输入时按景别、角度、模型支持与槽位预算选图。**同张拼版是一种可选资产形态，不是普遍必需条件。** 独立图可以来自审核后的拼版裁切，也可单独生成，但都要检查身份与服装一致。
3. 先拆文字分镜和资产需求，优先定共用角色/场景；资产通过后再生成镜头首尾帧。资产不是从每一张分镜“重新生一套”，而是可复用的视觉约束；动作、调度和构图属于镜头。
4. 在投产层分开 actual reference、planned reference、missing reference，编译实际模型槽位；保留不可变提交快照、参考文件摘要、任务 ID 与生成结果，未知状态先取回不重提。
5. 角色设定图、分镜首帧与视频三类产物分别验收。规则校验通过不代表图像身份一致，也不代表运动、声音和观看效果合格。先试拍最难的 1–2 段，再决定扩整集。
