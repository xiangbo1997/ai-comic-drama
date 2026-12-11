# 剧本撰写模块：独立实现工程审核

日期：2026-12-04。审核角色：`writing_implementation_engineering_review`，未参与本模块实现。范围：专表迁移、store/worker、HTTP与授权、生成调用边界、Word/文本导出、制片交接、独立服务与现有测试。审核期间源码仍在由实现者修订，本报告区分发现时状态和复审状态。

本次是实际代码的静态及已有回归证据审查，没有调用文字模型、生成媒体、修改业务数据、执行生产迁移或部署；测试用例设计不等于测试已经运行。正式发布还需要root的隔离数据库/并发故障回归、完整构建、真实模型内容与上线核验。独立设计审核的通过不替代本次实现验收。

## 1. 总体结论

实现已经包含专表、逐单元revision/receipt、独立文字worker、显式禁传输重试与私有trace脱敏，不是浏览器循环原型。工作区和引用实体多数读写通过owner及workspace校验；人工编辑保留rawText、对象锁与版本CAS；原稿和候选分开，制作交接也采用唯一凭证及同事务创建。

本轮发现若干可复现P1，已逐条发送root和实现agent。**在下文阻断项关闭并有相关回归前，不应按“审核通过”直接发布。** 审查没有发现需要回滚既有业务数据的改动；新增迁移是纯增表/索引/FK，不包含DROP或既有表数据改写。新worker的生产启用/排空及回滚脚本尚需部署证据。

## 2. 已核实的实现保证

- `store.lockWritingWorkspace` 按workspace advisory lock读owner，跨workspace artifact、reference与候选应用均再限制实际所属workspace。
- `WritingWorkspace(userId,operationId)`、`WritingUnit(workspaceId,key/order)`、`WritingArtifact(workspaceId,kind,unitKey)`、`WritingJob(userId,idempotencyKey)`、`WritingHandoff.operationKey` 有真实唯一索引。
- 模型长调用在数据库事务外；生成入口每次仅一轮，`disableRetries:true`下传LLM facade和OpenAI-compatible/Claude/Gemini provider；意图与预算占用先落盘，未知调用不会自动再发。
- 配置按owner/config/model重新解析，执行前检查User.ACTIVE。工作区变更、暂停与人工锁会阻止旧结果成为当前正文，候选和调用回执保留。
- `WritingRevision`和`WritingReview`分行；审稿来源指纹、实际readManifest和投影状态参与资格，客户端PATCH不能直接填pass。
- `observeLLM`新redactPayload路径替换input/output及错误消息；engine为新模块明确开启redactObservability，不把私有书摘或正文送到Langfuse。
- `writingBody`流式计数限制请求字节；参考资料另有字符/字节/本数限制，正文列表与参考列表不直接返回私有全文。
- Word导出使用`ZipArchive`生成真实OOXML包；所有导出使用捕获的revision清单，不调用AI。制作handoff只交所选单元，不生成场景/媒体。

## 3. 发现与处置要求

### E1 / P1：handoff未复核动态依赖与实际阅读manifest

发现位置：`services/screenplay/handoff.ts`原第64—77行。原实现只检查stored `artifact.stale`和review/revision的两份旧dependenciesHash相等，没有重新计算当前依赖，也未复核readManifest的revision是否仍当前。

复现：已确认正文存在有效旧review；修改其已读取的上游，使动态snapshot返回stale但某条artifact storedflag尚未同步；直接POST handoff并传当前workspace.version，旧条件仍会创建项目。

处置：在同一workspace锁内调用`snapshotWritingWorkspace`取得当前资格，拒绝动态stale、过时manifest、投影非current和review非pass。已有唯一handoff回执可返回旧制作项目，但不得生成新项目。

审核期间root已经加入动态snapshot资格检查，约第55—58行。需要增加真实DB回归：审稿readManifest引用被替换的上游revision而storedflag仍false时，新handoff必须409。

### E2 / P1：全剧最终审核unknown仍可能标completed

发现位置：worker原`autoFinished`只检查全部unit script的pass，没有global最终review和覆盖manifest。`commitWritingResult`在nextWritingStep返回null时以它决定completed。

复现：所有单集script pass；final_review返回unknown，plan当前review因此unknown，nextWritingStep返回null；原autoFinished为true，workspace标completed，掩盖未完成的全局审核。

处置：全剧完成资格必须要求当前plan最终review pass、无unknown、完整script revision/hash manifest及当前依赖。审核期间已改为`writingFullyReviewed`，需核对该helper和增加final_review unknown/needs_review/缺manifest回归，不能只测试scripts全齐。

### E3 / P1：恢复扫描用旧attempt快照，可能把已保存响应误标unknown

发现位置：worker `recoverWritingLeases`原第63—108行。扫描在事务外include最新attempt，锁内重查job但继续用扫描时的attempt.status/response判断。

