# 剧本撰写模块部署记录

日期：2026-12-04。已发布版本`screenplay-e02a31d6a7c7`。入口：[剧本撰写](https://comic.cloudsentryai.com/screenplays)，也可从侧栏进入。

## 发布范围

从线上`assets-ec16401902d1`的固定源码叠加剧本撰写模块，目标版本`screenplay-e2811fbb195c`。包括侧栏/受保护页面、三体裁需求、骨架/规划/单元写作、独立文字审核、历史恢复、Part范围续写、人物事件编辑、TXT/JSON/DOCX与显式制片交接，以及独立文字worker。

资产库、短视频、科普和市场的既有功能继续使用原发布源码。工作区其他未发布导出/质量与科普改动不进入本次bundle；此次未引入新依赖。不把整棵dirty工作区作为生产来源。

数据库仅应用`20261204040000_screenplay_writing`，新增11个Writing表及其索引/外键；不运行全目录migrate、db push或删除已有表。仅新增配置`SCREENPLAY_WRITING_ENABLED=true`，保留所有其他生产环境值。

## 备份与回退

备份位于`/backup/screenplay-20261204T164754Z`：数据库custom dump已通过pg_restore目录校验，保存旧环境、版本号、Prisma Client、worker bundle、service配置及确切新源码归档。切换时旧.next移动保留，旧hash静态资源保留兼容已打开页面。

失败自动停止新文字worker并关闭新入口，恢复旧.next/client/env/version，原服务重新启动；Writing表、已经保存的稿件和attempt/receipt保留，不用DROP作为回滚。切换前在途任务必须排空；发布后用户合法创建的新任务不按“计数必须仍为零”误判失败。

## 验证口径

开发工作区验证为3366项单元、46项数据库、19项组件浏览器通过。准确发布快照排除其他未发布内容，因此再次运行的数量不同，以本次发布工件为准。所有真实付费模型调用与40集文学审阅均不在部署smoke中执行。

预览使用本机隔离测试库和假配置，验证新建/保存/历史恢复/导出等实际HTTP事务；生产检查使用短期加密登录态，只读访问及无副作用的错误请求，不创建作品、不提交模型/媒体任务。桌面/手机实际浏览器检查与HTTP检查分别留证。

## 完成结果

- 准确发布快照：**3272项单元/API**、**46项隔离数据库**通过，无失败/跳过；Web完整生产构建含类型检查通过，独立文字worker构建及无提交自检通过。
- 隔离预览**33项HTTP**通过，含新建、人工保存、历史读取/恢复、CAS冲突与三格式导出；生产内外网**44项HTTP**通过，含版本/静态hash、鉴权/私有缓存、写作/作者/资产/项目入口及安全错误边界。
- 公网实际浏览器：1280×900桌面和375×812手机均正常；可打开新建并看到三体裁与需求表单，无运行时错误和水平溢出。检查只展开表单，不在生产创建作品或调用模型。
- Web、文字worker、资产worker和短视频worker均active/running，NRestarts=0；文字worker已设为开机启动，schemaVersion=1、writing-worker-v1及心跳有效。最终Writing任务/attempt/unknown均为0。
- 生产原有用户、项目、分镜、积分、模型配置等计数不变；资产16表保留，新增Writing11表，迁移历史仅新增1条。其他环境项、既有worker bundle、科普/市场服务与定时器保持。
- 最终切换流程耗时72.4秒；旧hash静态文件此前首轮已并入新包，再次切换新增保留0个，不代表删除旧资源。确切源码、旧运行包、client、worker、环境与数据库dump均归档于上述备份目录，最终源码为`release-source-final.tar.gz`。

### 发布过程中的纠正

准备阶段的schema反向关系、重复Next构建配置和隔离库缺少既有资产表均被验证拦下，纠正后重新通过；没有因此放宽业务校验。迁移保护扫描曾把`ON DELETE RESTRICT`误判为DELETE语句，该事务回滚后改为语句起始核查，实际仍为纯增量建表。

第一次线上新版本44项HTTP已过，但我的最终收尾检查把PostgreSQL返回的`healthyworkers`写成`healthyWorkers`，引发自动回退。旧服务成功恢复，新增表与稿件保留；修正检查字段后重新发布及复核通过。该次回退不是模型或新页面报错，作为真实操作失败保留日志，不伪称一次无故障发布。运行版本标记`.git-commit`另从源码内容hash中分离，避免把版本元数据变更误判成代码变更。

## 保留边界

这是首批功能上线，不是某部40集作品的内容定稿验收。完整真实模型40集流程、独立文学审阅、资金/时间/认知台账的全部语义、任意节点锁、多方案与跨单元交接仍按实现记录另验收。写作入口不会自动触发图片、配音或视频生成；所选模型调用由用户写作操作和持久化预算授权。

验证与失败日志见`.codex/artifacts/screenplay-deployment-20261204/`，最终结论为`final-verification.json`。

## 导入外部编审稿

在 `app` 目录显式注入目标库的 `DATABASE_URL`，运行 `pnpm exec tsx scripts/screenplay-editorial.ts <global|structure|review> <作品所有者ID> <工作区ID> <JSON文件>`。全局结构、单集结构和独立审读的输入分别使用 `WritingEditorialGlobalZ`、`WritingEditorialStructureZ` 和 `WritingEditorialReviewZ`。保存后返回新工作区快照。

正文结构读取已保存原文并逐字保留。独立审读使用现行报告校验，绑定当前修订、内容及依赖摘要，展示审读者与来源。标记覆盖的终审分集各须提供当前稿件的可定位引文。作品历史记录保留原稿与旧报告。
