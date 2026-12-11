# 统一资产库：独立实现工程审核

日期：2026-12-04。审核者未参与资产库实现。范围为已审核整合设计、37项验收、资产数据/生成/私有存储/API/分镜绑定、旧生成写回、封面与导出集成。本文审核的是当前工作区，不构成生产发布或真实画质放行。

本审核仅新增隔离回归和本报告，未修改应用实现。测试只连接本机 `ai_comic_verify_assets_20261204`，图像传输未实际发出；未读取或输出供应商凭据、调用真实模型、迁移生产或部署。已执行 sequential-thinking；使用项目 taskflow 和 security-review 要求，根 `.codex` 阶段记录由 root 汇总，未覆盖其他分工记录。

## 当前结论

初审及后续复核共发现4项P1：最终外发前的场景绑定重验、旧任务晚回写权、关闭新功能时的历史私有内容读取、导出继续消费过时图/视频。四项均已收到 root 修订并经独立源码及回归复核关闭。当前没有剩余已证实的P1工程阻断；这只覆盖所审实现合同，不代表完整设计范围、真实图像或生产发布已经通过。

## P1-A：最后外发边界需再次核对当前分镜绑定

初始 `recordAssetAttemptActualSent` 对 scene 只按计划中的旧 bindingId 查历史绑定、检查媒体用途与hash。若先通过 scene preflight，再在最后请求提交之前由用户将A绑定切为B，旧A请求仍可通过最后hook并发生供应商调用；返回时CAS不覆盖B只能保护当前图，不能挽回这次已过时的付费提交。

修订后最后hook在计划锁内获取同一 `library-shot` 锁，核对当前 bindingId 和epoch，并再次调用场景源/输入预检。独立 `assets-engineering-audit.postgres.ts` 的A→B用例已通过：旧hook被拒，attempt没有写入localSubmissionAt。该用例不调用网络。

处置：**已按源码和独立回归关闭**。不将此前仅返回时CAS的保护视为等价修复。

## P1-B：绑定之前已启动的旧图片任务仍能覆盖资产镜头

`submitImageJob` 的初始guard能阻止新旧路径混用，但不能追溯已在途任务。初审时 `persistImageResult` 仍直接写 `Scene.imageUrl`，并取消旧 `GenerationAttempt.isCurrent`，没有核对资产绑定当前写权。

独立真实数据库复现：先启动旧 GenerationTask，再冻结资产绑定、把当前图片设为 `/current-asset-image.png`，调用旧任务真实持久化函数，Scene图片被改成 `https://old-task.invalid/late.png`，用例失败。测试没有供应商调用，只调用真实事务和积分流水。

需要修复：持久化阶段获取相同shot锁，非空资产绑定下旧任务仅归档候选，不夺当前图/当前attempt；旧任务失败catch亦不能覆盖新资产镜头状态。旧 `/api/scenes/:id/attempts` 的切图入口需同步明确冻结来源或拒绝绕过，不能只锁UI。

第一次修订已在persist事务中取同shot锁、非空绑定时只归档候选；错误catch也不写资产镜头FAILED；旧attempt切图入口拒绝。独立回归增加直接API调用后，前三项全部通过。

继续复审发现回滚态仍受影响：`legacy-guard.ts` 在功能flag关闭时直接返回false，不查询已经存在的绑定。新增第4项真实PG用例确认，关flag后旧任务仍把当前图覆盖成 `https://old-task.invalid/rollback-late.png`。这属于同一写权问题的回滚分支，不能靠“新入口已关闭”省略已有绑定保护。已再次发给root。

第二次修订将已有绑定保护与新入口flag分开，shot锁不再随flag关闭；旧schema兼容使用to_regclass预探测，避免捕获缺表后继续一个已aborted的PG事务。独立5项PG最新全通过，覆盖A→B最终提交、旧图片晚回、旧attempt直接API切图、关闭flag的旧writer、未安装表的元数据探测及事务继续可用。旧视频入口/提交写回也使用相同绑定保护；其专用资产模型链仍未开放。

处置：**已按源码和独立真实PG回归关闭**。未在生产执行回滚或迁移。

## P1-C：关闭新功能不能使历史私有媒体全部失效

初始两个content路由复用受 `UNIFIED_ASSETS_ENABLED` 限制的 `assetApi`。关flag会使已存入Scene的 `/api/asset-renders/.../content`、历史封面/导出和媒体GET/HEAD返回503，与“回滚只停新工作、历史产物保留可读”冲突。

root已把历史内容读取与新功能启用分开，同时保留会话、owner/hash及private/no-store检查。独立 `assets-engineering-http.test.ts` 2项通过：flag关闭时owner可读媒体/HEAD/Render；无会话仍401且不访问文件。

处置：**已按源码和独立回归关闭**。

