# 剧本按段续写：授权范围与耐久恢复实现

日期：2026-12-04（UTC）。状态：开发代码已完成本记录的后端验证，未部署，未执行生产迁移、真实模型或媒体生成。本文补充[模块主设计](./screenplay-writing-design-2026-12-04.md)和[历史版本实现](./screenplay-history-implementation-2026-12-04.md)，不替代全剧文学审阅或 40 集真实模型验收。

## 1. 按段继续的实际行为

用户参考中的“生成 Part 2／自动写完剩余段”现在有服务端范围合同。当前段任务按单元逐步写大纲、节拍、正文并分别审核，沿用已有逐单元持久化机制；不会将 10 集塞进一次请求。已通过当前版本审核的内容复用，不重写；手锁、未知或审稿阻断仍会停止。

范围完成显示 `scope_completed`，含义为**所选范围当前稿件已写齐并审核**，不等于全剧完成，不会自动派发全剧 `final_review`。全剧自动入口显式清空范围，才按原有全剧流程推进到最终聚合审核。

本次复用当前数据表；范围保存在每个 `WritingJob.snapshot.scope` 中。上游资料仍可以包括必要全局规划和近期前文，范围限制的是本轮生成、修订、审核与自动后继的目标，不是把必要上下文截掉。

## 2. 前后端合同

```ts
type WritingRunScope = {
  planRevisionId: string;
  unitKeys: string[];
};
```

- `POST /api/screenplays/:id/jobs`：新增可选 `scope`。对象表示绑定的有序单元范围；`null` 表示全剧入口明确清范围。不带字段保留旧接口默认语义，按无范围处理。
- `GET /api/screenplays/:id`：新增 `runScope`，从最近一次自动运行授权读取，值为对象或 `null`。查询不受任务历史面板最近 30 条限制；手动审稿/解析不改写自动授权。
- `POST /resume`：沿用已保存范围，不另接受新的范围。改选范围通过新的显式 jobs 请求启动，避免“继续”悄悄扩成全剧。
- `nextWritingStep(snapshot, scope?)`：第二参允许对象或 `null`，省略时保持原有全剧计算语义。前端为当前段计算首次待办，后继由服务端独立计算。

首次选择一个没有待办的段时，界面应提示“已审齐或存在锁定/未知/上游问题”，不派发无意义空任务。已有范围处于 `scope_completed` 后再次 resume，只保留范围完成状态，不新增文字调用。范围只描述本次授权目标；所有权、模型、预算、未知调用与版本条件仍由现有流程核对。

## 3. 服务端约束

[contracts](/software/ai-comic-drama/app/src/lib/screenplay/contracts.ts) 增加范围 schema、范围与当前规划匹配、范围完成判定。范围必须：

1. 绑定当前全局规划的 revisionId。
2. 非空，最多 300 单元，与三体裁现有上限兼容。
3. 每项属于当前规划，唯一且按实际单元顺序严格递增；不接受外部 ID、重复或逆序。
4. 使用有效的当前骨架与规划审核，不在局部流程中重写全局上游。

[store](/software/ai-comic-drama/app/src/services/screenplay/store.ts) 在排队前验证范围和目标。带范围的请求只允许单元产物，不能把 unitKey 伪装成某集来创建全局骨架、规划或全剧审核。scope 进入输入 hash，因此同幂等 key 不能从 e2 偷换成 e2/e3。所有链式后继显式携带相同 scope。每个新任务保存 `snapshot.auto`；自动授权查询兼容初版有 scope 对象但无 auto 标记的任务。单步操作不能带 scope 对象更改自动授权，单步 scope 缺省/null 不会清掉原授权；仅显式自动全剧请求清空。

[worker](/software/ai-comic-drama/app/src/services/screenplay/worker.ts) 在提交意图/预算占用前再次验证保存范围。规划变更使旧范围失效，提交前安全停止；在途结果提交时也核对范围的规划绑定，不能应用过时范围后继续扩大目标。暂停、预算耗尽与结果未知不丢弃已保存范围；恢复必须重新核对。保存范围损坏时明确拒绝，不能默认退成全剧。

局部状态判定要求所选单元的大纲、节拍、正文均有当前解析、当前版本审核通过，以及全局骨架/规划仍有效。即使选中了全部单元，局部入口也只报 `scope_completed`；只有显式全剧运行才可以产生全剧聚合审核与 `completed`。

## 4. 持久化与计费边界

scope 不重置 workspace 的累计调用预算，也不释放未知调用占用。预算不足时保存当前产物并停止；提高累计上限后，resume 仍从原范围内的下一步继续。关闭页面后的续写由既有 worker 执行，不依赖浏览器循环。

人工修改规划、恢复旧规划或重新解析而产生新的 plan revision 后，旧范围必须重新选择。不能因为集号恰好相同，就把旧授权自动绑定到新人物/新故事规划。计划调整与当前内容的过时规则仍由现有依赖计算处理。

## 5. 验证

新增 [真实 PostgreSQL 范围测试](/software/ai-comic-drama/app/tests/integration/screenplay-scope.postgres.ts)。首次 RED 明确出现：不识别 scope，e2 目标仍调度 e1、snapshot 无 runScope、非法范围未拒绝。实现后最终 **9/9 通过**：

1. 只续写 e2 并审核 e2，不调度 e1/e3，范围完成不触发全剧审核。
2. 预算停止后恢复仍处理 e2；已完成范围再次恢复不新增任务。
3. 拒绝外部/重复/乱序/空单元、错误规划 revision 与范围外目标。
4. 规划更版后拒绝旧范围；显式全剧 `scope:null` 清范围。
5. 暂停恢复保留范围；相同幂等 key 不同 scope 拒绝。
6. 拒绝把单元 key 用于局部范围内的全局规划请求。
7. 领取时发现规划更版，在提交前停止，attempt/预算均不增加，模型未被调用。
8. 局部暂停后手动审稿并新增 35 条手动任务，恢复仍保持旧授权范围，不退化成全剧。
9. 单步请求带范围对象拒绝，避免授权来源歧义。

数据库回归命令（隔离 runner，仅本机 `ai_comic_verify` 前缀库，单 worker）：

```sh
node .codex/artifacts/screenplay-release-20261204/run-postgres.mjs \
  tests/integration/screenplay-writing.postgres.ts \
  tests/integration/screenplay-handoff.postgres.ts \
  tests/integration/screenplay-history.postgres.ts \
  tests/integration/screenplay-scope.postgres.ts --maxWorkers=1
```

首次回归结果 **4 文件、44/44 通过**，约 14.5 秒；独立复核随后补第 8—9 项范围测试并修复手动操作使授权丢失的问题，单文件最终 **9/9 通过**。最终整套回归以总控验收记录为准。测试使用固定产物/审核凭证模拟提交结果；不把它写成真实模型文学质量通过。

受影响合同/文档/展示/生成单测 4 文件的 59 项通过；新增 API scope 回归在修复测试 mock 的空返回后，API 文件最终 **9/9 通过**。API 验证 scope 对象/null 均原样转交服务端、空范围被拒绝。测试 mock 修复未改变业务返回行为。

本次顺带给历史测试的脚本数组补显式元素类型，避免隐式 any；未自行并发启动全量构建或类型检查。浏览器 Part 交互、最终构建和独立实现审查由总控统一记录。独立复核还发现页头在单步审稿后 idle 状态可能把“继续本段”派为全剧，已交前端修正为存在 runScope 时调用 resume；其验证以总控记录为准。
