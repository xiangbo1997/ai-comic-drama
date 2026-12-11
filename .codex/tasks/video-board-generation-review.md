# 视频画板生成链路独立工程审核（首轮）

2026-12-09。审核者 references agent。审核当前新增生成/媒体/采用服务、生成SQL、对应API、asset worker及下游适配。主agent仍在集成，本报告是当前代码快照初审，后续修复须逐项复核，不能视为发布验收通过。

## 结论

**需修复后复核。当前不能记为完整设计已实现或生产可发布。** 下列 P1 影响请求正确性、避免重复下单或历史授权；P2 包含恢复可用性和设计未落实项。

| 编号 | 级别 | 证据和影响 | 所需修复及验证 |
| --- | --- | --- | --- |
| G1 | P1 | generation 先编译正文、后查询 parentResultId，未给编译器前驱尾帧占首槽的偏移；shot-video 会把尾帧作为图1，使正文图号全错一位。 | 调用已新增 `compileVideoBoardPrompt(...,{slotOffset: parentResultId ? 1 : 0})`，执行与快照使用同一编译文。前驱+四图样例协议 `-2` 应为图5，实际附件5张。 |
| G2 | P1 | `videoBoardFailureStatus` 在 submitted 判断前把 HTTP401/403/404 等及“无法读取”等归为 FAILED。已有供应商任务在查询、取片或本地保存错误时会被退款并放开新提交，可导致原任务仍运行却再次下单。 | 已提交仅在供应商明确 terminal failed/error/cancelled 时归 FAILED；查询/下载/本地持久化、授权变化均保留 UNKNOWN，恢复按原ID。覆盖提交后HTTP403/404与媒体读取失败。 |
| G3 | P1 | snapshot 只保存 model/protocol/configId；worker重新读取getUserVideoConfig且默认允许失效指定配置回退。baseUrl/API账号改变后同名同协议模型仍通过，resumeTaskId可能发给另一供应商账号。 | 保存并比较实际通道/账号身份摘要（不得回传密钥）；指定configId使用exact且不存在不回落。端点或账号变化时保留原任务待核对，不得新下单。 |
| G4 | P1 | `readVideoBoardResult` 仅验证本卡 attachments，未检查parentResultId祖先；由已撤审前驱视频取尾帧生成的后继仍可下载/采用/导出。 | 受控递归核对前驱结果当前拥有权、同项目与附件授权，限制深度并防环。父素材撤审后子结果读取、采用与artifact链均受阻。 |
| G5 | P1 | store `validateVideoBoardReferences` 对所有image查LibraryAssetMedia，而上传接口返回 `mediaId=upload:<id>`，导致上传成功后保存与生成404。 | 在store校验可信VideoBoardUpload的user/project/hash，和resolveVideoBoardImage保持一致。上传→保存→刷新→提交及越权ID真实PostgreSQL测试。已向store agent报告。 |
| G6 | P2 | media resolver审核使用 `{purpose:variant.name}`，store审核使用assetVariantScope含axes view/state；有结构化用途的合法资源可能在执行时失败。 | resolver使用可信variant axes的相同scope；按pose/view/state审核fixture验证保存、生成和历史读取一致。 |
| G7 | P2 | 前端UNKNOWN“核对原任务状态”当前只GET列表，未调用服务端resume action；已有upstreamTaskId的UNKNOWN无法继续执行查询。 | 返回canResume并在对应候选按钮调用action resume；无ID明确人工核对，不能盲重投。刷新恢复测试。 |
| G8 | P2 | SQL无generation attempt记录，失败候选没有定向retry，整卡重试会重新提交全部N候选，包含成功项；与设计指定失败项重试及历史attempt不一致。 | 为候选建立不可变attempt与带operationId定向retry，完成旧请求重放、部分成功只重试失败、unknown不重投及不重复扣费。 |
| G9 | P2 | 同一批次同时选择未完成前驱和后继时，prepare直接要求完成parent结果而409；没有持久WAITING依赖子项。 | 实现依赖批次等待/版本绑定后解锁；否则明确该能力未实现，不能称完整批量连戏上线。 |
| G10 | P2 | 上传name仅去扩展名，文件名含@/换行可生成非法alias，上传持久后不能保存；重复上传同名也可能alias碰撞。 | 服务端清理名称并通过同一分配器，前端添加时按当前卡分配别名；覆盖含@/换行/同名文件。 |

