# 统一资产库：独立工程设计审核

日期：2026-12-04。角色：未参与本轮产品、生成、架构和整合设计的独立工程审核者。审核范围是整合稿、三份分工稿、验收清单与现有源码；本报告不实施应用代码、不迁移数据库、不修改线上服务、不调用文字或媒体模型。

## 结论

方案的三类真实生成、稳定身份、冻结版本、实例状态、私有存储、费用预算和未知调用恢复方向成立。初审提出下面两个P1和三项P2，原整合者已补入明确合同；本审核者重新读取后全部在设计层关闭，暂无剩余设计阻断。以下保留初审发现和最终复审依据。设计审核通过不构成生产放行或图像质量验收。

已有交叉复核发现的叙事状态、派生DAG、三层参考输入、模型能力重验和复制语义问题，在整合稿或验收27—31中已有对应约束，本报告不重复记为新缺陷。下文只列本审核独立发现的工程交接缺口。

## P1：下游产物需要不可变快照，不能只冻结资产绑定

**位置：** 架构§4实体表与§7版本传播、整合稿的下游引用合同。

**现有事实：** `app/prisma/schema.prisma:439` 的Scene仍持有单一imageUrl/videoUrl；同文件§GenerationAttempt（683行）已保存图片outputUrl、sceneId及isCurrent，具有图片历史能力。`services/generation/image-request/persist.ts:123`记录图片候选并更新Scene；`jobs/video.ts:705`更新Scene.videoUrl且任务output保留视频结果。因此不能说系统完全没有历史，也不需要为此重造所有任务表。

**缺口：** 仅保存历史绑定或旧URL不足以证明“这段视频/这次导出具体使用哪一版资产和首尾帧”。当前设计尚未明确将派生图片、视频、封面和导出绑定到同一不可变输入合同。任务晚回时，即使Scene图URL未变，绑定或镜头动作已变化，也可能被错置为当前产物；旧导出若重新查询Scene现指针则会拼入新图。

**应补合同：** 扩展现有GenerationAttempt/GenerationTask，或增加等价RenderRevision，名称不作限制，但每个产物必须固定scene/occurrence、script/binding/state revision、精确输入manifest/hash、编译器和模型规范化参数、父图片/视频产物ID、实际输出objectKey/hash、审核范围及job/attempt。Scene中的URL只是当前选择的兼容投影，当前指针以selection/binding revision和epoch做CAS；晚回保存历史候选，不抢当前指针。视频引用准确首尾帧/图版本；封面和导出引用准确产物快照，不能运行时追随Scene最新值。采用新版只使受影响产物的适用资格过时，不改历史内容或删除对象。

**验收：** A版绑定开始生图后切换B版；A晚回必须留候选但不能成为B当前图。先生成视频V1及导出E1，再采用B、重生成V2/E2；V1/E1仍可读取并追溯A和旧首尾帧，重下载E1不混入B。图片、视频、封面分别覆盖该情形。

## P1：迁移切换必须覆盖旧写入方，不能只有单一读取真源

**位置：** 架构§10第4项“明确映射模式决定读源”“新选主图更新旧角色视图适配”。

**现有事实：** `api/characters/[id]/select-reference/route.ts`、`generate-three-views/route.ts:292`及`images/route.ts`会更新旧Character字段；`services/generation/character-look.ts:202`按旧characterId/outfitKey upsert。旧生成和新库如果同时可写，单一读取模式并不能阻止旧任务晚返回覆盖兼容字段，也可能把旧锚生成的Look展示为新锚变体。

**应补合同：** LegacyLink或等价迁移台账记录`legacy_authoritative / asset_authoritative`及迁移/写入epoch。切换时冻结旧写入口或统一接入新写适配器；既有在途任务的返回必须检查所有权、迁移epoch、源锚hash与当前selection/binding版本，冲突仅保留候选。兼容投影单向、可重放且幂等，不能旧字段反向覆盖不可变新版本。明确每阶段读/写真源和灰度范围；回滚停新领取并选定回滚快照，保留所有新版本，不让旧代码恢复后无条件覆盖新结果。

**验收：** 迁移运行两次不重复创建身份/媒体；旧三视图job在cutover后完成不覆盖新主锚；旧outfitKey缓存不作为新锚已审变体；兼容投影失败可补写而不重调模型；回退后再次切回仍能找回新增版本、回执和媒体。

## P2：上传终结、私有交付与接口错误应在实现前明确

