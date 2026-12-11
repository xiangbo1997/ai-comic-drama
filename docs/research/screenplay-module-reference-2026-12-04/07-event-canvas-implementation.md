# 人物事件画布：首版实现与验证

日期：2026-12-04。本报告记录用户授权开发后新增的事件编辑首版，区别于前述静态研究。只记录本次实际代码与组件浏览器验证，不表示真实模型或整部40集成稿验收。

## 1. 已实现的用户操作

进入“全剧规划→人物事件”，按人物或单元筛选事件，点击已有事件打开侧栏。可修改当前schema实际支持的动作主体、动作、对象、结果、道具及参与人物。eventId与unitKey只读，不通过改名或换集号破坏故事线/关系线引用；广告保留口播者与产品ID。

保存使用既有`PATCH /api/screenplays/:id/artifacts`，指定同一个plan artifact及开始编辑时的工作区版本，**同时保存完整JSON人工原文与一致的结构content**。旧原稿保留在revision历史，保存后锁定整份全局规划，结构投影待解析、旧审核和相关下游需重新核对；不是节点级锁。界面明确告知JSON原文、全局锁及复审边界。

当前只编辑已有事件，不新增或删除人物/事件，不增加schema没有的objectId、location、time，不宣称自由拖拽或自动布局。因果、资金、人物知情与现实机制仍需独立审稿；schema合法不证明剧情质量。

## 2. 原稿保护

- 未保存时拒绝切事件/视图/筛选，提供“放弃事件修改”明确操作；父工作区接收dirty标记并阻止生成与切阶段。
- 保存CAS冲突保留本地输入及原基准版本，不使用新快照悄悄覆盖手稿。工作区后台更新时显示版本提示。
- 未编辑状态随远端当前事件更新；已编辑状态保留本地事件草稿，即使后台轮询移除了同ID事件，侧栏仍可读取及放弃。
- 当前规划结构投影过时时不继续编辑，先解析当前原文。资料变更导致审核stale仍由服务端依赖门禁处理，不在本地假标通过。

实现文件：[WritingStoryCanvas.tsx](../../../app/src/components/screenplay/WritingStoryCanvas.tsx)、[WritingEventEditor.tsx](../../../app/src/components/screenplay/WritingEventEditor.tsx)。父工作区的全局dirty回调由另一实施agent接入，未并发修改同一文件。

## 3. 实际验证与故障修正

新增独立组件浏览器测试：[screenplay-events.spec.ts](../../../app/e2e/components/screenplay-events.spec.ts)，复用375px移动端fixture与API mock，不连接生产数据库、不提交真实模型或媒体请求。

```sh
cd /software/ai-comic-drama/app
pnpm exec playwright test --config playwright.components.config.ts screenplay-events.spec.ts
pnpm exec eslint src/components/screenplay/WritingStoryCanvas.tsx src/components/screenplay/WritingEventEditor.tsx e2e/components/screenplay-events.spec.ts
```

最终结果：浏览器**6/6通过，16.0秒**；scoped ESLint通过。覆盖完整JSON与结构同存/稳定ID、未保存切节点与生成阻断、CAS保稿、人物筛选、dirty远端删事件保稿、clean远端更新同步及后续保存不回写旧事实。

两个轮询案例先出现真实失败：远端删事件使侧栏卸载丢输入；clean侧栏没有同步远端修改。分别用保留编辑中事件状态、稳定序列化事件与dirtyRef同步修正。RED截图/trace留在`.codex/artifacts/screenplay-events-20261204/red/`。另外初次测试曾有选择器名不符和端口占用，属于测试环境/定位错误，不计成功能RED证据。首次lint抓到render读ref，已改为React state承载展示状态并重跑全部6项通过。

原有服务端人工编辑合同负责锁定、不可变revision、下游stale与任务暂停。上述6条只验证前端交互与请求合同，不能替代真实DB对保存事务的验证；主交付应将两类证据分别引用。此子任务未运行全量测试/构建，最终类型与隔离构建由主agent统一执行。