复现顺序：恢复扫描看到SUBMITTING → 原worker将结果写为RESPONSE_SAVED但尚未commit → 恢复取得workspace锁，仍用旧attempt判断unknown并清lease/status → 原worker的commit不再可应用。已落盘的确定结果成为永久unknown，破坏“已知结果只补提交”的保证。

处置：锁内重新读取最新attempt/response和job状态；只有仍无保存响应才作unknown。恢复已保存response时验证attempt.fence与当前claim资格，安排同一回执的补提交，不重新调用模型。需用真实DB屏障/受控promise回归该竞态，而非只有顺序lease过期样例。

### E4 / P1：模型调用前的确定性失败误作已提交unknown并占预算

发现位置：store.requireAction允许locked稿的revise/polish；UI相关按钮也允许；worker prepareAttempt先写SUBMITTING与budgetUsed++，再调用engine。engine随后在HTTP前因锁稿、缺target、final coverage或context budget预检查失败。

复现：人工锁定script，有review，点台词润色。engine抛WritingGenerationError(candidateText="")，没有HTTP；worker用candidateText真值区分“内容返回”，空串转UNKNOWN且保留预算。用户明明没有调用模型却被要求核对未知费用。

处置：所有纯前置校验在attempt提交意图前执行；至少store禁止locked revise/polish，export纯engine preflight供worker调用，区分submitted unknown和failed_safe。前置失败不产生外部提交意图、不占用模型调用预算、不进入unknown；之后已发请求的网络错误依然保守unknown。

回归：locked润色、缺target、全剧审核缺集、过大context分别验证chatCompletion零调用、无SUBMITTING attempt/预算不增、稿件不改。

### E5 / P1：首次失败候选被当“已有正文单元”导出

发现位置：`lib/screenplay/document.ts:10`只按kind/unitKey选择；store为首稿失败保留虚拟artifact，revisionId/text为空，content={}且candidate非空。

复现：首次script候选结构失败，snapshot有虚拟artifact但无currentRevision；导出script可得到“已有1个正文单元”与{}，违背实际完成统计。

处置：正文导出只计真实current revision和有效非空text；失败候选可单独明确标“候选”导出，但不计已写。根已有document单测应补虚拟artifact/部分集数案例。

### E6 / P1：UNKNOWN需要实际可操作的核对和有风险显式重试

发现时store.enqueue/resume遇任何UNKNOWN永久拒绝，UI只有继续按钮，等于无法恢复。实现者正在增加`acknowledgeWritingUnknown`、`resolve-unknown`接口和UI风险确认；旧unknown attempt及预算保留。

验收：同workspace owner在核对后选择stop或retry并CAS保存，之后显式新attempt才可提交；不得自动重排原unknown。跨owner/跨workspace job ID拒绝，双击同决定幂等。该项需在最终源码和浏览器中复核。

## 4. 其他观察与发布条件

- 扫描恢复测试的userId scope最初只用于claim而未限制recover，审查期间已补filter；生产全局扫描不受影响，隔离测试必须避免不同样例互相抢队列。
- 暂停是“阻止后续单元”的语义，不保证供应商退款；prepare提交意图到实际网络调用间应记录明确状态，不能对用户声称已经取消该次费用。
- 参考书soft-delete保留历史来源但没有30天物理清理任务；若上线文案承诺回收站/清理期限，需补实际能力或明确当前仅解除引用。未发现公开对象下载路径。
- 新专表必须加入发布在途检查，包含WritingJob/Attempt unknown、worker heartbeat与schema版本；旧GenerationTask统计不能证明写作队列排空。
- 全量真实40单元的内容、读稿manifest、独立文学审核、角色/数字/道具/结局仍须验证；本审核不将mock或数据库状态测试冒充长剧质量通过。
- 日后若加入其他LLM provider，必须逐通道验证disableRetries下传及trace脱敏，不能依赖facade参数名就推断所有供应商一致。

## 5. 复审记录

待root及实现者提交上述修复和相关回归后补记。当前状态：E1/E2代码已出现修订，E3/E4/E5/E6正修订或待回归；尚未无条件通过发布。


## 2026-12-04 后续修订与回归补记

用户已授权继续开发。当前[首批实现](screenplay-writing-implementation-2026-12-04.md)新增真实DB回归：动态上游依赖及丢失readManifest阻断交接；全剧unknown/needs_review与末次逐集review预算用尽不能completed；扫描后响应落盘在锁内重读补提交；实际preflight缺目标无attempt/预算/模型；失败候选有效稿导出过滤；未知显式核对保留原attempt预算。列表与详情已统一活跃规划及动态依赖，修复无序输入hash误失效。

本轮合并四文件46项隔离数据库测试通过，另有mock单元及浏览器记录，命令与JSON见`.codex/artifacts/screenplay-development-20261204/`。后续范围授权修复、历史恢复与事件交互见各自实现记录。此补记记录可核对的修订，不将原审核替换成无条件发布批准；真实模型40集、在途发布检查与生产启用仍未执行。