## 已核对的合理部分

- writingApi提供身份、封禁、同源与限流包装。生成、列表、upload/result读均有用户/项目约束，图片存私有目录并校验内容哈希，不信任传入objectKey。
- 生成预扣积分与Generation/Candidate在同一事务，board锁内二次检查operationId/请求哈希/当前版本/活动任务。完成后重放同键不会新扣费。
- Candidate队列由数据库SKIP LOCKED领取，leaseToken保护完成写入；租约过期保留UNKNOWN，未静默重投。退款使用已有sourceId幂等机制。
- 原正文、编译文、附件和输入哈希持久保存，worker使用保存快照且再核对媒体。
- 采用按resultId读取历史完成结果，核对私有文件哈希和实际视频轨/首帧解码，timeline版本和操作回执受事务保护；重叠需显式replace/append。
- 下游新增card result私有地址识别，下载仍读取私有哈希校验文件，不把私有URL交给公网下载器。

## 目前验证范围

本轮为代码与SQL静态审核，未执行真实供应商或浏览器/数据库生成验收。新增引用offset的16项单测通过；该单测不代替G1服务端附件实测。未发现密钥明文进入snapshot，但G3仍需通道身份摘要。

声音目前仅保存关联，snapshot固定picture-only，没有完整多角色后期配音/合成。页面如实说明音色不发送，这一点诚实，但不等于1.1所有目标已实现。站位导演/优化的本地候选也不能称AI能力。

## 2026-12-09 16:18 修复后工程复核与真实 PostgreSQL

追加任务已将 generation service/lib 所有权交给本审核者修复。**本轮生成服务范围复核通过，可进入发布联调；不代表完整画板、真实供应商成片或线上已通过。** 初审问题记录保留。

| 问题 | 最新复核 |
| --- | --- |
| G1 附件偏移 | 已修复。前驱/WAITING均使用slotOffset1；真实PG模拟执行验证前驱尾帧+4资源，正文图2至图5、4资源不伪增。 |
| G2 已提交未知 | 已修复。submitted=true除明确终态失败均保留UNKNOWN，HTTP403原ID续查不再次扣费。 |
| G3 通道账户身份 | 指定配置exact=true；核对baseUrl/API key/model/protocol摘要，复核追加authType与extraConfig；账户变化阻止请求。 |
| G4 前驱授权链 | 静态复核已修复。readVideoBoardResult递归核对祖先，防环/深度、同项目。本轮PG未模拟真实媒体撤审链。 |
| G5 上传校验 | store agent已补VideoBoardUpload按user/project/hash校验，其单测/PG报告明确通过。 |
| G6 用途scope | media resolver已复用可信variant axes的assetVariantScope，与store一致。 |
| G7 UNKNOWN入口 | 前端已接resume action，后端canResume仅有上游ID开放；主流程需浏览器验收。 |
| G8 定向候选重试 | 新增Attempt/Retry。真实PG验证只重试失败候选、成功候选不重跑、同retry操作重放不扣费、历史保留。 |
| G9 批次等待 | 已有WAITING。本审核修复同批误用旧前驱、解锁快照竞态、子重试回WAITING，真实PG覆盖。 |
| G10 文件别名 | 上传name清理@/换行，前端通过分配器按本卡分配稳定alias。 |

直接修复 app/src/services/video-board-generation.ts：
1. 退款回写按attemptNumber和FAILED条件，旧attempt退款不能清掉新attempt charged。
2. 完成UPDATE检查leaseToken、attemptNumber、PROCESSING且影响一行后才保存attempt，失租旧工作不产生伪记录。
3. claim外层增加QUEUED条件，避免并发领取旧快照重复执行。
4. 同批前驱必等本批结果；WAITING解锁事务内重查行锁，哈希包含实际parentResultId；有依赖的子重试回WAITING。
5. retry确认轮次仍与已退款旧轮次一致，避免并发其他重试后错误扣费。
6. 通道identity摘要加入authType和extraConfig。

