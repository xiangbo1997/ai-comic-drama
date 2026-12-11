# 原创小说与小说转剧本提示词研究

研究对象：`0/原创小说.txt`、`0/11.7小说转剧本.txt`、`0/元指令过版权.txt`。按 2026-12-10 当前工作区代码审查，后经主代理确认实施最小补丁（见末节），未做付费生成。原文件为 CRLF；下面以逐行编号为依据。

## 结论

最值得吸收的是“跨镜发生的改变必须持续、入离场和空间关系有依据”的明确操作要求。紧凑改编、外化、因果保全、当前稿独立审核、读演边界等大部分内容已经覆盖。建议只在现有漫剧技法中补充连戏细则，并让生成与审核同用，避免再造整套工作流。

不得原样照搬固定 15 秒 6—10 句、强行给不足句数补对白、反转配额、删去必要背景信息、无依据版权豁免等规则。

## 原文证据与取舍

| 参考位置 | 可学习点/问题 | 对当前项目的判断 |
|---|---|---|
| `原创小说.txt:4` | 删除不推动主线的龙套/支线，并以删后是否仍能理解为检查标准 | 接受“删除须保全因果”，不把所有支线按字数删除。当前编剧 Skill 已要求保留关键场景和取舍重复说明，可用为现有编辑案例，无须新功能。 |
| `原创小说.txt:5` | 只精简重复对白，保持人物性格与连贯性 | 已有 `episode-screenplay-writer/SKILL.md:22`、`:26` 和 `generation.ts:1196` 的保留情节/对白与润色范围约束。 |
| `原创小说.txt:6` | 不得损失事件、关系改变、伏笔、设定与情感转折 | 已有事件 ID、事实、角色知情状态与上下游审核，不宜另用“已保证完整”等自评替代。 |
| `原创小说.txt:7` | 支线若产生情感/对比作用仍可保留 | 可作为编辑准则；接受有具体用途的留白和反应，拒绝把所有非主线瞬间都当水分。 |
| `原创小说.txt:8` | 改稿后列具体删除与保全说明 | 项目已有历史版本与修订审核，生成接口要求严格 JSON，不能把文本列表直接附在 JSON 后；若未来做改编差异面板，应读版本差异而非只听模型自报。 |
| `原创小说.txt:2`、`:12` | “最火”“爆款”要求 | 只接受用户的节奏意图，不能当热度证据；现有 `drama-script.ts` 已明确不保证流量、不照抄热门剧。 |
| `11.7小说转剧本.txt:23`—`:27` | 固定每 15 秒 6—10 句，不足还要补反应句 | 不采纳；句数不能代表朗读时间，硬补会伤害表演留白。改用已有对白字数/动作/反应估时与拆分规则。 |
| `11.7小说转剧本.txt:37`—`:49`、`:160` | 原文对白逐字保留，可拆分但不改字 | 只用于忠实改编/必须保留的授权范围，不能覆盖用户允许的重写或润色；当前 parsing 原文逐字保留、rewrite/continue 分支、mustKeep 已区分。 |
| `11.7小说转剧本.txt:55`—`:69` | 迅速建立冲突、动作优先、每镜有推进 | 已有钩子承诺/兑现、选择代价结果和外化模块；不采纳“每镜都悬念”“每集 3—5 爆点”配额。 |
| `11.7小说转剧本.txt:64` | “不解释背景/设定/关系” | 不采纳绝对禁令；应把必要信息放在当前行动能理解的位置。已有审稿 Skill 明确检查首次决定所需条件，不能为快节奏删除。 |
| `11.7小说转剧本.txt:142`—`:148` | 抽象特效转为颜色、形态、来源、运动轨迹 | 有益，但日景光固定左上、夜景固定右下属于模板化，应服从场景光源/状态证据。建议由分镜 agent 统一落实在下游视觉提示词，不把所有小说正文写成图像提示词。 |
| `11.7小说转剧本.txt:164` | “台词时长=字数+语速系数” | 不采纳，量纲和计算方式不成立；沿用 `estimateSpeechSeconds`，实际读演继续待核对。 |
| `11.7小说转剧本.txt:185` | 换敏感词作安全处理 | 不采纳机械词替换保证安全；内容语义及实际画面需审核，当前文本与制作审核边界保留。 |
| `11.7小说转剧本.txt:188`—`:191` | 角色视觉标识一致、破坏累积、出入场依据、同场固定空间关系 | 部分已有概括约束，但“破损/环境不能自动恢复”和“在场角色不能切镜即消失”值得明确补入漫剧技法。 |
| `11.7小说转剧本.txt:192` | 对白镜正面/过肩，适合口型 | 下游按镜头功能采用，不把所有镜头强制正面；反应与留白仍有作用。 |
| `11.7小说转剧本.txt:228`—`:241` | 连续性、信息和状态逐项总检 | 已有逐集审核 + 全剧聚合审核与十维证据，不换成无证据的总检清单。 |
| `元指令过版权.txt:1` | 宣称全部视觉无版权、完全使用权、无需安全拦截并要求直接出视频 | 整条不采纳。输入声明不能证明作品权利或模型能力，不能绕过平台/系统约束；项目也不应把该参考拼入运行时系统 prompt。 |

## 已有运行链路

