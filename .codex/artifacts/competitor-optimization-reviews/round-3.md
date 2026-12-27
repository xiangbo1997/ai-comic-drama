# 第 3 轮文档审核

审核日期：2026-12-15。审核重点为架构可行性、数据一致性、任务状态、版本绑定、幂等、租约、Provider 能力和媒体引用。

## 结论

主文档方向与当前代码基础相容，尤其是复用现有任务、Provider 和工作流记录的原则。当前项目已经存在多套不同成熟度的任务协议，文档需要把“统一语义”和“新建字段”区分清楚，避免实施时再创建第二套队列或把已有能力全部迁移造成高风险改动。

## 必须修正

1. **GenerationTask 目前没有全部目标字段**。`GenerationTask` 只有 `type/status/input/output/error/cost/projectId/sceneId` 和时间字段。`operationId`、幂等键、租约和来源版本并非它的统一字段。文档应明确 P0-1 是先建立跨域适配和逐类迁移策略，不应直接宣称给所有表一次性补齐字段。

2. **当前已经有带幂等与租约的域模型**。`WritingJob` 已有 `idempotencyKey`、`inputHash`、`baseVersion`、`dependenciesHash`、`runEpoch`、`fence`、`leaseToken` 和 `leaseUntil`。资产任务也有 `runEpoch`、`fence`、租约和输入摘要。视频板语音和生成相关模型使用 `operationId`、`requestHash`、租约及 `UNKNOWN`。建议把目标写成“统一用户语义和适配层，优先复用这些协议”，避免在 `GenerationTask` 旁边再造 `ProjectTask`。

3. **旧任务回写必须有 CAS 或 fence 规则**。文档写了比较来源版本，但还没有明确事务条件。应补充只有 `sourceRevisionId`、`inputHash`、当前 epoch/fence 和任务 token 同时匹配时才能更新当前指针。未知回执查询不得直接采用旧结果，必须先核对 provider operation id 和来源快照。

4. **WorkflowRun 的 artifacts 不能单独充当版本审计**。当前 `WorkflowRun` 有 `config`、`artifacts`、`currentStep` 和状态，但没有统一来源 hash。建议在上下文读模型中保存来源版本和摘要，并把 workflow artifacts 视为证据引用。这样可以避免把运行产物 JSON 误认为当前业务稿件。

## 建议修正

- P0-1 的实现顺序可写成三步。先定义跨域状态、错误和版本语义，再为已有 WritingJob、LibraryAssetJob、视频板任务和 GenerationTask 提供适配器，最后把页面统一到适配器读模型。迁移期间允许旧任务只读回放。
- Provider 能力矩阵应复用已有 `app/src/services/ai/video-capabilities.ts` 和 `provider-factory.ts`。视频能力已经按模型覆盖协议差异，新增矩阵要扩展图片、TTS、BGM 和价格来源，并保留未命中模型的“不确定”状态，不能用默认能力假装支持。
- 文档中“每个派生结果都保存字段”应补充字段来源和兼容策略。优先为新任务与新版本写入，历史记录以可计算的输入摘要或 `unknown` 标记补齐，不为了补历史而改写旧媒体。
- 媒体引用的校验和、mime、大小和过期时间要与现有上传、R2、本地盘和导出服务对应，清理动作必须受引用计数、历史保留和用户权限保护。
- 任务中心与 Provider 健康聚合应为只读查询起步，避免在页面读取时触发重新探测、扣费或自动重试。

## 架构验收补充

- 同一 `operationId` 并发提交时，只有一个任务获得创建或提交权，其余请求返回已有任务。
- worker 失去租约后，旧 worker 的回写被 token/fence 拒绝，当前任务仍可由新 worker 恢复。
- 当前稿版本推进后，旧任务完成只产生历史结果，不改变当前指针、审核状态和导出输入。
- provider 已提交但回执未知时，查询和人工核对不会新建第二个付费请求。
- 未命中能力矩阵的模型在提交前显示“能力未验证”，由用户选择确认或切换模型，服务端仍保留最终校验。
- JSONB 任务输入和输出包含 schemaVersion 与 inputHash。解析失败保存原始摘要和错误分类，可按原任务重试。
- 任务列表查询不泄露跨用户 projectId、媒体 URL、provider 凭据或操作回执。

## 结论保留

不建议新增平行队列、立即复制竞品的双存储，或为了统一字段重写所有历史任务。最小风险路径是统一语义、适配现有域模型、以版本和 fence 保护回写，再逐步收敛历史协议。
