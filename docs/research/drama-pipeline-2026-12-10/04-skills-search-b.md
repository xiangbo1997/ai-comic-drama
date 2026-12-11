# GitHub skill 第二路检索与源码核查

2026-12-10。独立第二路，避开第一路已查的 zenstory、ai-mandrama、Seedance2 Generator、manju-laoli。以 GitHub repository search、父 agent 搜索线索和浅克隆 Git 树为依据；只阅读，未安装依赖、未执行外部脚本、未联网调用图片/视频供应商、未运行测试。下文“有执行器”仅指源码可追踪；不代表本轮实测成功、当前接口兼容、画质或成本被验证。

搜索结果保存在 `skills-b-search-github.json`，固定快照、真实 SKILL/代码/许可路径在 `skills-b-inventory.json`。最初一次 inventory 在 storyboard-character-assets 仍克隆时读 HEAD 失败；克隆完成后已重建清单，取得有效 commit。代码清单包括 `.mjs`，不能因只数 `.js/.py` 误判没有脚本。

## 候选总览

| 仓库 | 固定提交 | 实际范围 | 三视图策略 | 许可与采用判断 |
| --- | --- | --- | --- | --- |
| [eternityspring/shuohao-skills](https://github.com/eternityspring/shuohao-skills) | `53a3cc91143840576ce23df4343dd053ca95321a` | 7 个 SKILL；剧本/分镜校验、资产图执行、分镜投产包导出 | 正面全身锚点，独立派生大头/侧面/背面；不要求一张拼图 | Apache-2.0 + NOTICE；优先细读资产版本与参考传递 |
| [62656456/ai-film-skills](https://github.com/62656456/ai-film-skills) | `5fda5740853969c3dcb690b5b386dd1acc4c5f02` | 22 个 SKILL 路径（含 experimental）；导演/分镜/资产合同；生产 skill 主要为文字流程 | 人物要求正/侧/背+中景；一张四格或四张均可 | Apache-2.0，保留第三方通知；适合方法与合同参考 |
| [wangxiangchaosheng-wq/storyboard-character-assets](https://github.com/wangxiangchaosheng-wq/storyboard-character-assets) | `fcc22bce62c6d29a8bfe5b34a9e27aba0aad5dd1` | 4 个 SKILL 路径（含 integrations）；根 skill 为透明半身角色资产 | 默认独立单人 PNG；明确不做 character sheet | 未见 LICENSE；只作研究，复用许可待核对 |
| [mariozhaofan-pixel/script-visual-asset-compiler](https://github.com/mariozhaofan-pixel/script-visual-asset-compiler) | `aefeca02d4201a482c1bcaae3a8ef91d2e451da4` | 1 个 SKILL；剧本/分镜到视觉资产与提示词、可选画布蓝图 | 默认服装设计表，不强制角色三视图；所需视图可分图 | 受限许可：禁止未授权商业和再分发；不纳入产品代码/技能 |
| [huangbai-AI/jimeng-huangbai-skill](https://github.com/huangbai-AI/jimeng-huangbai-skill) | `edff588b8521ddf5f92af5a30761f2c4e33c0497` | 没有 SKILL.md；README + 3 份主题规则 Markdown | 先角色设定再 12 秒开场分镜；未规定通用三视图 | 未见 LICENSE；不是本轮标准 skill 推荐 |

## 1. shuohao-skills：独立资产图和可检查的分镜投产包

这组最直接回答“一张三视图是否必须”：`character-refs` 明确先出一张正面全身锚点，其他视图分别生成并只引用锚点；细节图可额外挂正脸图。默认第二档包含正脸大头、90°侧面、背面，输出独立 PNG 与 `asset.json`。它不是先把正侧背拼同一张再裁切。官方文档写的模型耗时、配额和 H3 效果均为仓库作者经验，本轮不采为模型事实或通用效果保证。[分档与锚点规则](https://github.com/eternityspring/shuohao-skills/blob/53a3cc91143840576ce23df4343dd053ca95321a/skills/character-refs/SKILL.md#L46)。

**引用不是只有文字：** `genViews` 对派生视图调用 `resolveRefs`，把参考文件路径传入 `generate()`；生成后保存带版本、模型、提示词和引用的记录，每张完成即写 `asset.json`。Qwen 路线读取参考 PNG 上传后构建请求；OpenAI 路线读取参考 PNG 放入 multipart 的 `image[]`。这是可追踪的实际附件传递源码，区别于提示词内仅写角色名。[逐视图生成与落盘](https://github.com/eternityspring/shuohao-skills/blob/53a3cc91143840576ce23df4343dd053ca95321a/skills/character-refs/scripts/character-refs.mjs#L78) · [参考图片上传](https://github.com/eternityspring/shuohao-skills/blob/53a3cc91143840576ce23df4343dd053ca95321a/skills/character-refs/scripts/models.mjs#L150) · [参考图片加入请求](https://github.com/eternityspring/shuohao-skills/blob/53a3cc91143840576ce23df4343dd053ca95321a/skills/character-refs/scripts/models.mjs#L250)。

其 `codex` 路线会另起本机 Codex 子进程并要求宿主 `$imagegen`，`custom` 路线执行配置的 shell 命令；这类权限/运行时依赖在引入前必须单独核对，不能把“零 npm 依赖”理解为无需外部服务或账户。没有在本轮运行这些路径。[Codex 适配器](https://github.com/eternityspring/shuohao-skills/blob/53a3cc91143840576ce23df4343dd053ca95321a/skills/character-refs/scripts/models.mjs#L207)。

`novel-storyboard` 有剧本节拍认领、分镜/段时间、对白等确定性校验，Seedance 提示词由脚本整理角色/场景/道具和分镜图的引用顺序。`exportPack` 生成提示词、图片顺序和 manifest；CLI 会复制存在的附件，并把缺图列到 missing。**缺图时仍可输出投产包并打印警告，不能据“export 成功”判断可提交。** 它自身明确不负责视频生成/剪辑，需另接视频执行器，不能将整个仓库说成一键视频系统。[职责边界](https://github.com/eternityspring/shuohao-skills/blob/53a3cc91143840576ce23df4343dd053ca95321a/skills/novel-storyboard/SKILL.md#L60) · [参考顺序编译](https://github.com/eternityspring/shuohao-skills/blob/53a3cc91143840576ce23df4343dd053ca95321a/skills/novel-storyboard/scripts/novel-storyboard.mjs#L212) · [导出与缺图提示](https://github.com/eternityspring/shuohao-skills/blob/53a3cc91143840576ce23df4343dd053ca95321a/skills/novel-storyboard/scripts/novel-storyboard.mjs#L2019)。

可借鉴的是资产身份→造型→视图→图片版本、锚点改变的过期传导、引用附件的明确传递、分镜来源认领和缺图清单。不可将尺寸、白背景或 JSON 校验当作人物长相/动作正确；文档也明确长相、角度和取景须看图。资产 `asset.json` 与分镜投产包不是已经统一的服务端逐镜版本绑定数据库。

## 2. ai-film-skills：导演与资产合同细致，但不能当内置视频后端

实际有 `ai-storyboard-director`、`character-asset`、`scene-asset`、`prop-asset`、`produce-ai-video` 等 SKILL。角色 skill 把三视图+中景设为自己的完整人物交付：正面全身、90°侧面全身、背面全身、中景；明确一张四格或分别四张都能承载。因此即使遵守这一套规则，也不强制合一张。此处是该 skill 的任务规范，不是所有模型的技术要求。[交付边界](https://github.com/62656456/ai-film-skills/blob/5fda5740853969c3dcb690b5b386dd1acc4c5f02/skills/character-asset/SKILL.md#L32) · [四项视图合同](https://github.com/62656456/ai-film-skills/blob/5fda5740853969c3dcb690b5b386dd1acc4c5f02/skills/character-asset/SKILL.md#L48)。

分镜 skill 要求世界关系、资产角色、首尾画框、跨镜状态和原文锁，包含 `design_memory.py` 等记忆/校验脚本。但 `produce-ai-video` 目录仅有 SKILL、3 个 reference 和 agent 配置；其“生成、选片、剪辑、审片”是宿主 agent 执行的生产流程文本，当前目录未提供自己的付费供应商提交/轮询 adapter。不能因为名称叫 produce 就认定下载即能调用视频服务。[生产流程](https://github.com/62656456/ai-film-skills/blob/5fda5740853969c3dcb690b5b386dd1acc4c5f02/skills/produce-ai-video/SKILL.md#L41) · [母提示词与生产拆分](https://github.com/62656456/ai-film-skills/blob/5fda5740853969c3dcb690b5b386dd1acc4c5f02/skills/produce-ai-video/references/storyboard-prompt-compiler.md#L55)。

这套适合借鉴导演决策与生成执行的分工、资产合同、首尾状态及完整观看验收。`experimental/whitebox-previs-executor` 的 Blender 脚本是预演模块，不能等同于最终 AI 视频供应商执行器。仓库 root Apache-2.0，另有 FCML 来源、字体和实验媒体的单独说明；不要把来源索引当第三方媒体授权。[第三方通知](https://github.com/62656456/ai-film-skills/blob/5fda5740853969c3dcb690b5b386dd1acc4c5f02/THIRD_PARTY_NOTICES.md#L1)。

## 3. storyboard-character-assets：透明人物原子资产，非整套漫剧流水线

克隆完成后固定 commit 有根 `SKILL.md`。根 skill 默认处理主题/事件，选角并生成 5 张腰上半身透明单人 PNG，要求一个人物、一个主动作、一个人物道具和一个独立文件；明确禁止群像、拼贴或 character sheet。这是另一种明确不使用一张三视图的用途：交给互动页面/故事板合成使用的透明人物层。它不能替代本镜场景图或图生视频首帧。[原子角色定位](https://github.com/wangxiangchaosheng-wq/storyboard-character-assets/blob/fcc22bce62c6d29a8bfe5b34a9e27aba0aad5dd1/SKILL.md#L8) · [单次生成禁止拼图](https://github.com/wangxiangchaosheng-wq/storyboard-character-assets/blob/fcc22bce62c6d29a8bfe5b34a9e27aba0aad5dd1/SKILL.md#L77)。

实际依赖宿主 `$imagegen`；同时有 PNG Alpha 校验、纯色幕布转 Alpha、底边裁切脚本。根 skill 将参考图角色区分为身份、服装、姿态或画风，工具能力与参数需探测；这些脚本不构成逐镜角色+场景+道具到视频 API 的执行链。仓库还有较多集成页面与 agent 代码，本轮不把它们误计为根 skill 自带视频服务。[宿主依赖与透明能力](https://github.com/wangxiangchaosheng-wq/storyboard-character-assets/blob/fcc22bce62c6d29a8bfe5b34a9e27aba0aad5dd1/SKILL.md#L21) · [PNG 检查器](https://github.com/wangxiangchaosheng-wq/storyboard-character-assets/blob/fcc22bce62c6d29a8bfe5b34a9e27aba0aad5dd1/scripts/validate_character_assets.py#L1)。

值得研究的是透明文件真实性、边缘预览和单主体输出；不适合直接采用其“主题即授权出五张”和固定带一个道具的默认值到普通漫剧角色设定。当前 Git 文件清单未见 LICENSE，不能仅因 GitHub 可访问即推断可商业再分发。

## 4. script-visual-asset-compiler：贴合资产提取，但许可阻止直接产品化

输入可为剧本、小说、导演拆解或分镜，明确区分 Base Truth、Continuity Context、Derived Prompts 与 Submission Payload；要求稳定 CHR/CST/SCN/PRP 等 ID，并对每镜记录涉及的人物、服装、场景、道具和状态。设定母版场景及派生机位，分镜画面使用 SHOT 标记，避免把含人的镜头帧误当无人场景资产。[来源与派生分层](https://github.com/mariozhaofan-pixel/script-visual-asset-compiler/blob/aefeca02d4201a482c1bcaae3a8ef91d2e451da4/skill/script-visual-asset-compiler/SKILL.md#L59)。

默认人物交服装设计图，不强制人像三视图或头照；用户明确要演员视角才出对应视图。可选生图步骤要求每个必要视图独立图片，支持参考时按身份/服装/空间/物体形态分工。[不强制人物三视图](https://github.com/mariozhaofan-pixel/script-visual-asset-compiler/blob/aefeca02d4201a482c1bcaae3a8ef91d2e451da4/skill/script-visual-asset-compiler/SKILL.md#L301) · [按视图生图与依赖顺序](https://github.com/mariozhaofan-pixel/script-visual-asset-compiler/blob/aefeca02d4201a482c1bcaae3a8ef91d2e451da4/skill/script-visual-asset-compiler/SKILL.md#L403)。

本仓没有独立 `.py/.js/.mjs/.ts/.sh` 执行代码；可选 CLI/画布 payload 是蓝图和宿主调用指引，非已内置提交执行器。尤其 LICENSE 明确仅许个人评估、私人学习、非商业内部测试，禁止未经书面授权用于商业产品、SaaS 和再分发。**只纳入研究，不复制其正文、模板、规则或衍生包到本产品。** 可独立表述通用问题和设计结论；若未来确要采用具体内容，先取得授权。[受限使用许可](https://github.com/mariozhaofan-pixel/script-visual-asset-compiler/blob/aefeca02d4201a482c1bcaae3a8ef91d2e451da4/LICENSE#L1)。

## 5. jimeng-huangbai-skill：排除出“标准可安装 skill”推荐

此 commit 仅 README、Cover.md、Product Ad.md、Short Drama.md，未见 `SKILL.md`、独立执行脚本或 LICENSE。Short Drama.md 带 YAML 描述，内容是角色设定→确认→12 秒高密度分镜→视频提示词的对话规则。可以作为 Markdown 提示词资料研究，但不能将其表述为已核验可直接安装、可执行完整漫剧流水线的 skill。README 强调参考图必须真实作为输入，这一规范本身没有脚本实现证明。[仓库内容与引用约定](https://github.com/huangbai-AI/jimeng-huangbai-skill/blob/edff588b8521ddf5f92af5a30761f2c4e33c0497/README.md#L5)。

## 对用户问题的落地判断

1. **剧本转分镜：**优先研究 shuohao 的节拍来源/对白校验、ai-film 的导演与连续性合同；模型生成后仍需内容审核。
2. **分镜生成资产：**先建立跨镜可复用的角色/场景/道具实体，再按具体镜头需要补造型、视角和状态；不能每镜重新发明角色。
3. **关联资产：**稳定 ID、具体媒体版本、引用用途、真实附件及顺序必须贯通。文字中写 CHR-01 或数据库有关系，都不证明最终 API 收到了对应 PNG。
4. **视频生成：**本路候选中 shuohao 主要止于图像与投产包、ai-film 主要是宿主生产规则，另需可恢复的视频任务执行器。不能由文章或 skill 名称推断一键成片。
5. **三视图同图：**没有统一必需。shuohao 独立锚点派生；ai-film 一张或四张均可；透明原子资产禁止拼图；compiler 不强制人物三视图。应把“资产实体”与“设定表/单视图/镜头首帧媒体”分开。

上述判断只覆盖本轮静态证据；未证实远端服务当前模型能力、生成质量、成功率、耗时和成本。本轮不安装任何候选，也不将其声明的测试数量冒充已执行测试。
