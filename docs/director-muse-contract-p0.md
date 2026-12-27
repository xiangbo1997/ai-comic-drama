# 导演与 Muse 交接协议 v1 和 P0 实施清单

2026-12-26 · 本次授权仅到 P0。19 键是 P1 的发布契约，P0 只扩展身份、空间、实物、首尾和检查所需的内部字段。P2 的实测结果在产生前始终缺证。

## 01　发布边界

同一项目、剧集、剧本修订、分镜修订、原段、镜号共同定位原稿。封套保存 schema_version、project_id、script_revision_id、storyboard_revision_id、segment_id、source_hash、source_lines、locked、continuity_group_id、cast、layout、references、shots。摘要绑定内容与版本。服务器按账号复核，不能凭客户端 ID 取得资产。应用保留驼峰，交接适配器单点转蛇形。所有时码为镜内毫秒，区间左闭右开。

D 为导演 Agent，M 为 Muse Agent。下表“改”指谁能提议变更。D 改动须形成新修订并尊重人工锁。原始对白只能由作者在上游新稿调整。M 对全部 19 键只读，可在独立任务中选引用子集、编排时间、绑定费用和提交回执。改动创作设定必须退回 D。每个键发布时均必填，空数组和显式 null 只用于表中允许的语义。草稿可缺，缺失一律先 PENDING，确认冲突为 FAIL。未知版本、越权、类型错误、占位 ID 均不可提交。

|字段|数据类型|必填|数据来源|归属|改|校验|缺失处置|
|---|---|---|---|---|---|---|---|
|episode_id|ID|是|原剧集 episodeId|D|不可|与修订的所属集一致|重读剧集|
|scene_id|ID|是|scene.id|D|不可|原集内存在，区别于地点|定位原场|
|shot_id|ID|是|shot.id|D|不可|修订内唯一，拆任务保留原号|退回原镜|
|character_ids|ID[]|是|人物档案、出镜与发言并集|D|D|去重，档案唯一，含画外角色，空镜无发言才可 []|补人物映射|
|location_id|ID|是|地点资产实例|D|D|匹配布局及连续组，场号不能代替|补地点绑定|
|prop_ids|ID[]|是|项目实物实例|D|D|同物同号，多件分号，无物可 []|补实物登记|
|reference_image_ids|ID[]|是|已批准媒体清单|D|D|所有权、用途、版本、可用性逐项校验，只有明确无需图才可 []|列出缺图用途，禁编造|
|duration|整数毫秒|是|endMs − startMs|D|D|大于零，覆盖表演与发声窗，区别于申请秒和实测毫秒|重新计时|
|shot_type|string|是|shotSize|D|D|非空原景别，可含景别变化|补景别|
|camera_position|Camera|是|cameraPosition、camera、轴线|D|D|锚点有效，换轴有依据|补机位及轴线|
|initial_state|Expected|是|导演 stateBefore|D|D|边界为 start，匹配上镜末态和本镜清单|逐人逐物补入镜状态|
|action_sequence|Action[]|是|actionRefs、原动作、表演|D|D|按时序，执行人、接触对象和手别有效，无动作可 []|回查动作行|
|dialogue|Line[]|是|原句及署名、原稿行|D|原话不可改|逐字核对，事件不重不漏，静默 []|回查原稿，不能当静默|
|speaker_id|ID 或 null|是|逐句角色去重推导|D|仅派生|恰一位填 ID，静默或多位填 null，逐句 ID 权威|重新推导，歧义待核|
|audio_mode|native 或 post_dub|是|导演声音策略|D|D|后配分流另记原因与授权，不覆盖原值|补声音策略|
|ending_state|Expected|是|导演 stateAfter|D|D|边界为 end，动作完成且与后继相容|补镜末状态|
|previous_shot_dependency|Edge[]|是|导演接续及原镜顺序|D|D|前驱真实、同版、无环，首镜或有据重置可 []|核对前驱及尾帧|
|next_shot_dependency|Edge[]|是|前驱边反向索引|D|仅派生|双向一致，末镜或有据断开可 []|重建索引|
|generation_risk|Risk|是|导演八项评估及预检|D|仅重算|计数核对实体，难度有理由，M 另加通道风险|重新评估，不能默认低风险|

## 02　嵌套类型与证据

以下为传输结构定义，未加 ? 的成员必填。ID 为非空且在所属作用域可查的字符串。Text 为非空原文或说明。int 为非负安全整数。[] 表示数组。nullable 只在明确不适用时使用。unknown 或不完整证据只能用于草稿。媒体 ID 与槽号分别保存。

