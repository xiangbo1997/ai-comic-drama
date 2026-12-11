# Seedance 分镜工作流与相关项目调研

2026-12-08。外部证据来自固定提交的 Git 树、文档和代码。内部以 `0927a3f4df24b366446fc7f0807425cceea32a93` 加当前工作树为基线，线上行为引用既有发布记录。本轮为静态调研，供应商当前接口、成本和真实成片质量沿用各自已有证据或记录为待实测。 [目标项目固定提交](https://github.com/liangdabiao/Seedance2-Storyboard-Generator/tree/a00599df82bae19110d0ede2ab69a8ee5400060f)

## 建议优先研究的三个改进

1. **在现有视频制作页按生成段核对逐镜输入。** 把已保存分镜的段内时间轴、每镜独立的素材顺序、声音交接和首尾状态放在一起。采用用户补充的「参考／叙事／约束」作为可复制视频正文的写法。分镜计划仍逐镜提交。可复制的整段提示词供已核实支持多镜段的外部通道使用。
2. **扩展已有制作预检中的连戏信息。** 对同场正反打、关键物品交接、尾帧续接和电话声检查已有参考与计划是否冲突。实际视频回来后用画面和实听复核。第一集开场的红箱在相邻镜中从倒下跳到立起，是已有成片抽帧证据。 [相邻镜待修记录](../../.codex/verification.md#L2023)
3. **给少量困难镜头试用表演和构图方法。** 真人表演可增加可观察的动作细节，宫格参考或局部修补用于构图和动作困难镜头。Seedance 原生视频参考、单请求串多镜和视频延长另行证明接口与质量，再判断是否排期。

## 主项目提供的实际材料

固定提交的 112 个文件包含 91 个 Markdown、19 张图片、一个 TXT 和一个设置 JSON。核心交付是宿主 agent 执行的 Skill、参考手册、剧本、素材生成说明、时间轴提示词和人工制作指南。视频生成步骤使用外部即梦等工具。Git 树中未发现应用服务、视频任务执行器、机器化导出、自动化测试、可重放视频或标准 LICENSE，README 的许可文字为内容供学习与参考。与 11 月曾调研的 `d8eb796` 比较，文件差异只在 README，新增真人演员级表演和汉风工笔链接，移除社区首发链接。 [固定 Git 树](https://github.com/liangdabiao/Seedance2-Storyboard-Generator/tree/a00599df82bae19110d0ede2ab69a8ee5400060f) · [版本差异](https://github.com/liangdabiao/Seedance2-Storyboard-Generator/compare/d8eb796c18ca9d2a6e5880b0b8c0167da4ab6353...a00599df82bae19110d0ede2ab69a8ee5400060f) · [README 工作流](https://github.com/liangdabiao/Seedance2-Storyboard-Generator/blob/a00599df82bae19110d0ede2ab69a8ee5400060f/README.md#L43-L82) · [README 许可](https://github.com/liangdabiao/Seedance2-Storyboard-Generator/blob/a00599df82bae19110d0ede2ab69a8ee5400060f/README.md#L224-L230)

| 做法 | 可取部分与边界 |
| --- | --- |
| C/S/P 素材编号、局部上传槽、对应的时间轴文本 | 业务资产身份与单次请求的槽位分层。同一个角色参考 C02 在《林冲》E01 用作图片 2，在 E02 用作图片 1，显示槽位随生成段及参考用途变化。内部可从资产版本映射到目标通道实际附件顺序。 [E01](https://github.com/liangdabiao/Seedance2-Storyboard-Generator/blob/a00599df82bae19110d0ede2ab69a8ee5400060f/%E6%9E%97%E5%86%B2%E9%A1%B9%E7%9B%AE/%E6%9E%97%E6%95%99%E5%A4%B4%E9%A3%8E%E9%9B%AA%E5%B1%B1%E7%A5%9E%E5%BA%99_E01_%E5%88%86%E9%95%9C.md#L3-L41) · [E02](https://github.com/liangdabiao/Seedance2-Storyboard-Generator/blob/a00599df82bae19110d0ede2ab69a8ee5400060f/%E6%9E%97%E5%86%B2%E9%A1%B9%E7%9B%AE/%E6%9E%97%E6%95%99%E5%A4%B4%E9%A3%8E%E9%9B%AA%E5%B1%B1%E7%A5%9E%E5%BA%99_E02_%E5%88%86%E9%95%9C.md#L3-L23) |
| 段内时间轴和前后帧 | Skill 建议单镜 2–5 秒、单段合计 13–15 秒，README 展示五段各 3 秒。《林冲》样例把 15 秒生成单元称为一集。咱们的一集可以包含多段，先以对白阅读时长和动作完整性定镜长，再按目标通道能力分段。首尾描述适合明确同场续拍、换场和叙事省略。E01 到 E02 的持枪到提葫芦也说明引用前段视频后仍要确认实际接缝。 [README 时间轴与延长](https://github.com/liangdabiao/Seedance2-Storyboard-Generator/blob/a00599df82bae19110d0ede2ab69a8ee5400060f/README.md#L101-L161) · [Skill 分镜规则](https://github.com/liangdabiao/Seedance2-Storyboard-Generator/blob/a00599df82bae19110d0ede2ab69a8ee5400060f/.claude/skills/seedance-storyboard-generator/SKILL.md#L378-L430) |
| 声音与分镜图 | 把画内对白、画外声、内心声、环境声和动作音分开。README 示例含配乐，Skill 的 Seedance 提示建议仅音效，另有后期配音路线。适合将声音写成按镜可选择的制作责任。复杂调度、显示文字或修补可使用参考分镜图，保留普通镜头直接使用资产参考的选项。 [Skill 提示与优化](https://github.com/liangdabiao/Seedance2-Storyboard-Generator/blob/a00599df82bae19110d0ede2ab69a8ee5400060f/.claude/skills/seedance-storyboard-generator/SKILL.md#L323-L430) · [流程案例](https://github.com/liangdabiao/Seedance2-Storyboard-Generator/blob/a00599df82bae19110d0ede2ab69a8ee5400060f/docs/%E6%B5%81%E7%A8%8B.md#L3-L8) |

仓库收录的《墨剑吟》制作复盘记载了人工复核发现的语义断层、接缝生硬、提示执行偏差及局部改动返工。此类记录适合提炼验收项。README 所列素材数量、长度和延长用法是所描述平台的使用条件。业务执行应读所选通道的能力与真实回执。 [《墨剑吟》制作记录](https://github.com/liangdabiao/Seedance2-Storyboard-Generator/blob/a00599df82bae19110d0ede2ab69a8ee5400060f/docs/%E5%89%A7%E6%9C%AC%E5%92%8C%E5%88%86%E9%95%9C.md#L138-L188)

## 相关项目逐项对照

README 直接列出的八个关联 GitHub 项目均核对了固定版本。下表的取舍以当前项目功能及做一个小样的代价为依据。仓库提供的是可阅读的方法或实现，实际画质、成功率和费用没有统一实验数据。 [关联项目目录](https://github.com/liangdabiao/Seedance2-Storyboard-Generator/blob/a00599df82bae19110d0ede2ab69a8ee5400060f/README.md#L7-L37)

| 项目 | 已核对的设计或实现 | 对咱们的用法 |
| --- | --- | --- |
| 真人短剧版 | 人审用资产归档与模型正文分开。台词写进可看见说话动作的段落，段首描述要接住的具体道具状态。快照未见独立许可证。 [真人 Skill](https://github.com/liangdabiao/seedance-storyboard-generator-realman/blob/9d67777ae82a017e5b573cc490151c8b5085be1e/SKILL.md#L12-L82) | 复用现有画内外声与道具状态。把作者审核信息和通道实际收到的文字并列。只有原生口型路线才写入完整原生对白及说话角色动作。 |
| 真人演员级表演 | Skill 侧重可观察的动作细节，区分首帧构图与身份/场景素材参考。经验中的台词估时与镜头数需要针对通道验证。README 提及 MIT，固定提交未见独立 LICENSE。 [表演与输入用途](https://github.com/liangdabiao/realistic-portrait-video/blob/297cd08841fb16fb13bbb4fcbe48f4d1205021f1/SKILL.md#L15-L46) · [许可文字](https://github.com/liangdabiao/realistic-portrait-video/blob/297cd08841fb16fb13bbb4fcbe48f4d1205021f1/README.md#L244-L246) | 用在表演决定剧情读法的镜头，如听完一句话后视线、停顿和握物的变化。估时继续由原文、实际台词和动作共同约束。 |
| DeepSeek Harness 工作台 | JS 可预演命令、素材顺序和提示词字数。单集生成从项目资产节点组装引用，成功下载才保存该次生成节点和提交记录。单独收片要求已存节点，首次下载失败的恢复能力待验证。拼接可跳过缺片。插件的 MIT 范围排除内置上美影 Skill。 [预演、回执和收片](https://github.com/liangdabiao/dsh-seedance-studio/blob/86314e340e68b20a596451a1c25d0d34aca062f7/lib/tools.js#L396-L517) · [拼接](https://github.com/liangdabiao/dsh-seedance-studio/blob/86314e340e68b20a596451a1c25d0d34aca062f7/lib/tools.js#L543-L579) · [许可范围](https://github.com/liangdabiao/dsh-seedance-studio/blob/86314e340e68b20a596451a1c25d0d34aca062f7/skills/NOTICE.md#L3-L10) | 借鉴下单前的输入预演和结果回执。复用本地持久任务，分别报告提交、收片和失败状态。完整集沿用缺镜检查。 |
| 上美影风格版 | 风格在项目级约定线条、色盘等，生图与视频使用长短不同的表达。快照未见独立许可证。 [风格指南](https://github.com/liangdabiao/smy-seedance-storyboard/blob/338a2f9f9b386b49af4580e48f159168b25e8b12/references/%E4%B8%8A%E7%BE%8E%E5%BD%B1%E9%A3%8E%E6%A0%BC%E6%8C%87%E5%8D%97.md#L124-L171) | 由现有风格设置生成原创的媒介规则，给资产与视频共用。先用同角色和两场景比较能否减少色彩、线条和质感漂移。 |
| LEGO Cinematic Remix | 复用原分镜时间结构重建资产。用 A 段末帧与 B 段首帧约束桥接，并提到抽帧校验。快照未见独立许可证。 [Remix 与桥接](https://github.com/liangdabiao/lego-cinematic-remix/blob/99c56d0ee2c54a8b4de528c23a2f124e9128580b/SKILL.md#L357-L379) | 试用于必须连起来的相邻动作。双端约束取决于实际模型支持，桥接片段可单独采用和替换。有意换场用既有剪辑手段。 |
| 汉风工笔版 | 先准备高频核心参考，再按镜头覆盖或返工需要补视角。对画风、声线和后期声轨有专门约定，模型正文的台词组织与真人版不同。快照未见独立许可证。随仓 E01 样片为 15.083 秒、480×832、24 fps、H.264 与 AAC，审核者确认全片可解码，主观画质和听审待核验。 [资产顺序](https://github.com/liangdabiao/han-gongbi-seedance-storyboard/blob/62d34b26ab482f930e457b0bccc05dac24f59f8f/SKILL.md#L235-L245) · [画风与声音](https://github.com/liangdabiao/han-gongbi-seedance-storyboard/blob/62d34b26ab482f930e457b0bccc05dac24f59f8f/SKILL.md#L379-L416) · [样片](https://github.com/liangdabiao/han-gongbi-seedance-storyboard/blob/62d34b26ab482f930e457b0bccc05dac24f59f8f/%E5%88%AE%E9%AA%A8%E7%96%97%E6%AF%92%E9%A1%B9%E7%9B%AE/%E8%A7%86%E9%A2%91/E01.mp4) | 基于已有本集资产用途审核，先确认高频资产，再针对缺项补图。声音模板按通道和后期方案选择。 |
| 白板老师视频 | 脚本按页句配音，以音频实际时长写字幕，同时做多时点拼图和技术诊断。拼图失败仅打印，退出码覆盖部分错误。渲染入口描述引擎分段缓存，本轮依据代码阅读。包装代码采用 MIT，依赖的 Frametell 声明 AGPL-3.0-only。 [质检](https://github.com/liangdabiao/whiteboard-teacher-video/blob/834902a813f9831cb6638aa2d2c5f18b5819cb04/scripts/ftcheck.py#L63-L143) · [配音字幕](https://github.com/liangdabiao/whiteboard-teacher-video/blob/834902a813f9831cb6638aa2d2c5f18b5819cb04/scripts/ftvoice.py#L189-L227) · [渲染入口](https://github.com/liangdabiao/whiteboard-teacher-video/blob/834902a813f9831cb6638aa2d2c5f18b5819cb04/scripts/ftrender.py#L1-L4) · [MIT](https://github.com/liangdabiao/whiteboard-teacher-video/blob/834902a813f9831cb6638aa2d2c5f18b5819cb04/LICENSE#L1-L8) · [依赖许可](https://github.com/liangdabiao/whiteboard-teacher-video/blob/834902a813f9831cb6638aa2d2c5f18b5819cb04/README.md#L311-L324) | 可借配音时间驱动元素出场、确定性局部重渲和画面覆盖检查，用于科普已有物理演示。若考虑引入依赖，再核对网络使用与分发义务。 |
| 数字人口播 | 指定 fork 的工作流给出预算、首段验证、分段生成与重拍、抽帧转写和字级对齐。生成脚本默认干跑，实际任务写 manifest，已有成片会被脚本跳过，已下载片段的替换流程待验证。代码采用 MIT，第三方依赖和媒体的使用条件各有范围。 [工作流](https://github.com/liangdabiao/digital-human-koubo/blob/0170c85fa6f1be43228578063d4213c42033a749/skills/digital-human-koubo/SKILL.md#L50-L74) · [分段脚本](https://github.com/liangdabiao/digital-human-koubo/blob/0170c85fa6f1be43228578063d4213c42033a749/skills/digital-human-koubo/scripts/generate_segments.py#L88-L165) · [MIT](https://github.com/liangdabiao/digital-human-koubo/blob/0170c85fa6f1be43228578063d4213c42033a749/LICENSE#L1-L8) · [第三方许可](https://github.com/liangdabiao/digital-human-koubo/blob/0170c85fa6f1be43228578063d4213c42033a749/THIRD_PARTY.md#L3-L16) | 可借先验证一段、按段重拍的设计、转写辅助对稿和字幕定位。转写证据限于台词文本。音色、口型、说话节奏与表演要看听实际成片。 |

### 对判断有影响的二级关联

- **dsh-realman-studio** 支持在请求或当前集配置的引用中显式指定集号，解析为视频节点交给通道。其提示词可从显式参数、项目 JSON 或 TXT 读取，并有 MD／TXT 正文比对。我们可以用已保存分镜形成同一份导出依据，在回执里标实际来源。引用整条视频与咱们解码上一镜实际尾帧是两种输入。 [分集界面](https://github.com/liangdabiao/dsh-realman-studio/blob/cf7a6f0e20c152a2304d9d7a422c6675ca8636e6/README.md#L46-L88) · [生成路径](https://github.com/liangdabiao/dsh-realman-studio/blob/cf7a6f0e20c152a2304d9d7a422c6675ca8636e6/lib/tools.js#L520-L580) · [正文比对](https://github.com/liangdabiao/dsh-realman-studio/blob/cf7a6f0e20c152a2304d9d7a422c6675ca8636e6/lib/tools.js#L302-L317)
- **白板动效和简化版** 分别展示 SVG 逐笔图解配局部动效，以及一拍一图或单画布逐元素生长。Frametell 是有单独许可的渲染依赖。适合借触发时点和逐步展示变量关系的方法。 [白板动效版](https://github.com/liangdabiao/whiteboard-teacher-video-motion/blob/b19409957a9b08a3ae5e779a04f2f42559dc84d8/README.md#L1-L29) · [简化版](https://github.com/liangdabiao/whiteboard-explainer/blob/dfd4c0afa59e9d4ddc42051558a00700eff76e70/README.md#L28-L43) · [Frametell](https://github.com/sitor-ai/frametell/blob/2fe598de06fca09135ddb3750f03c3f7b6a49456/README.md#L126-L133)
- **数字人口播上游与指定 fork** 使用的第三方通道不同。指定 fork 一条对齐路径会把原稿与音频一起发送，验收时应把这种字幕对齐与独立语音识别或实听区分开。 [上游通道](https://github.com/andyhuo520/digital-human-koubo/blob/f661a6c047bb74ea306ef58aeb1d461a52c01871/README.md#L50-L81) · [指定 fork 对齐实现](https://github.com/liangdabiao/digital-human-koubo/blob/0170c85fa6f1be43228578063d4213c42033a749/skills/digital-human-koubo/scripts/assemble.py#L40-L73)

### 工具、平台和案例

- **即梦与 Seedance**。即梦 CLI 安装页可访问，实际生成和账号功能待验证。Seed 官方页面展示文本、图、音频、视频输入与续接。火山方舟 API 文档按 `reference_video`、`reference_image`、`first_frame`、`last_frame` 等角色描述输入。即梦 CLI、火山方舟与现有 Muse 分别使用自身的实际接口和配额。 [即梦 CLI](https://jimeng.jianying.com/ai-tool/install?from_page=explore) · [Seed 官方页面](https://seed.bytedance.com/en/seedance2_0) · [火山方舟 API](https://docs.volcengine.com/docs/ark/create-video-generation-task-api?lang=zh)
- **配音与可替换工具**。edge-tts 是使用 Microsoft Edge 在线语音的社区客户端，可输出字幕。仓库许可中 `srt.py` 为 MIT，其余为 LGPLv3；服务可用性与语音使用权应按实际服务查证。当前项目已有 TTS 配置及合成路径。Claude Code、Codex、WorkBuddy 和 GPT-Image-2、Seedream、Nano Banana Pro 在主 README 作为宿主或可换图像工具列举。 [edge-tts README](https://github.com/rany2/edge-tts/blob/20b70cec97efe37aa250457c5e0b39acf31b5f4c/README.md#L1-L18) · [edge-tts 许可](https://github.com/rany2/edge-tts/blob/20b70cec97efe37aa250457c5e0b39acf31b5f4c/LICENSE#L1-L2) · [主 README](https://github.com/liangdabiao/Seedance2-Storyboard-Generator/blob/a00599df82bae19110d0ede2ab69a8ee5400060f/README.md#L43-L63)
- **文章与演示**。README 提到的北极的树文章无原文链接，《剧本和分镜》有可读的转载和转述。飞书手册入口跳到登录，未取到手册正文。《宫斗短剧效果》原微信链接返回验证码页，仓库案例是可读材料。项目主页本轮静态检查只取得网页外壳，案例及演示链接的实际声画表现仍待观看核验。 [制作记录](https://github.com/liangdabiao/Seedance2-Storyboard-Generator/blob/a00599df82bae19110d0ede2ab69a8ee5400060f/docs/%E5%89%A7%E6%9C%AC%E5%92%8C%E5%88%86%E9%95%9C.md#L5-L26) · [飞书手册](https://bytedance.larkoffice.com/wiki/A5RHwWhoBiOnjukIIw6cu5ybnXQ) · [宫斗案例](https://github.com/liangdabiao/Seedance2-Storyboard-Generator/blob/a00599df82bae19110d0ede2ab69a8ee5400060f/docs/%E5%AE%AB%E6%96%97%E7%9F%AD%E5%89%A7%E6%95%88%E6%9E%9C.md#L58-L91) · [微信原文](https://mp.weixin.qq.com/s/jl0JM-2trQYnJ5eWwarc5w) · [项目主页](https://seedances.liangdabiao.com/)

## 咱们已有的能力与本次增量

| 环节 | 工作树与已有验证 | 本次建议采用的差异 |
| --- | --- | --- |
| 剧本与时间分镜 | 支持已保存来源、集内毫秒、生成段、原文行号、时序文本、声音、道具和连戏。已有制作预检可定位对白时长和改稿后的连戏待办。交接展开 `segment.shots`，逐镜写成制作项目的 `Scene`。 [分镜结构](../../app/src/lib/timed-storyboard.ts#L112) · [制作预检](../../app/src/components/storyboard/TimedStoryboardWorkspace.tsx#L1855) · [文本 ZIP 与 JSON](../../app/src/app/api/timed-storyboard/route.ts#L397) · [逐镜交接](../../app/src/app/api/timed-storyboard/route.ts#L729) | 延伸现有制作预检。在已保存版本上预览选定片段及镜序，显示集内时间与明确标注的段内时间。显示来源版本和原文依据，并按各入口现有审核条件判断是否可交接。 |
| 资产 | 人物、场景、道具、候选用途审核、资产套装及镜头绑定已经进入视频制作。分镜识别可保留逐镜道具起止状态，视频服务读取状态生成动作说明并检查前驱。 [资产状态发布记录](../../.codex/verification.md#L1995) · [视频参考检查](../../app/src/services/assets/shot-video.ts#L413) | 预览时把已选并审核的媒体版本、用途和槽位放在一起。对缺图、未审、状态冲突、参考超限给出解决入口。场景方向只补影响本段的参考，避免按所有场景强制新增图片。 |
| 视频生成 | 本集制作已支持本镜首帧、上一镜实际尾帧、Muse 有序资产参考，Muse 在实际请求中写入逐镜的 `[图N]` 用途。12 月 7 日记录的私有资产通道是 Muse 或 Flow2API，旧 Seedance 异步适配要求公网 HTTPS。12 月 8 日的私有首帧备用路径见下文。旧 `segmented-video` 按模型时长拆一条 Scene 并用实际尾帧续画面。 [视频制作指南](../motion-comic/episode-video-workflow-2026-12-07.md#L8) · [Muse 载荷](../../app/src/services/ai/providers/muse2api.ts#L62) · [旧分段生成](../../app/src/services/generation/segmented-video.ts#L231) · [发布与样片记录](../../.codex/verification.md#L2010) | 每镜展示拟提交的附件和前驱版本，回执注明已确认的实际请求。旧链路可做导演增强，私有资产路径也会整理状态并绑定通道附件。两条真实 Muse 样片的接缝仍有眼部、胸部局部变化和姿态停顿，声音只做技术检测。 [提示词生成路径](../../app/src/services/generation/jobs/video.ts#L658) |
| 剪辑、导出与独立复核 | 可采用镜头视频、排序、裁剪、保存剪辑并做 MP4 和剪映草稿导出。剪辑页已有部分预览标签和缺镜说明，完整集请求会检查缺镜。受控样片已编码，技术回执仍标明画面、完整听审、字幕及封面待审。 [剪辑服务](../../app/src/services/video-edit.ts#L153) · [剪辑页范围](../../app/src/app/%28dashboard%29/editor/%5Bid%5D/video-edit/workspace.tsx#L304) · [编码回执](../../app/src/lib/export-verification.ts#L126) | 让用户从采用的剪辑素材追溯分镜版、参考版和已有生成证据。旧媒体缺回执时明确展示未知。真实镜头衔接仍按实际视频、对白和剪辑结果判定。 |

2026-11-19 曾用研究工作树试做独立「制作包与场记」。当前主线实际整合了参考缺口提示、道具和空间场记、明确 OS/VO 的口型处理。12 月增加了版本化时间分镜、资产和本集视频工作台。本轮建议以这些现有入口承接按生成段的展示和制作预检。 [11 月整合记录](../seedance-pipeline-integration.md#L3) · [12 月节目制作路径](../motion-comic/episode-video-workflow-2026-12-07.md#L1)

## 通用分镜提示词怎么接进现有流程

依据用户补充的《分镜提示词通用模板包》纯文本整理。原始资料标为 `resources/skills/storyboard-media-prompt-engineer-1.0.0` 的 Skill 和六份参考文件。当前工作区及本机常用技能目录未找到这份原始资料，原版三个键仅按用户给出的信息记录。以下采用贴文中的写作法，样例为本报告原创。

### 从同一份分镜生成不同用途的文字

本项目的保存版本、镜头 ID、原文行、时序、动作、声画及连戏字段可用于输出这些格式。作者继续查看结构化分镜和审核信息。视频的可复制正文用「参考／叙事／约束」三段，段间留空行，声音按出场时点写进叙事。通道有独立画幅、附件角色或负向参数时按其字段传入。Muse 为图片数组配用途文字，声音分工仍可保留在作者侧。原包 JSON 只作来源说明。 [分镜字段](../../app/src/lib/timed-storyboard.ts#L112) · [现有分镜文本](../../app/src/lib/timed-storyboard.ts#L810) · [Muse 载荷](../../app/src/services/ai/providers/muse2api.ts#L62)

| 文本用途 | 从现有分镜取什么 | 使用条件 |
| --- | --- | --- |
| **A · 文生视频** | 参考区写无参考图。叙事按动作目的、景别、机位、主运镜、可见反应和结束姿态写入。约束只留最易出错的连续条件。 | 用于已核实支持无图生成的外部通道。单镜生成使用自己的时钟，支持段内多镜时才复制整段。当前本集视频入口按所选模式使用首帧、前镜尾帧或资产图。 [本集画面输入](../../app/src/services/generation/jobs/video.ts#L351) |
| **B · 图生视频与首尾帧** | 每项素材一句话说明用途和范围。定妆图限定外观、服装与体型，宫格可用于格序和空间布局，动作和构图按镜头正文。参考多个格时按行优先指明格范围。 | 首尾帧模式需要通道字段与实际两张图。Muse 可收起始图或资产参考，指定尾帧会被拒绝。宫格也可以只作供作者核对的构图板。 [Muse 输入限制](../../app/src/services/ai/providers/muse2api.ts#L62) |
| **C · 单张静态分镜** | 从已保存镜头选择一个时点，写画幅、人和物、前中后景、景别、主光、材质、视线和固定姿态。画面中必要的招牌或道具文字照录。 | 依构图和物件状态选择首帧候选。对白、声音、运镜和过程进入视频或后期说明。 |
| **D · 宫格分镜图** | 开头注明行列、单格画幅与合成画幅。每格一条静态描述，行优先，空镜标清无角色。候选用格号对应镜头 ID，备用格单独标明。 | 现有入口读取当前短剧的分镜表，固定 3×3，出图走积分流程。按时间分镜选格、与镜头 ID 对应及其他布局均为本次建议。首帧与资产参考有各自入口。 [九宫格输入](../../app/src/app/api/projects/%5Bid%5D/drama-script/%5BscriptId%5D/grid-image/route.ts#L48) · [固定布局](../../app/src/lib/prompts/grid-prompt.ts#L14) |

12 月 8 日的发布记录补充了 Seedance 2.0 Fast 私有首帧备用入口。测试素材完成了约 5 秒的视频，正式镜头调用返回 HTTP 402。这个证据对应首帧路线，整段文本、首尾帧和原生声音按实际通道另验。 [备用入口发布记录](../../.codex/verification.md#L2041)

### 声画、时间和参数的取舍

- **动作与连戏。** 一镜服务一个叙事目的，写出观察到什么、如何反应、采取什么动作、最后发生什么。光向、人物站位、道具持有者和起止状态是跨镜核对项。固定画面优先写可见关系，导演说明保留情绪和原文依据。
- **声音与台词。** 原生有声模式的当面对白写在说话动作旁，音效跟触发动作。画外声、内心声和电话声保留说话方与声源，镜头可拍听者的反应。现有项目的视频提示词默认由后期承担可听对白，按画内说话与景别指示口型。电话声和画外声已有分镜记录，交接到最终口型及配音仍需专项验收。每个请求写一次该镜需要的原文，剧本本来有复述时按来源保留。跨请求拆句时写本镜的原文片段，可用「接着说」提示动作，同时在交接中记录声线、续接点和停顿。经核实支持音色参考时，仅借授权录音的音色或情绪，成片对白使用当前稿。 [原有 OS／VO 处理](../seedance-pipeline-integration.md#L31) · [默认视频口型规则](../../app/src/lib/prompts/video-prompt.ts#L273)
- **时长与短约束。** 每秒约 4 个汉字、30–50 字约束、1–8 字表演提示可作为初稿提示。实际时长优先采用已测音轨或实读，缺实测时按项目当前约 2.5 个汉字每秒的估时并给停顿和反应留时。把剧情要求的字保留为可见道具，同时约束误生成的字幕、水印和参考编号。精确道具文字可由作者提供审核图或在剪辑阶段叠加。 [项目对白估时](../../app/src/lib/shot-timing.ts#L147)
- **通道和负向词。** Wan、HunyuanVideo、LTX-Video 和 CogVideoX 可参考同一套写作法。贴文的语言偏好、480p 或 720p、5 秒、16 或 24 fps、20–30 步、CFG 5–7 是试稿候选值，模型版本和 ComfyUI 的具体节点决定可用字段。本次未逐个实测。通道有负向输入时，只填适合画风和当前镜头的词，例如「水印、参考编号、穿模」。必要的画内文字、卡通风格和有意识的切镜按作品需求保留。比较提示词时可固定同一工作流的种子，换机位从镜头描述或构图参考调整。

### 可复制示例 · 交接表

原创片段。收发室里，许宁发现交接表少了一页，听见电话响后望向门口。蓝色文件夹一直留在桌上。A 的三镜计划是 3／4／5 秒，A 和 B 的声音描述适用于支持原生声音的通道。选择后期配音时，交付稿记录「许宁低声说『少了一页。』」和电话铃的时间，视频正文写该镜的动作、反应与所需口型。

**A · 文生视频整段正文**

```text
【参考】
无参考图，全部用文字建立画面。

【叙事】
镜头1（0–3秒）：收发室中景平拍，轻推。蓝色文件夹平放在桌上。
穿灰色针织衫的许宁左手压住下沿，右手掀开封面。纸边擦响，交接表左上露出两枚订孔。
镜头2（3–7秒）：侧面近景，固定机位。她的食指停在订孔旁，眉头收紧，
低声说：「少了一页。」左手仍压住文件夹。
镜头3（7–12秒）：过肩中景，固定机位。桌边电话响一声，她先看电话，
再望向右侧门口。左手还压在摊开的文件夹上。

【约束】
左上方暖白主光，右侧门口方位一致，蓝色文件夹全程留在桌上。无生成字幕、水印或参考编号。
```

**B · 支持首尾帧的通道正文**

绑定 C 的首帧和尾帧，下面的 3 秒是分镜计划。通道只有更长的时长档位时，另记提交时长，并看片确认结尾是否可留停顿或裁切。

```text
【参考】
第1张是首帧，文件夹合上。第2张是尾帧，文件夹打开并露出订孔。

【叙事】
镜头1（0–3秒）：同一中景，轻推。许宁左手压住文件夹下沿，
右手掀开封面，纸边轻响，动作收在交接表左上露出订孔。

【约束】
连续单镜。文件夹保持在桌面原位，左上方灯光方向一致。无生成字幕或水印。
```

**B · 宫格与定妆参考的通道正文**

适用于已核实支持有序多图及段内多镜的通道。与双帧版分别使用，按实际上传顺序填引用。另有经授权的音色参考且通道支持音色输入时，可在参考区加一句「第1段录音只借声音特征，原录音、波形和原对白均不进入成片」。

```text
【参考】
第1张图是宫格，提供前两格的顺序及收发室布局，每镜按正文单独构图。
第2张图是许宁定妆照，仅提供外观、服装和体型。动作、表情和背景按正文。

【叙事】
镜头1（0–3秒）：中景平拍，轻推。许宁左手按住桌上的蓝色文件夹，
右手掀开封面，露出交接表左上方的两枚订孔。
镜头2（3–7秒）：切侧面近景，固定机位。许宁的食指停在订孔旁，
眉头收紧，低声说：「少了一页。」左手继续压住文件夹。

【约束】
按格序由1到2，保持左上方暖白主光、服装和桌门方位连续。无生成字幕或格号。
```

**C · 静态首帧与尾帧各一张**

```text
画幅16:9。桌沿在前景，穿灰色针织衫的许宁和闭合的蓝色文件夹在中景，右侧门框在背景。
中景平视，暖白主光从左上方打到桌面，哑光纸张与木桌质感。
许宁左掌压在文件夹下沿，右手指尖搭在封面角上，视线落在文件夹。静态。
```

```text
画幅16:9。收发室桌沿在前景，穿灰色针织衫的许宁和蓝色文件夹在中景，右侧门框在背景。
中景平视，略靠近桌面，暖白主光从左上方打到桌面，哑光纸张与木桌质感。
文件夹平放并打开，交接表左上露出两枚订孔，许宁左掌压住文件夹下沿，
右手按住打开的封面，视线落在订孔。静态。
```

**D · 四格构图预览**

```text
2行2列，单格16:9，合成画布16:9。
1. 上左格：中景平视，许宁左掌压住闭合文件夹，右手指尖搭在封面角。静态。
2. 上右格：侧面近景，许宁眉头收紧，食指停在交接表的订孔旁。静态。
3. 下左格：过肩中景，许宁看向右侧门口，左手压在摊开的蓝色文件夹上。静态。
4. 下右格：备用空镜，桌角黑色电话与右侧门框同在画内，无角色。静态。
各格保持桌面、灰色针织衫、蓝色文件夹和左上光向一致。无格号、水印或生成字幕。
```

前三格分别对应镜头 1–3，第四格是作者可选的环境插镜。宫格说明里的序号用于指明格位，生成图中隐藏编号。

另做一条画外声验收时，可在镜头 3 的视线转向前安排「门外同事（画外，轻声）『我去拿。』」，画内的许宁保持闭口并望向门口。选后期方案时由同事的配音轨承担这句话，剪辑时对齐许宁的反应和字幕。

### 此轮模板验收补充

| 检查 | 通过条件 |
| --- | --- |
| 作者稿与模型正文 | 同一保存版按 A／B／C／D 取一致的镜序和来源。A／B 正文三段，段间空行，按声源方案逐字保留该请求需要的对白。C 每张只写定格画面，D 行列数、格序、画幅与目标布局一致。 |
| 参考与镜间连续性 | 分别验证起始图、身份图、格序和真正尾帧的通道实际输入。固定同一场的门、桌和文件夹方位。换参考、改角色用途后从生产侧当前绑定重验。 |
| 声音、文字和时长 | 试一条当面对白、一条电话或画外声和一个声音触发动作，覆盖原生及后期方案。有声与无声镜头按需要写。台词保留原文，实读超时就调整镜长或按语意拆镜。画内必要文字、后期字幕与误印参考编号分别核对。 |
| 真实通道小样 | 能力验证之后，以同一原文做受控对比，记录实际附件、声轨、画幅、时长和请求回执。通过成片帧与实听判断动作、口型、构图、连戏和字幕。 |

## 后续验证顺序

| 顺序 | 做什么 | 按什么判断 |
| --- | --- | --- |
| 第一项，制作信息可核对 | 复用本集分镜与视频工作区，为一个已保存生成段提供只读核对。每镜展示拟提交的独立附件槽、原文、声音交接和时长。外部整段文本使用通道专属槽位和段内时间轴，并携带来源版本或指纹。能力待核实时可阅览制作计划。 | 用集内 15–18／18–22／22–27 秒的三镜验证段内 0–3／3–7／7–12 秒。身份按保存版本、集、场、段组合，覆盖跨场同段号。同一媒体在不同镜中可有不同槽位，包含 Muse 起始图占首槽、资产直出及 Flow2API 只发起始图。两窗口改绑定后提交应重验。复制件只含授权信息，无私有 URL 或凭证。桌面和手机核对反馈，预览和复制为零业务写入、零生成扣费。 |
| 第二项，连续性与声音 | 选同场走位、正反打和关键道具状态变更，包含一次有意换场或时间跳跃。将当面说话、电话／画外、内心声、环境和后期音分清，注明原声及字幕处理方式。 | 对照上一镜实际收尾、下一镜首帧和相邻动作。遮挡、出画和过场可由作者标注。上游保存新版后，仍可追溯制作项目已冻结的旧版。生产项目实际采用新版或资产、镜序、前驱变化后重新核验。审核者能定位轴线、持有者、服装、口型或声音重复的问题。 |
| 第三项，困难镜头和供应商小样 | 授权样稿选一个同场连续动作、一个长对白、一个关键道具、一个明显换场。按问题只试少量表演提示、构图参考、局部修补或目标通道的段级生成。先确认模型、区域、认证、参考输入、计费和回执语义。 | 对照既有逐镜路径，记录首次可采用比例、返工次数、实际成本与等待时长。逐镜查实际编码帧、接缝和对白。交付前再单独完成成片观看、听审、字幕和封面检查。原生延长确认返回累计视频还是增量片段，未知提交以任务回执核对。效果和成本据实记录为试样范围。 |

可用本仓已有的《五十二岁》交接记录验证原文追溯与时长偏差。前三集 23／20／24 镜，计划 127／121／148 秒，原文动作与对白已有逐行验收。首个真实生成试样宜另外选授权清晰、规模更小的素材。 [现有交接记录](../../.codex/verification.md#L2018)

## 适用范围和来源边界

- 主项目的通用工作方法适合用自己的样稿和表达验证。案例中的剧本、服装人设、图片、品牌风格或声音素材的实际再用，需分别核对权利主体和许可范围。
- 官方配置与当前应用通道分开核对。接入原生音视频参考前，应确认允许何种私有媒体、何种格式和时长、区域和账号权限，以及任务失败、未知或计费的恢复方式。尾帧 PNG 续接、首尾帧控制和整段视频延长有不同输入及结果。
- 生活物理目前已按实测音频时长排字幕。白板方法的增量是用句内旁白时点触发机制图解元素、局部重渲受影响的镜头，以及用实际编码多时点核对演示完整性。科普交付须检查科学原文、画面实际演示、成片技术与独立观看结果。 [已有字幕时间](../../app/scripts/science-daily/render.py#L364) · [生活物理系列验收](../short-video/science-daily/series.md)

## 独立审核与修订

- 外部证据审核重新验证主仓和八个直接关联项，抽查固定提交及行号。按源码收窄工作台收片恢复、指定集号参考和数字人重拍能力，补直接许可证及工笔样片的技术解码结果。
- 内部适配审核抽查现有制作预检、逐镜提交、实际素材槽、导出范围和线上记录。修订后明确逐镜拟提交输入、外部通道整段文本和任务已确认回执的来源，补充版本与并发案例，并把成片审核落实到实际画面和听审。
- 模板补充完成后，两位审核者复查写作规则、示例连续性、本地生成入口和声画支持。根据意见统一文件夹的起始状态，补双帧和多图正文、画外声用例，并标注外部生成和当前项目配音的适用条件。
