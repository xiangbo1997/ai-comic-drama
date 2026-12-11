# 资产库首版上线记录

2026-12-04，已发布版本 `assets-ec16401902d1`。入口：[资产库](https://comic.cloudsentryai.com/assets)。

## 本次发布

从生产版本 `import-review-377764e8f734` 的准确源码快照叠加资产库改动，发布人物、场景、道具建档/生成/变体、私有媒体、候选选择与用途审核、作品实例和分镜绑定、私有封面/图片动态漫/剪映导出。编剧模块路由、导航、表和worker没有进入本次发布；工作区未发布的科普改动未混入。

生产单独事务应用三份资产迁移：`20261204053000_unified_asset_library`、`20261204064000_asset_variant_role`、`20261204071000_asset_credit_idempotency`。新增16个Library表、variant角色列和退款幂等索引，Writing表仍为0。未执行全目录migrate、db push、删表或存量库导入。

Web和新 `ai-comic-asset-worker.service` 已运行，资产worker已设为开机启动。既有短视频worker的分镜持久化也需要资产写保护，因此以准确生产源码重建并在无在途任务时同步切换；它的其他业务源保持原版。科普/市场服务、定时器和bundle保持发布前状态。

仅增加/更新三个配置项：`UNIFIED_ASSETS_ENABLED=true`，`ASSET_PRIVATE_MEDIA_DIR=/var/lib/ai-comic-assets/images`，`ASSET_PRIVATE_DERIVED_DIR=/var/lib/ai-comic-assets/derived`。两私有目录权限700，Web与worker共享；其他环境配置不变。

## 验证

- 准确发布快照：289文件、3189项单元/API测试通过；隔离PostgreSQL 8文件60项通过；完整类型检查、Web生产构建、资产/共享worker构建及隔离检查通过。
- 预发布22项HTTP检查通过，含临时登录态的资产页面、三类列表、项目上下文和错误权限响应。
- 切换后内外网44项HTTP检查通过，确认版本、静态资源hash、登录态与匿名权限、私有GET/HEAD/Range错误边界；没有新付费模型调用或业务数据写入。
- 公网实际浏览器检查通过：1280×900桌面和375×812手机，三类入口正常、无运行时异常和水平溢出。截图在发布工件目录。
- Web、短视频worker、资产worker均active/running，检查时NRestarts=0；生产资产队列0。原有用户、项目、分镜、积分流水和模型配置数量未改变。
- 切换耗时64.14秒，保留1408个旧hash静态文件，兼容已打开页面。

隔离测试首次全局开启资产开关影响旧mock，第二次缺少临时根目录既有技能文档；补正测试环境和29份既有SKILL文档后，第三次完整验证通过。预发布首次缺少启动校验所需测试密钥，补全隔离假值后22项检查通过；生产密钥未复制进发布源码，也未因测试问题放宽业务校验。

## 备份与回退

备份目录 `/backup/asset-library-20261204T113214Z` 保存经过pg_restore清单检查的数据库dump、旧.next、环境、Prisma Client和worker bundle。发布源码、独立新client、两个新worker bundle及迁移/验证清单也已归档，避免依赖临时目录长期存在。

当前运行包位于应用`.next`，发布源清单保存在 `.codex/artifacts/asset-library-release-20261204/`。工作区仍包含暂停开发的编剧代码，不能直接在此重建整个生产目录。后续发布应从已归档准确版本叠加审核过的改动。

上线切换脚本有自动回退：失败时停止新领取、恢复旧.next/client/env/共享worker，新增表与媒体不删除。已有新资产使用后的功能回退应优先关新入口/任务并保留私有历史读取；不能以删除表或文件作为回滚。

## 保留边界

专用资产视频模型生成及旧角色/地点自动迁移仍未开放。此前7次真实开发验证中的6张资产参考通过限定静态复核，同框样张的脚部空间错误仍保留needs_review；没有迁入生产或冒充已审示例。此次上线是功能发布，不是该样张、完整动作或成片观看质量验收。

实现细节见[首版实现与验证](./asset-library-implementation-2026-12-04.md)，审核见[工程报告](./asset-library-implementation-engineering-review-2026-12-04.md)与[质量报告](./asset-library-implementation-quality-review-2026-12-04.md)。
