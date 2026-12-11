# AI 漫剧制作链路：两个项目与 GitHub skills 调研

调研日期：2026-12-10。目标是核对“剧本→分镜→资产生成→逐镜绑定→视频”的实现，回答三视图是否必须合在一张图上，并形成可供后续开发取舍的依据。

## 核心判断

**建议以 LocalMiniDrama 的镜头资产消费与参考顺序、zenstory-ai/drama-skills 的文件绑定和生产恢复为重点参考；LingGuo 用于参考工作台关系模型及异步编排。三者都不能根据 README 或静态阅读直接判为可投产或成片质量合格。**

**角色多视图可以合在一张设定表，但不应规定所有资产必须生成一张三视图。** 一张拼图方便审核，具体镜头应该使用合适的身份、造型、视角、状态图；图生视频首帧应是一幅镜头构图。场景需要空间与反打，道具需要形态和状态。详见 [工作流与资产建议](05-workflow-and-assets.md)。

本轮按用户要求分派两名 agent 分析项目、两名 agent 分路搜索 GitHub skills，再由另外两名 agent 独立审核。结论依据固定提交的代码与文档。未安装或运行外部项目、未调用付费生成、未做成片效果实验；“存在实现”仅表示有静态调用链证据。

## 两个项目对照

| 环节 | LingGuo-Drama | LocalMiniDrama |
|---|---|---|
| 固定提交 | `8a6924adf8142678919b4d9a08b9d60c49dcfbed` | `bd826f83df548c5d20b07b39b368454c584ba4ba` |
| 形态 | Go 后端、Vue 工作台、数据库与异步 worker | Electron 本地工具、Vue 前端、Node 后端、本地数据库 |
| 剧本→分镜 | 文本模型生成结构化镜头，返回场景/角色/道具 ID | 文本模型生成结构化镜头，返回资产 ID，区分静态/动态提示词 |
| 资产来源 | 主要先从剧本提资产清单 | 主要先从剧本提资产清单 |
| 分镜资产关系 | 场景 ID，角色/道具多对多，人工可改 | 场景、角色、道具关系，兼有角色库映射 |
| 资产驱动分镜生图 | **断点：请求仅含文字，不传关联资产图** | **有实际取图与参考请求实现**，但去重/截断后不保证所有关联图都发出 |
| 资产驱动视频 | multiple 模式自动附角色/道具图；无自动场景图；后端截4张 | 经典用分镜首尾帧；支持的全能分支按场景→角色→道具取主图；否则确认降级，只用首帧/场景图 |
| 角色多视图 | 没有专门视图模型，单个 AvatarUrl | 默认单张工业角色表，非标准正侧背三视图；没有默认自动裁出单视图 |
| 执行恢复 | 本地任务记录存在，上游任务提交即落盘/续收不足 | 保存 provider task ID，有恢复轮询路径 |
| skill | 未发现 SKILL.md，属于应用 | 有 OpenClaw skill，但部分接口严重漂移 |
| 重跑/版本 | 分镜整批删除重建，无镜头人工锁保护 | 旧分镜软删除，可留下截断候选；主图隐式更新 |
| 重大合成风险 | 本地源路径被加入清理列表后可能删除，静态风险未运行复现 | 缺镜可跳过，合成失败可回退第一段并标 completed；不能作为完整集验收 |
| 许可 | README 声明 MIT，未见独立授权正文，待核查 | 独立 MIT LICENSE |

完整调用链、源文件和固定提交链接见 [LingGuo 详细报告](01-lingguo.md) 与 [LocalMiniDrama 详细报告](02-localmini.md)。上述引用数量均为仓库代码的策略，未核验供应商当前限制，不可当官方模型能力。

## 三个最关键的发现与源码入口