## P1-D：新绑定不能继续消费过时图片或被旧视频遮蔽

新资产绑定不会删除旧图片/视频，这是正确的历史保留；但初审时导出仍直接读取Scene当前URL。A切到B但B图未生成时，图片动态漫可继续消费旧A图；B图生成后若Scene还留旧V1视频，完整/混合模式又会优先消费V1，使新资产图失效。

独立导出API回归先证实问题：full模式在B私有图＋旧V1存在时返回200并进入合成，本应明确暂停。root新增服务端当前产物门禁：首发冻结资产仅允许图片动态漫，且当前image的Render必须匹配pointer的当前binding；历史导出重下载仍读取原固定产物，不被这个“新导出”门禁改写。

独立3项API回归通过：full旧V1→409且不进入FFmpeg；motion未有B当前图→409；motion的B图就绪→只传B图且项目旧V1仍保留。

处置：**已按源码和独立API回归关闭**。

## 需保留的依赖与范围边界

- 退款幂等依赖部分唯一索引 `CreditTransaction_idempotency_key`，Prisma schema/db push不能表达它。root已补独立IF NOT EXISTS迁移、worker --check前置核验，service ExecStartPre执行该检查。本审核复跑3项真实PG全部通过：实际索引形状、同attempt六并发只退款一次、迁移重跑不改旧记录。**P2依赖已关闭**；不据此断言生产已安装索引。
- 提取最初是无receipt的同步文字调用；root已补用户/作品/source/config确定的GenerationTask意图、单次上限、原响应保存、成功复用、processing/unknown/invalid不重发。本审核复读并复跑2项真实PG全部通过：六并发同输入只有一次mock外发，成功后读缓存；unknown刷新不重发，来源变化产生新的单次receipt。**P2恢复合同已关闭**。它仍是同步HTTP入口＋耐久receipt，不冒称浏览器关闭后有独立文字worker调度。
- 新库当前使用私有本地内容寻址存储，不表示旧public R2/uploads已转私有，也不表示R2私有上传、供应商短签交付完成。Grok私有参考和未适配协议明确阻断是正确边界。
- 当前已有图片动态漫/封面/ZIP的私有输入与版本产物；专用视频模型链尚未实现，旧视频入口对冻结资产/私有URL明确409，避免隐式公开重存。不能把这说成“视频模型也完整读取了三类参考”。
- LegacyLink表和独立增量migration不等于已执行存量Character/Look/ProjectLocation迁移或写权cutover；上线前若启用迁移，仍须实际验证重跑幂等、旧job晚回、回滚快照与原文件保留。

## 已读源码证据

核对 `lib/assets/{types,contracts}`、`services/assets/{store,generation,generation-provider,worker,worker-state,private-media,derived-media,downstream,scene-generation,extraction,http}`；相关assets/asset-*与项目分镜API；旧图片持久化/视频入口；封面与导出接入；Library新表及独立SQL migration。

确认新严格adapter在最终请求处保存有序actualSent、逐项hash/用途/顺序，不沿旧slice/fallback；accepted保留null而非假称供应商遵守。图片保存先完整解码和hash校验，临时fsync后hardlink发布；生成成功不自动选主图或批准。计划、状态和实例使用稳定ID，旧revision通过明确采用历史保留，scope拒绝/撤销不会靠旧PASS继续放行。

## 独立执行记录

1. `pnpm exec vitest run --config vitest.postgres.config.ts tests/integration/assets-engineering-audit.postgres.ts`：首次2项，1通过、1失败；第一轮修复后3项全通过；追加回滚分支时发现flag关闭旧任务覆盖；最终修订后5项全部通过。每次失败均是不同修订/新边界的证据，未盲目重复相同失败。
2. `pnpm exec vitest run tests/api/assets-engineering-http.test.ts`：2项通过。
3. `pnpm exec vitest run tests/api/assets-export-engineering.test.ts`：先确认旧V1误用返回200的红测，修订后3项全通过。
4. 新增3份审核回归测试的Prettier与定向ESLint通过，无错误或警告。
5. 复跑 `asset-credit-refund.postgres.ts` 与 `asset-extraction.postgres.ts`：5项真实隔离PG通过（文字HTTP为mock），确认上述两项P2修订。该5项由实现者补写，本审核独立重读并执行，不冒称全为审核者原创测试。

最终复审确认4项P1和2项P2均已关闭；没有剩余已证实的工程阻断。仍须 root 完成最终整合类型/构建/完整回归、独立视觉复核及上线前运行检查。上述分支保护和范围边界必须保留，不能以本报告将尚未实现的专用视频模型或存量迁移功能宣布完成。

上面是新增的独立验证，不能代替 root 的完整单元/数据库/浏览器/类型/构建，也没有覆盖真实供应商、真实图像一致性、完整成片动作或听审。