新增 app/tests/integration/video-board-generation.postgres.ts，隔离PG55441、供应商模拟，**11/11通过**。覆盖并发/完成后operation重放、余额不足批次原子回滚、HTTP403 UNKNOWN续查、定向重试与attempt历史、退款竞态、失租不写快照、WAITING尾帧offset、本批不误用旧前驱、前驱失败子重试等待、并发worker单次请求、配置账号变化。日志 /tmp/video-board-generation-pg.log。

测试环境初始beforeAll误指不存在SQL文件已修；真实竞态测试发现隔离库未装退款幂等索引，只清理本用例邮箱 @board-generation.test 的测试积分流水14条，再安装项目既有credit-idempotency-index.sql后通过，未修改生产。初次mock缺firstFrameHash导致tsc错误，补齐返回后通过。

定向TypeScript通过：pnpm exec tsc --project /tmp/board-generation-tsconfig.json --noEmit。Prettier、ESLint、git diff --check通过。真实供应商请求0，不代表完整成片或线上通过。

## optimize API独立初审（16:22）

审核 app/src/lib/video-board-optimize.ts 与 POST video-board/optimize。鉴权、作品拥有权、body限制与候选先返回作者比较已接；没有直接覆盖正文。仍有以下需修复/明确的边界：

- O1 P1：assertVideoBoardOptimization使用数字多重集与引文包含验证，不能保证坐标/事实保真。`O西0.6米`改成`O东0.6米`、`北2.0米`和`南8.0米`互换数字，数字集合均相同，照样通过。现有系统提示要求保留坐标不是程序保证。至少把空间锚点、初始站位、结束状态及坐标片段按原文完整保护，候选改动明确422；普通摄影增强局限可编辑块。
- O2 P1：mention收集排序后只比多重集，允许把不同台词/镜头的图像与音色标记互换；台词保护又只截冒号之后，角色表头可变，因而可能改变台词归属。使用已有引用解析器逐处/逐台词映射，保护每行说话人表头及音色标记，不能只比较排序集合。
- O3 P2：speech用Math.max(fullwidthColonIndex,asciiColonIndex)截取，若对白中含ASCII冒号，保护范围会跳过首个正文前缀。应按首次分隔符位置、保留整条台词和头部，而非后出现的冒号。
- O4 P2：references只做schema parse但未实际使用，不核对候选引用范围/资源映射，也没有内容安全预检、调用计费/幂等契约说明。若产品收费需复用当前LLM任务收费路径，等待/响应丢失时避免无说明重复开销。

当前AI优化仅为作者待采用候选，不能当作已保证剧情、坐标与引用语义完全保真的自动修订。建议先修O1-O3并补回归，再进入发布。voice服务尚未写入时已读lib初稿，待实现后复核，不能先记通过。

## optimize修复复核（16:45）

最新lib改为逐行保护，只允许原镜头行完整前缀后追加不含数字/引号/@的摄影说明，台词整行和说话人、原空间事实不变。解析器按出现顺序比较引用，使用传入references。O1/O2/O3已关闭；4个独立绕过样例（方向、角色、冒号前文、声音归属）均被拒绝，新增保护回归通过。API已增加内容安全预检。

`tests/lib/video-board-optimize.test.ts tests/services/video-board-generation.test.ts tests/lib/video-board-references.test.ts` 26/26通过；本次为纯逻辑与静态API复核，未触发真实LLM。O4中的模型调用费用/请求重放语义仍应随产品现行LLM入口明确，不能声称API具有持久任务幂等。

voice service/API仍未落盘，当前只有lib/schema和任务说明；不能记录完整配音审核通过。

## 16:51 补充权限与租约回归

真实PG扩大为14/14通过。新增三项：祖先上传失效阻止子结果读取、过期租约无任务ID时保留UNKNOWN且不允许resume/retry、他人不能读取或恢复当前作品结果。G4已有数据库证据覆盖上传祖先权限失效。定向TypeScript及ESLint/Prettier再次通过。生成history已补references=完整卡片引用目录，供voice界面读取。日志已更新到artifacts/video-board-generation-20261209。
