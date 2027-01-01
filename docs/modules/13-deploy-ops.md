# 13 部署与运维

发布步骤、回滚和排查命令以 [app/deploy/README.md](../../app/deploy/README.md) 为准，本文说明组成部分和配置。

线上运行的版本只记录在 [`status/current-release.json`](../../status/current-release.json)，由发布脚本生成。其他文档需要说明线上版本时引用它，不另外抄写。实时版本以 `/api/health` 为准。

## 组成

| 部分 | 作用 | 停止后的影响 |
| --- | --- | --- |
| 网页服务 `ai-comic-drama` | 页面、接口，以及自动制作、创作对话、全剧制作、整批 AI 导演的调度 | 平台不可用，后台任务暂停，重启后继续 |
| 素材后台 `ai-comic-asset-worker` | 资产生图、素材清单、画板视频、画板配音、导演任务 | 这些任务停在排队 |
| 剧本后台 `ai-comic-screenplay-worker` | 剧本写作任务 | 写作任务停在排队 |
| 市场参考定时器 | 每天北京时间 08:30 更新公开题材参考 | 继续使用旧参考 |
| PostgreSQL | 全部业务数据和任务状态 | 平台不可用 |
| 对象存储或本地目录 | 图片、视频、配音 | 无法读取产物 |
| Redis（可选） | 多进程共享限流、提示词缓存、事件广播 | 退回单进程模式 |

网页服务和两个后台必须来自同一份代码。

## 新环境

```bash
cd app
pnpm install
cp .env.example .env.local   # 填写必填项
pnpm db:push                 # 建表，并执行补充 SQL
pnpm db:generate
pnpm db:seed
pnpm build && pnpm start
```

不要直接运行 `npx prisma db push`，它只建立 `schema.prisma` 里的表。需要素材和剧本后台时，运行 `pnpm build:asset-worker`、`pnpm build:screenplay-worker` 和对应的 `start` 命令。

## 发布与回退

`deploy/deploy.sh` 在服务器上运行。它先在独立目录构建和自检，再停服务、换版本、启动、核对，切换后任何一步失败都自动换回旧版本。`deploy.sh rollback` 换回上一版，`deploy.sh status` 核对线上与发布清单。

数据库结构有变化时必须加 `SCHEMA_CHANGED=1`，脚本会先备份并核对备份，再执行缺少的版本。发现会删除已有内容就撤销并停下，见[数据模型](02-data-model.md)。代码回退不会还原数据库。

## 环境变量

只写变量用途，真实值只保存在服务器的 `.env.local`。

### 必填

| 变量 | 说明 |
| --- | --- |
| `DATABASE_URL` | PostgreSQL 地址 |
| `NEXTAUTH_SECRET` | 会话签名密钥 |
| `ENCRYPTION_KEY` | 64 位十六进制，加密用户的模型密钥。更换后旧密钥全部无法解密 |
| `NEXTAUTH_URL` | 对外访问地址 |

### 地址与存储

| 变量 | 说明 |
| --- | --- |
| `APP_BASE_URL`、`NEXT_PUBLIC_APP_URL`、`NEXT_PUBLIC_SITE_URL` | 把站内路径换成完整地址，三者填同一个值 |
| `R2_ENDPOINT`、`R2_ACCESS_KEY_ID`、`R2_SECRET_ACCESS_KEY`、`R2_BUCKET_NAME`、`R2_PUBLIC_URL` | 对象存储。留空时写本地目录 |
| `AIGC_CONTENT_PRODUCER` | 写进导出文件标识信息的生成方名称或编码，不填写产品名。正式运营后填备案主体 |
| `USE_LOCAL_STORAGE`、`LOCAL_STORAGE_DIR`、`LOCAL_STORAGE_URL_PREFIX` | 本地存储，默认 `public/uploads` |
| `ASSET_PRIVATE_MEDIA_DIR`、`ASSET_PRIVATE_DERIVED_DIR` | 私有资产图片和视频，网页服务与素材后台必须指向同一目录 |

### 功能开关

