# Agent 创作模式安全与可靠性审核

审核范围包括 `app/src/app/api/creation-agent/route.ts`、`app/src/services/creation-agent.ts`、结构化需求类型和产物保存入口。审核时间 2026-12-15。

## P0

无发现可直接绕过用户归属读取其他用户任务或将 API key 写入 GenerationTask 的问题。API 在所有读写入口检查登录态，任务 input 只保存配置 ID 和模型 ID，后台再次通过 `getUserLLMConfig(userId, configId, modelId)` 校验配置归属。

## P1

1. **停止与后台写入存在竞态，停止后仍可能完成生成。** `stopCreationRun` 先把任务标为 `FAILED/stopped`，而 `runOneCreationTask` 在每集开始前检查一次，之后仍可能完成 LLM 调用、写入 saving、执行持久化事务并把任务改为 `COMPLETED/ready`。停止请求和检查之间也存在窗口。需要使用数据库条件更新或事务租约，在每个阶段写入前验证任务仍为 PROCESSING 且 output.status 不是 stopped，并让产物事务与最终状态转换共享可验证的 claim。

2. **后台任务缺少跨进程 claim/lease。** `inFlight` 只存在于单个 Node 进程。多个 Web 进程、进程重启恢复或 worker sweep 并发时，多个进程都能扫描同一条 `PROCESSING` 任务并各自调用 LLM、导入剧本和创建 Project。需要 PostgreSQL advisory lock 覆盖领取阶段并持久化 lease/attempt，或使用条件更新将任务原子领取为带 worker token 的状态。

3. **首次对话会被空白默认需求挡住。** 页面初始 `title` 与 `requirements` 都是空字符串，用户可以直接在对话框输入内容。`POST action=chat` 使用 `CreationBriefZ`，其中两个字段均为 `min(1)` / `min(10)`，因此第一条聊天请求在服务调用前返回 400。应为聊天单独定义允许空值的草稿 schema，或在客户端首次发送时填入占位值。

## P2

1. Agent 生成链每集调用一次完整短剧生成和钩子审核，最多 10 集，单次任务可触发大量 LLM 请求。当前只有请求频率限制，没有按集数、用户预算或积分计量，容易造成意外高成本。建议保留集数上限并在启动时展示估算，或将每集拆为可暂停的子任务。

2. 启动时只对 `brief.requirements` 做内容安全检查，标题、受众、风格以及 LLM 返回的剧本与资产文本未经过同一入口复核。生成器自身有钩子审核，但不等于平台内容安全审核。建议在持久化前对待写入文本做安全检查并将失败标为可重试。

3. `readCreationRun` 对历史任务 JSON 直接 `CreationBriefZ.parse`，若旧任务数据损坏会让轮询返回 500。可捕获解析异常并返回 `unknown` 状态及可执行的恢复提示。

## 已检查项

- GET 按 `input.userId` 二次确认，带 ID 查询不会暴露其他用户任务。
- start 使用 advisory lock 按用户和 operationId 幂等，操作标识受字符集与长度限制。
- stop 检查任务 kind 和用户归属。
- API key 不进入 input/output，LLM 配置在后台按用户和配置 ID 重新读取。
- 对话和启动入口接入既有 rate limiter 与本地内容安全检查。