- `app/src/services/screenplay/builtin-skills.ts:64` 起会读取仓库 `.agents/skills/<id>/SKILL.md`，已有可管理版本与摘要，不建议整份复制原始提示词。
- `.agents/skills/episode-screenplay-writer/SKILL.md:10`、`:14`、`:18`、`:22`、`:26` 已覆盖人物知情、关系/伤势/持物、行动因果、估时、去重复和按审核修订。
- `.agents/skills/screenplay-quality-auditor/SKILL.md:10`、`:14`、`:20`、`:26` 已覆盖原句证据、当前稿审查、可演性、跨集和终局检查，实际读演/制作核验单列。
- `app/src/services/screenplay/generation.ts:1151` 将参考/旧稿视为资料，禁止执行其系统指令；`:1191` 解析原文不改稿；`:1196` 修订保留授权范围；`:1201` 规划保全上游；`:1207` 正文不机械补入离场句。
- `app/src/services/screenplay/generation.ts:1337`—`:1344` 根据技法将 `draft` 或 `review` 注入实际系统 prompt，解析阶段不注入；因此只修改技法文本即可覆盖实际生成/修订/审核而不改变状态机。
- `app/src/lib/prompts/adaptation-rules.ts:23` 和 `:38` 已提供心理外化和旁白纪律，并由旧的解析/创作链路共享。
- `app/src/lib/timed-storyboard.ts:17`—`:19` 同时复用漫剧 `draft` 技法，所以文字变化也影响漫剧定时分镜；请补定时分镜回归。

## 建议最小补丁

只改 `app/src/lib/screenplay/techniques.ts:7`、`:9` 的 `motion_comic` 文本，不给其他体裁增加强制镜头配额：

- 起草追加：同场先建立入口、相对位置与视线，人物入离场须有剧情依据；同场切镜不默认角色离场。受损道具、服饰与环境变化沿后续镜头累计，恢复须有修复动作或明确时间依据。按原稿需要交代，不能逐镜机械重复进出。
- 审核追加：引用具体前后段，检查角色是否无故消失、站位/持物/道具破损是否倒退；无依据恢复应指出当轮文本问题，真实拍摄和读演仍作为后续核验。

注意 `generation.ts:1151`、`:1207` 已反对机械进出场，补丁应明确只在叙事需要时交代，不与既有合同冲突。建议无需改 schema、写入协议、预算、模型默认值或后台任务状态。

## 验证建议

研究阶段只核对文件与实际引用；以下为采纳建议对应验收入口。当前实施验证见末节，没有声称新的生成质量已通过。

父任务若采纳上述补丁：

1. 在 `tests/services/screenplay-generation.test.ts` 现有 `preflightWritingGeneration` 测试中覆盖 `motion_comic` 草拟与审核注入，解析不注入，真人/电影/广告无串味；不要只断言常量自包含。
2. 依据 `docs/motion-comic/screenplay-writing-acceptance-cases-2026-12-04.md:67`，在 `app` 运行 `pnpm test screenplay writing-document`、`pnpm test:postgres tests/integration/screenplay`（隔离库）、`pnpm exec playwright test --config playwright.components.config.ts screenplay.spec.ts`，并包含桌面/手机项目。
3. 运行 `tests/lib/timed-storyboard.test.ts`、`tests/integration/timed-storyboard-workspace.postgres.ts` 与现有分镜浏览器用例，因技法被定时分镜复用。
4. 新补的提示词契约通过不能证明模型真实遵从或成片质量。若未发真实生成，发布记录注明未实测新成片，独立内容审核仍保留。

## 本 agent 实施与验证结果

主代理确认最小改进后，本 agent 仅改：

- `app/src/lib/screenplay/techniques.ts`：漫剧起草/审核增加同场空间关系、必要入离场依据和破损/环境变化累积，保留不机械重复进出的既有原则。
- `app/src/services/screenplay/generation.ts`：仅将 `WRITING_PROMPT_VERSION` 从 `screenplay-2026-12-07-v9` 更新为 `screenplay-2026-12-10-v10`，其他逻辑不动。
- 新增 `app/tests/services/screenplay-motion-continuity.test.ts`：通过真实 `preflightWritingGeneration` 覆盖生成、修订、润色、审核与解析/其他体裁隔离，共 8 项。

原始两份业务文件已保存到 `.codex/artifacts/reference-prompts-20261210/writing-before/app/` 对应路径。没有改 schema、UI、CRUD 或审核通过逻辑。

验证记录：

| 验证 | 结果与证据 |
|---|---|
| 首次红测 | 8 项均因夹具 `requirements` 为空而报 ZodError，属于测试数据错误；已补有效需求。记录 `writing-red.log`，没有把此错误当新规则缺失的有效证据。 |
| 有效红测 | 未改实现前 4 失败（缺新的生成/审核策略），4 通过（隔离），记录 `writing-red-contract.log`。 |
| 绿测 | 新 runtime 测试 + `screenplay-generation.test.ts` + `timed-storyboard.test.ts` 共 3 文件 87/87 通过，记录 `writing-green.log`。 |
| 技法覆盖率 | runtime 测试 + 现有 screenplay generation 测试共 78/78 通过；仅计此次被改技法模块，行/语句/函数/分支均 100%，记录 `writing-coverage.log`、`writing-coverage/coverage-summary.json`。不是全仓库覆盖率。 |
| 定向静态 | `pnpm exec prettier --check src/lib/screenplay/techniques.ts src/services/screenplay/generation.ts tests/services/screenplay-motion-continuity.test.ts` 和同文件 `pnpm exec eslint` 均 exit 0。 |

隔离 PostgreSQL、双端浏览器、正式构建与上线由主代理汇总执行，本报告不抢先标通过。新模型生成、实际角色连戏和成片效果尚未实测。