```ts
type ID = string
type Text = string
type int = number
type Span = { start_ms:int, end_ms:int }
type Evidence = { source:"script"|"director"|"media"|"review", ref:ID, field:Text, span?:Span, excerpt?:Text }
type Camera = { anchor_id:ID, direction:Text, axis_id:ID, side:"A"|"B"|"neutral", projection:Text, movement:Text, axis_change_reason?:Text }
type Layout = { location_id:ID, revision_id:ID, anchors:{id:ID, name:Text, relative_to:ID|null, region:Text}[], zones:ID[], cameras:ID[], key_light:Text }
type Person = { character_id:ID, look_revision_id:ID, costume_id:ID, anchor_id:ID, position:Text, screen:"left"|"center"|"right"|"out", facing:Text, gaze:Text, pose:Text, left_hand:ID[], right_hand:ID[] }
type Grip = { character_id:ID, hand:"left"|"right"|"both" }
type ObjectState = { instance_id:ID, holders:Grip[], contacts:Grip[], phase:"placed"|"touch"|"held"|"shared", position:Text, orientation:Text, open:boolean|null, state:Text }
type State = { location_id:ID, layout_revision_id:ID, characters:Person[], props:ObjectState[], background:Text, light:Text }
type Expected = { kind:"director_expected", boundary:"start"|"end", state:State, evidence:Evidence[] }
type Observed = { kind:"muse_observed", boundary:"start"|"end", candidate_id:ID, media_hash:ID, time_ms:int, state:Partial<State>, evidence:Evidence[], review_id:ID }
type Action = { id:ID, lines:int[], actor_ids:ID[], prop_ids:ID[], hand:"left"|"right"|"both"|"none", span:Span, before:Text, action:Text, after:Text, safe_cuts_ms:int[] }
type Line = { line_id:ID, source_line:int, original_label:Text, text:Text, speaker_id:ID, delivery:"onscreen"|"offscreen"|"narration", lip_sync:boolean, listener_ids:ID[], voice_ref_id:ID|null, span:Span }
type Edge = { from:ID, to:ID, inherit:Text[], tail_required:boolean, allowed_changes:Text[], reset_reason?:Text }
type Level = "low"|"medium"|"high"
type Risk = { level:Level, people:int, speakers:int, actions:int, props:int, motion:Level, lip_sync:Level, camera:Level, continuity:Level, reasons:Text[], separate:boolean, post_dub:boolean, post_text:boolean, checks:Check[] }
type Check = { shot_id:ID, previous_shot_id?:ID, field:Text, status:"PASS"|"PENDING"|"FAIL", reason:Text, evidence:Evidence[], remedy?:Text }
type CandidateReport = { task_id:ID, attempt_id:ID, candidate_id:ID, media_hash:ID, director_hash:ID, actual_duration_ms:int|null, observed_start_state:Observed|null, observed_end_state:Observed|null, checks:Check[], repairs:{ issue_id:ID, shot_id:ID, before_id:ID, after_id:ID|null, action:Text, reviewer_id:ID, at:Text }[] }
type ShotTask = {
  episode_id:ID, scene_id:ID, shot_id:ID, character_ids:ID[], location_id:ID,
  prop_ids:ID[], reference_image_ids:ID[], duration:int, shot_type:Text,
  camera_position:Camera, initial_state:Expected & {boundary:"start"},
  action_sequence:Action[], dialogue:Line[], speaker_id:ID|null,
  audio_mode:"native"|"post_dub", ending_state:Expected & {boundary:"end"},
  previous_shot_dependency:Edge[], next_shot_dependency:Edge[], generation_risk:Risk
}
type AssetRef = {media_id:ID, asset_id:ID, revision_id:ID, variant_id:ID, hash:ID,
  purpose:"identity"|"costume"|"space"|"composition"|"prop", required:boolean}
type DirectorPacket = {
  schema_version:1, project_id:ID, script_revision_id:ID, storyboard_revision_id:ID,
  segment_id:ID, source_hash:ID, source_lines:int[], locked:boolean, continuity_group_id:ID,
  cast:{id:ID, name:Text, aliases:Text[]}[], layout:Layout,
  references:AssetRef[], shots:ShotTask[]
}
```

人物可见名单、听者与声源分开。旁白使用经确认的旁白身份。反打改变投影不自动等于实地换位。布局以病床、窗、门、桌等固定锚点为准。两人共持一物用一个实例和两条握持记录。手与实物反向核对，接触不等于接过，出框不能视作消失。纸面精确文字单列后期层。