| 变量 | 默认 | 说明 |
| --- | --- | --- |
| `UNIFIED_ASSETS_ENABLED` | 关 | `true` 打开资产库和视频画板任务 |
| `SCREENPLAY_WRITING_ENABLED` | 关 | `true` 打开剧本写作 |
| `SCREENPLAY_CONTEXT_TRIM` | 关 | `1` 精简写作时带上的上下文，效果对比前保持关闭 |
| `ALLOW_DROP` | 空 | 只在升级数据库、且某个版本确实要删除内容时临时指定版本名，不写进配置文件 |
| `CREATION_AGENT_ENABLED` | 开 | `0` 关闭创作智能体 |
| `ENABLE_VIDEO_XFADE` | 开 | `0` 关闭转场，合成更快 |
| `DIRECTOR_RUNTIME`、`DIRECTOR_RUNS`、`DIRECTOR_AUDIT` | 已取消 | 三项能力一直打开。旧配置里留着也不读，不用删 |
| `DIRECTOR_GOALS` | 打开 | 设为 `0` 停用跨阶段目标，见创作 Agent 文档 F0 |
| `DIRECTOR_MODEL_LOOP`、`DIRECTOR_PREPARE`、`DIRECTOR_SHOT_REPAIR` | 开 | `0` 关闭多步查询、字段补齐、逐镜修复 |
| `DIRECTOR_SHOOTING_UNITS`、`DIRECTOR_AUTOMATION` | 关 | `1` 打开拍摄单元、按校准样本自动采用 |
| `DIRECTOR_SPEECH_MODEL` | `whisper-1` | 看片时的语音识别模型 |

`DIRECTOR_*` 的细节见 [导演 Agent 验收说明](../architecture/creative-director-acceptance-2026-12-27.md)。

### 并发与限流

| 变量 | 默认 | 说明 |
| --- | --- | --- |
| `GENERATION_MAX_CONCURRENCY` | 8 | 单个网页进程同时执行的生成数 |
| `VIDEO_BOARD_CONCURRENCY` | 2 | 画板视频同时执行数 |
| `COMIC_SERIES_VIDEO_CONCURRENCY` | 1 | 填 `2` 时全剧制作每集同时生成两镜 |
| `PG_POOL_MAX` | 20 | 每个进程的数据库连接上限 |
| `REDIS_URL` | 空 | 多个网页进程或启用平台兜底账号时必须配置 |
| `PROMPT_CACHE_TTL` | 604800 | 提示词缓存秒数 |

### 模型

用户在页面配置的密钥优先。下面的变量只在用户没有配置时使用。

| 变量 | 说明 |
| --- | --- |
| `PLATFORM_FALLBACK_USER_ID` | 用该账号的模型配置给没有配置的用户使用，费用由该账号承担 |
| `DEEPSEEK_API_KEY`、`DEEPSEEK_BASE_URL` | 文字模型 |
| `REPLICATE_API_TOKEN` | 图片 |
| `RUNWAY_API_KEY` | 视频 |
| `KLING_API_KEY`、`KLING_ACCESS_KEY`、`KLING_SECRET_KEY`、`KLING_BASE_URL`、`KLING_MODEL` | 可灵 |
| `FAL_KEY` | 图片，由 Fal SDK 直接读取 |
| `VOLC_APP_ID`、`VOLC_ACCESS_TOKEN` | 火山配音 |
| `JIMENG_CLI_OWNER_USER_ID`、`JIMENG_CLI_BINARY` | 即梦命令行的使用者和程序位置 |
| `INTERNAL_API_ALLOWLIST` | 允许访问的内网模型地址，逗号分隔 |

### 支付、审核、观测和运维