| 项目 | 尚需收紧的工程合同 | 验收 |
| --- | --- | --- |
| 上传终结 | 架构已有MIME/像素/字节限制，但API表未给上传意图/终结流程。上传目标必须由服务端限定owner和asset/revision；若走预签名上传，finalize重新HEAD/解码/核hash并转为不可覆盖对象后才建可选Media。用户不得任填objectKey、sha256或approved。失败孤儿对象有保留/清理规则，已引用对象不清理 | 伪造其他用户objectKey、错误MIME、上传后替换对象、重复finalize均不创建可用媒体；新媒体文件不可在批准后静默改内容 |
| 私有HTTP与缓存 | 现`app/uploads/[...path]/route.ts:14`明确无鉴权，响应使用public immutable缓存；新鉴权content路由不能复制该缓存策略。按会话鉴权的响应默认private/no-store；若交付短签URL则明确其有效期、可转发边界与撤销限制，完整URL不进常规日志。GET/HEAD/Range均鉴权 | 同一URL先被甲请求后乙不能从共享缓存读到私有内容；HEAD/Range不得绕鉴权；本地和R2分别验证；legacy_public仍诚实显示 |
| 异步API | plan预览、confirm、pause、resolve-unknown区分。confirm以服务端planHash和幂等键返回同一job；changed input/expectedVersion冲突为409，排队用202与轮询位置，unknown不是可自动重试的普通500；错误字段不得含供应商密钥/签名URL | 双击confirm返回同一有效计划；改输入复用key冲突；客户端刷新只轮询不重新提交；暂停作用域明确到plan及子job |

以上是具体实现决策，无需新增用户审批流程。已授权且未超预算的同计划动作按既有授权执行。

## 已核对且应保留的边界

- 三类都必须有真实图片、独立候选及用途审核；现有schema确实没有与Character同等的一等道具表。
- `strategy-resolver.ts:145`会按maxRefs slice，`providers/openai-compatible.ts:462`还会slice到4张；必须在最终外发adapter层核对有序required覆盖，不能只改上游能力表。provider只给requestId不等于确认采用全部参考。
- 现有storage返回public URL或七天短签，默认本地public/uploads，新库private objectKey/鉴权交付是新增实现工作；不能以UI隐藏称私有。
- 当前旧图片持久化在projectId/sceneId齐备时才落GenerationAttempt；资产库脱离分镜生成必须有自己的耐久attempt/receipt，不能调用旧持久化后接受空attemptId为正式回执。
- unknown不自动重发、执行前预算预占、epoch/CAS、响应先持久化再提交、已授权依赖调用计入计划，均为首发条件。
- 旧CharacterLook缓存只按characterId/outfitKey，源锚/风格/模型/用途版本必须进入新缓存身份；签名URL续期不能改变输入hash。
- source不可用、required缺失、越权和语义状态冲突是硬门禁。人工限定用途批准可覆盖AI不可检的用途范围，不能伪造技术或权限通过。
- feature flag、增量迁移、旧媒体未复核、回滚保留对象和新表已约定正确；不得捆绑未完成Writing迁移或重启无关服务。

## 审核证据与限制

已读取整合设计、产品/生成/架构三报告、统一验收清单和跨分工复核；只读核对Prisma的角色/地点/分镜/任务表，以及storage、uploads、provider参考截断、图片候选提交和视频回写。sequential-thinking已运行；MCP五项核心工具均enabled；项目所引根目录skills路径缺失，已从`/software/codex-bootstrap/codex/skills/`找到并读取init/taskflow/governance协议，未修改全局权限。补充使用ECC api-design与security-review审查合同。

没有运行数据库迁移/崩溃恢复/私有R2读取、供应商实际请求、单元/E2E或真实视觉成片检查。本轮只验证文档和源码事实；上述验收均待实现执行。外部模型网关是否逐项使用已发送参考无法仅靠本仓库确认，应保持“已发送/供应商采用未知”的边界。

## 处置记录

两个P1及P2建议已发送整合设计负责人。源设计报告保持原作者责任，本审核不代改应用实现。

## 最终独立复审

本审核者重新读取整合稿§7.1、§8.1—8.3及验收27—37，逐项复核如下：

| 初审项 | 修订证据 | 复审结论 |
| --- | --- | --- |
| P1 不可变派生产物 | §8.1保留现有Attempt事实；固定binding/state及三层manifest、父产物和输出hash，Scene指针CAS，导出不追随最新URL；验收32/33覆盖晚回与旧导出可重读 | 设计层关闭；实施须执行真实持久化与并发回归 |
| P1 legacy读写切换 | §8.2明确两个authoritative阶段、写epoch、全部旧writer/在途任务、源锚hash和selection检查，投影幂等且单向，回滚不自动恢复旧写权；验收34覆盖 | 设计层关闭；切换运行结果仍待实现验证 |
| P2 上传终结 | §8.3明确受限上传意图、finalize重验/hash、不可覆盖对象、幂等和孤儿清理；验收35对应 | 设计层关闭 |
| P2 私有交付 | §8.3规定GET/HEAD/Range鉴权、private/no-store、短签可转发/撤销边界、即时撤销走代理；验收36含本地与R2 | 设计层关闭 |
| P2 异步API | §8.3固定planHash/expectedVersion/幂等键、409/202、unknown非自动重试、pause子任务范围；验收37对应 | 设计层关闭 |

最终合同优先级已明确：整合稿和追加验收覆盖原始分工稿中的较宽描述。验收31也已区分planned/compiled/actualSent与可确认的accepted，未把发送等同供应商采用；原文案例已纠正为酒店宴会厅—酒店门外—律所，蛋糕雨中剧情明确标为补充创作压力样例。

本次复审没有发现新的设计阻断。只执行文档断言、源码阅读与定向diff检查，未执行应用测试、付费生成、迁移、真实崩溃恢复或上线；所有运行及视觉验收仍待实施阶段。