1. **数据库关联不等于生成用了资产。** LingGuo 的 [ImageRequest](https://github.com/LingGuoAI/LingGuo-Drama/blob/8a6924adf8142678919b4d9a08b9d60c49dcfbed/server/pkg/openai/types.go#L27) 只有文字、数量、尺寸；[分镜生图 handler](https://github.com/LingGuoAI/LingGuo-Drama/blob/8a6924adf8142678919b4d9a08b9d60c49dcfbed/server/app/jobs/generate_frame_image_job.go#L160) 未发送角色参考图。后续开发必须验实际请求中的图片、版本、用途和顺序。
2. **有 SKILL.md 不等于文档命令都能工作。** LocalMiniDrama 的 [图片批量接口](https://github.com/xuanyustudio/LocalMiniDrama/blob/bd826f83df548c5d20b07b39b368454c584ba4ba/backend-node/src/routes/images.js#L88) 与 [视频批量接口](https://github.com/xuanyustudio/LocalMiniDrama/blob/bd826f83df548c5d20b07b39b368454c584ba4ba/backend-node/src/routes/videos.js#L69) 直接返回空数组成功。其界面通过逐镜请求生产，自带 skill 需要校正到后端实际版本。
3. **“四视图”函数名不代表四格、更不代表已裁图。** LocalMiniDrama 的 [实际模板](https://github.com/xuanyustudio/LocalMiniDrama/blob/bd826f83df548c5d20b07b39b368454c584ba4ba/backend-node/src/services/promptI18n.js#L1240) 要求 ONE image、非等分宫格，主要是大脸、正背全身、侧脸与服装材质。不能用固定四等分坐标裁切，也不能把镜头四宫格裁切功能误认为角色表裁切。

## 两路 GitHub skill 筛选

| 候选 | 实际覆盖与可借鉴部分 | 边界 |
|---|---|---|
| [zenstory-ai/drama-skills](https://github.com/zenstory-ai/drama-skills) | 剧本/资产/生图词/分镜/视频词/投产/审查分工；真实 REF 文件、PLAN 计划、用途槽位、prepare/confirm/run/collect 与适配脚本 | MIT；本轮未运行或验证远端/效果；建议拆模块借鉴；其 audit 仅审运行证据，媒体质量为 not_assessed |
| [eternityspring/shuohao-skills](https://github.com/eternityspring/shuohao-skills) | 正面锚点派生独立脸/侧/背图，有实际参考附件与版本脚本；分镜来源校验与投产包 | Apache-2.0 + NOTICE；止于图像和投产包，缺图导出只警告，需另接视频执行器 |
| [62656456/ai-film-skills](https://github.com/62656456/ai-film-skills) | 导演、分镜、角色/场景/道具合同；人物一张四格或四张均可 | Apache-2.0及第三方通知；生产 skill 主要是宿主工作流，不是视频 API 后端 |
| [liangdabiao/Seedance2-Storyboard-Generator](https://github.com/liangdabiao/Seedance2-Storyboard-Generator) | 资产 C/S/P 编号、时间轴、参考图片槽位；一张三视图＋大脸的示例 | 文档型 skill，无独立执行脚本，未见 LICENSE |
| [lixiaoxiao9888-create/manju-laoli-skill](https://github.com/lixiaoxiao9888-create/manju-laoli-skill) | 编译/校验/连续性/接线单；区分文字资产、编号计划、已入库 | MIT；明确本包不持图，默认编号接线并未真正上传挂图 |
| [cyuanxv/ai-mandrama-skills](https://github.com/cyuanxv/ai-mandrama-skills) | 三视图、单镜生图/视频、配音/合成操作经验 | MIT；代码块为主，无独立执行脚本；重试逻辑须防重复提交 |

两路共核查 9 个额外候选仓库，其中 8 个含真实 SKILL.md，1 个仅为主题 Markdown；此外单独核查 LocalMiniDrama 自带 skill。第二路的透明角色资产适合图层合成、缺明确许可；`script-visual-asset-compiler` 为受限许可，仅作研究，不纳入产品；`jimeng-huangbai-skill` 不计为标准可安装 skill。固定 SHA、实际 skill 路径、脚本证据与许可证详见 [检索 A](03-skills-search-a.md) 和 [检索 B](04-skills-search-b.md)。实际优先级按用途分工：**整条文件绑定与可恢复投产骨架看 zenstory；独立角色视图生成看 shuohao；导演/资产交付合同看 ai-film；应用内操作与引用编排看 LocalMiniDrama。** 没有一项可据本轮静态证据直接宣称安装后可靠一键成片。

本地已安装 `jimeng-drama` 仅作对照，不把它当成此次 GitHub 新发现，也未确认其公开分发来源。

## 对用户所述流程的建议

建议采用“文字分镜草案与资产需求共同确定→确认可复用资产→生成/审核必要图→逐镜绑定明确版本→按路线生成镜头首尾帧或选择多参考图直出→视频”作为主流程。两个项目均主要先提资产清单再绑定分镜；没必要强制先出齐所有资产图片，也不应为每镜重造人物。

最少保留这几层：角色/场景/道具实体；造型、实例和故事状态；具体媒体版本/视角/审核；逐镜用途和引用顺序；实际请求快照与上游任务 ID。本仓现有 LibraryAsset 系列模型已有相应基础，后续应先核查复用，不直接换成外部简化模型。

生成入口应显示当前镜头要用哪些图、缺哪张、为何受阻、如何补齐；提交按钮持续显示对应动作和后台状态；刷新恢复等待反馈。上游超时先续查，未确认失败不重复下单。旧稿和人工确认绑定保留，新候选通过后再采用。

产出后必须看实际图、实际编码视频及声音，检查身份/数量、空间、动作、道具状态、口型和字幕边界；不能把返回成功、校验器通过、下载成功或合成 completed 当作品通过。先用人物近景、多人道具交接、同场反打三个代表镜头做小样；本轮仅给出该验收建议，没有执行或声称实拍通过。

## 报告与证据

- [01 两个项目之一：LingGuo](01-lingguo.md)
- [02 两个项目之二：LocalMiniDrama](02-localmini.md)
- [03 GitHub skills 检索 A](03-skills-search-a.md)
- [04 GitHub skills 检索 B](04-skills-search-b.md)
- [05 推荐工作流、资产和三视图](05-workflow-and-assets.md)
- [06 独立工程证据审核](06-engineering-review.md)
- [07 独立制作方案与 skill 审核](07-production-review.md)
- 原始仓库快照、GitHub 查询与源文件：`.codex/artifacts/drama-research-20261210/`。

已完成 2 名项目分析 agent、2 名独立搜索 agent、2 名独立审核 agent，共 6 个分工。两项审核合计识别的 3 类表述问题已修订并复核，无新增文档交付阻断。源码风险保留原判断，未冒充修复或动态验收。最终证据定位检查见 `.codex/artifacts/drama-research-20261210/source-verification.json`，核对固定提交文件和行号，不等于联网验证链接或逐句证明语义。