| 变量 | 说明 |
| --- | --- |
| `WECHAT_APP_ID`、`WECHAT_MCH_ID`、`WECHAT_API_KEY`、`WECHAT_CERT_SERIAL`、`WECHAT_PRIVATE_KEY`、`WECHAT_PLATFORM_PUBLIC_KEY`、`WECHAT_NOTIFY_URL` | 微信支付，缺任何一项都不显示该方式 |
| `ALIPAY_APP_ID`、`ALIPAY_PRIVATE_KEY`、`ALIPAY_PUBLIC_KEY`、`ALIPAY_NOTIFY_URL` | 支付宝 |
| `STRIPE_SECRET_KEY`、`STRIPE_WEBHOOK_SECRET` | Stripe |
| `ALIYUN_ACCESS_KEY_ID`、`ALIYUN_ACCESS_KEY_SECRET`、`ALIYUN_CONTENT_SAFETY_ENDPOINT` | 阿里云内容审核 |
| `TENCENT_SECRET_ID`、`TENCENT_SECRET_KEY` | 腾讯云内容审核 |
| `LANGFUSE_PUBLIC_KEY`、`LANGFUSE_SECRET_KEY`、`LANGFUSE_BASE_URL`、`LANGFUSE_FLUSH_AT` | 模型调用观测 |
| `ADMIN_EMAILS` | 首批超级管理员邮箱 |
| `CRON_SECRET` | 定时清理接口的密钥 |
| `LOG_LEVEL` | `debug`、`info`、`warn`、`error` |
| `GIT_COMMIT` | 健康检查返回的版本，发布脚本会自动写入 |

## 定时清理

每小时调用一次 `POST /api/admin/cleanup`，请求头 `x-cron-secret`。

- 删除 30 天前已结束的生成任务和流程，保留制作检查点。
- 删除 90 天前的模型调用记录（`ModelCall`）。
- 24 小时未支付的订单标为过期。
- 到期会员标为 `EXPIRED`。
- 15 分钟没有更新的执行中任务标为失败。
- 每个镜头只保留最近 20 个历史版本，删除多余文件。

## 健康检查与监控

`/api/health`（GET）查询一次数据库，返回版本和运行时间，数据库不通时返回 503。后台 `/admin/ops` 显示卡住的任务、队列和存储状态。

## 备份

`deploy/backup.sh` 每天备份数据库和 `public/uploads`，各保留 2 份，并增量备份私有素材目录。设置 `BACKUP_OBJECTS=1` 后同时增量下载对象存储，开启前先确认磁盘容量。`deploy/backup-verify.sh` 把备份还原到临时库，确认备份能用。

备份目录和线上在同一块磁盘时，磁盘损坏会一起丢失。异地副本需要另一台机器或另一个存储桶。`ENCRYPTION_KEY` 要和数据库备份分开保存，丢失后用户的模型密钥无法恢复。

## 自动检查

每个 PR 和 develop 的每次合并都会检查。合并前只看“合并门槛”这一项，取消和失败都算不通过。

| 改动范围 | 检查 |
| --- | --- |
| 只改 `docs/`、`.codex/`、`openspec/`、`status/` 或根目录说明 | 类型、代码规范、格式、`pnpm docs:check` |
| 其他任何改动 | 上面四项，加单元测试、数据库测试、页面测试、网页和两个后台的构建、登录冒烟 |

剧本、资产、视频和支付共用任务、积分与版本逻辑，只跑“相关模块”会漏掉连带影响，所以代码改动一律全跑。各项同时执行，数据库测试分 4 份，页面测试分 3 份。

| 检查 | 本地运行（`app/` 目录） | 说明 |
| --- | --- | --- |
| 单元测试 | `pnpm test` | 部分用例会真实调用 FFmpeg |
| 数据库测试 | `COMIC_POSTGRES_TEST_URL=... pnpm test:postgres` | 库名必须以 `ai_comic_verify` 开头，先用 `pnpm db:push` 建表 |
| 页面测试 | `pnpm test:components` | 使用模拟接口，覆盖手机和桌面宽度 |
| 登录冒烟 | `pnpm e2e` | 真实服务和数据库 |

规则：

- 测试失败时先查原因。页面改版导致的，更新测试并保留原来的检查意图；功能坏了的，修功能。不能为了通过而删除或跳过用例。
- 不自动重跑失败用例。偶尔失败的用例也要查清。
- 这些检查全部使用模拟的模型和支付，不产生费用，也不能证明真实服务商可用。真实核验见 [15](15-backlog.md)。