导演状态只写分镜修订。实测状态只写独立候选报告，初始为 null。不得从导演预期回填。候选未选定、摘要过期、证据不充分、必要字段缺失均不允许继承。实测与预期冲突须保留两值和证据，复核或局部修复后重新核对。原报告留存。P0 只做计划连戏，不签发成片合格结论。

## 03　检查与分阶段测试

三态按 FAIL 优先于 PENDING 优先于 PASS 聚合。PASS 需要本镜及适用衔接的正向证据。PENDING 表示信息不足，列镜号、字段、补充途径。FAIL 表示有明确矛盾，列证据、前镜、预期与实际值。两者均禁止自动正式生成。预览、核对、历史回放与旧回执查询仍可用。修订后重验当前镜及受影响后继，不按卡片完成时间推断已核。

P2 按候选保存实测时长、身份、服装、场景、表演与动作、道具、对白、说话人、声音质量、口型、前后连戏。媒体探测可证明时长及轨道存在。对白逐字对齐、声纹与人脸、服装、手部、物体跟踪和口型偏移只在证据充分的适用范围给结论。表演意图、遮挡、声源归属和模型不确定项送人工。每项含镜号、时段、关键帧或听审片段、判定来源、版本和人工结论。未检测不得通过。音频独错沿用画面并另建配音候选。画面错误只替换最小受影响任务，复核边界后再采用。

测试分账。保留原 23 文件 262 项。P0 增加剧本到分镜、结构状态到画板及阻断的本地链路，冻结原集做反例和隔离正例。P1 在隔离数据库走两 Agent、19 键、编译、核价及模拟供应商请求。P2 增加回执、候选质检、人工待核、音频分流与局部替换流程。真实 Muse E2E 另列，只有授权预算、样本和范围后才能发起。须留请求摘要、供应商回执、实片时长、审核、返工和成本，模拟、历史回放及跳过均不能计入真实通过数。

## 04　P0 技术实施清单

1. 先写失败用例。覆盖正式名、唯一称谓、同名歧义、同角多人、画外电话、旁白和无对白。episode-cast 与 timed-storyboard 共用身份判定，保留原署名及逐字对白。
2. 扩展 timed-storyboard-direction 与 video-board-direction 的可选结构。复用 stateBefore/stateAfter，增加地点、连续组、锚点、人物实地位置、实例、手别和共持。旧稿缺项仅显示待核。导演入口接收状态，画板导入保留来源。
3. 在 shot-continuity 和 video-board-continuity 保留原提示，增加逐镜三态报告、场内跨卡与同地点跨场检查。识别人物和实物冲突。无动作依据的跳变须阻断。
4. 在原工作区显示镜号、原因与补充入口。正式生成在服务端重算，不能相信前端状态。旧稿仍可查看、预览和核对。不得修改旧回执、历史版本、模板和人工锁。
5. 用第 10 稿、分镜及冻结画板第 2 版验证 5 场 12 卡 77 镜、32 句、4 次嫂子署名。回放检查左右换位、握手、单据与凭据问题，区分原始记录和人工标注的测试证据。记录 PASS、PENDING、FAIL 及未验证范围。
6. 验证单测、链路、类型、静态检查与双端交互。回退时保留扩展读取与历史回执，只撤回新增写入和入口，已阻断任务不得自动补发。无数据库迁移。P0 验收未达标不得推进 P1。

## 05　P0 的实际存储位置与限制

- 扩展 TimedStoryboardRevision.document 内镜头的 castIdentities、speakerId、stateBefore、stateAfter。演员位置由地点、连续组、固定锚点、相对站位和画面方位组成。作者可以核对左右、转场、换轴和移动依据。实物为单持时沿用 holder 与 hand，多方共持在同一个实例填写 holders，明确放置用 hand=none 或空 holders。角色与实物的编号不作为图像及声音授权。
- 画板在 direction.shots[].continuityPlan 留下原署名、原句、出场表、道具清单、原动作及前驱镜号。计划版本为 1，不等同于 P1 的外部完整 19 键协议。生成前按完整画板重新计算，阻断理由只附到受影响的选中卡。原始纯手工、没有导演来源和计划的卡沿用原流程。
- 新保存回执 VideoBoardOperation.receipt.continuityReview 按画板版本保存逐镜证据、冲突、前驱和上版号。可根据镜号与版本比较修订前后，原片质检与返工记录在 P2 另建。原始旧稿没有可靠的结构化交接时需在分镜补足并导入新版本，不允许按自由文本自动签发通过。
- 已经提交、带上游任务号的回执仍按原号续查。旧版未下单或失败重试会核对下单时冻结版本。缺证的导演任务需重新核对后另行确认费用。不得把通过计划检查视作获得付费授权。
