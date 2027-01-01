# 部署与运维

本目录存放生产部署用的脚本和 systemd unit。线上现在运行哪个版本，只看 [`status/current-release.json`](../../status/current-release.json) 和 `/api/health`，其他文档不记录版本状态。

| 项目     | 现状                                                                     |
| -------- | ------------------------------------------------------------------------ |
| 进程     | 网页 `next start -p 3100`、剧本后台、素材后台，各由一个 systemd 服务管理 |
| 运行时   | Node 22，pnpm 10.28.1                                                    |
| 线上目录 | `/software/ai-comic-drama`                                               |
| 数据库   | Docker 容器 `comic-postgres`，只监听本机                                 |
| 存储     | 对象存储 R2。`public/uploads` 有历史文件，`.private` 有私有素材          |
| 发布方式 | 在服务器的 git 工作区执行 `deploy.sh`                                    |

> 创作智能体的运行说明见[创作智能体主文档](<../../docs/创作Agent-完整开发说明 (3).md>)第 17 节。发布和回退步骤以本文为准。

## 文件清单

| 文件                                     | 用途                                                 |
| ---------------------------------------- | ---------------------------------------------------- |
| `deploy.sh`                              | 发布、回退、核对线上版本                             |
| `backup.sh`                              | 每天备份数据库、上传文件和私有素材，可选备份对象存储 |
| `backup-verify.sh`                       | 把最近的数据库备份还原到临时库，确认备份能用         |
| `ai-comic-*.service`、`ai-comic-*.timer` | 网页、两个后台和市场参考定时任务的 systemd unit      |

## 发布

在服务器的 git 工作区执行。工作区可以是线上目录本身，也可以是另外的克隆。

```bash
git fetch origin develop && git merge --ff-only origin/develop
bash app/deploy/deploy.sh                    # 常规发布
SCHEMA_CHANGED=1 bash app/deploy/deploy.sh   # 数据库结构有变化
DRY_RUN=1 bash app/deploy/deploy.sh          # 只构建，不切换
```

脚本依次做这些事：

1. 检查工作区没有未提交的改动、三个服务都在正常运行、磁盘够用、没有别的发布在进行。
2. 在 `/software/.comic-releases` 下的临时目录安装依赖，构建网页和两个后台。线上照常运行。
3. 比对数据库结构。结构有变化又没有加 `SCHEMA_CHANGED=1` 时停下。动工前先核对线上数据库能否升级，对不上就停下。确认过的变化会先备份数据库、把备份还原到临时库核对一遍，再升级。升级只执行缺少的版本，不会动代码里没有的表，发现会删除已有内容就整体撤销并停下。
4. 两个后台自检，等网页正在执行的生成任务结束，最多等 10 分钟。
5. 先停后台再停网页，换上新版本，再启动。停机时间只有换目录和启动这一小段。
6. 核对健康检查返回的提交、三个服务的状态和重启次数。任何一项不对，自动换回旧版本。
7. 写出发布清单，保留最近 2 个旧版本用于回退。

发布后把 `status/current-release.json` 提交到仓库。

### 发布清单

`status/current-release.json` 由脚本生成，内容是提交号、网页构建号、三个程序的文件摘要和运行状态、数据库结构摘要、回退目录、GitHub 自动检查结果。`openItems` 是未闭环事项，由人维护，发布时原样保留。取不到的内容写 `null`，不当作通过。

```bash
bash app/deploy/deploy.sh status    # 逐项核对线上与清单，不一致时列出差异
```

### 可调整的变量

| 变量                 | 默认                        | 说明                                          |
| -------------------- | --------------------------- | --------------------------------------------- |
| `LIVE_ROOT`          | `/software/ai-comic-drama`  | 线上目录                                      |
| `RELEASES_DIR`       | `/software/.comic-releases` | 构建和旧版本目录，要和线上目录在同一块磁盘    |
| `DRAIN_TIMEOUT_SEC`  | 600                         | 等待生成任务结束的时间                        |
| `STOP_TIMEOUT_SEC`   | 720                         | 等待每个服务停止的时间，剧本后台最长要 690 秒 |
| `HEALTH_TIMEOUT_SEC` | 90                          | 等待新版本启动的时间                          |
| `BUILD_HEAP_MB`      | 4096                        | 构建可用内存                                  |
| `MIN_FREE_MB`        | 6144                        | 开始前至少剩余的磁盘                          |
| `KEEP_RELEASES`      | 2                           | 保留几个旧版本                                |

### 首次安装服务

```bash
cp app/deploy/ai-comic-*.service app/deploy/ai-comic-*.timer /etc/systemd/system/
systemctl daemon-reload
systemctl enable --now ai-comic-drama ai-comic-screenplay-worker ai-comic-asset-worker ai-comic-market-guidance.timer
```

## 回退

```bash
bash app/deploy/deploy.sh rollback
```

换回上一次发布前的网页、后台和依赖，再核对健康检查。源码目录不变，下次发布前先把 git 工作区切到要发布的提交。更早的版本用 `git checkout <提交>` 后重新发布。

代码回退不会还原数据库。需要还原结构时按[数据模型](../../docs/modules/02-data-model.md)处理，需要还原数据时从备份恢复。

## 备份

```cron
# 每天 03:30 备份
30 3 * * * bash /software/ai-comic-drama/app/deploy/backup.sh >> /var/log/ai-comic-backup.log 2>&1

# 每小时清理过期任务、订单和僵尸状态
0 * * * * curl -fsS -X POST -H "x-cron-secret: $CRON_SECRET" http://127.0.0.1:3100/api/admin/cleanup >> /var/log/ai-comic-cleanup.log 2>&1
```

| 产物                          | 内容                                   | 保留             |
| ----------------------------- | -------------------------------------- | ---------------- |
| `/backup/db-日期.sql.gz`      | 全部数据库                             | 最新 2 份        |
| `/backup/uploads-日期.tar.gz` | `public/uploads`                       | 最新 2 份        |
| `/backup/private/`            | 人物、场景图片和视频原片               | 增量累积，不删除 |
| `/backup/objects/`            | 对象存储，设置 `BACKUP_OBJECTS=1` 才有 | 增量累积，不删除 |

- 备份对象存储前先确认磁盘放得下全部文件。磁盘剩余不足 5 GB 时脚本会停止下载。
- 线上和 `/backup` 在同一块磁盘时，私有素材用硬链接，不多占空间，但只能防误删。要防磁盘损坏，需要把 `/backup` 再同步到另一台机器或另一个存储桶。
- `.env.local` 里的 `ENCRYPTION_KEY` 不在备份里，要另外保存。丢失后用户的模型密钥无法恢复。

### 恢复

```bash
bash app/deploy/backup-verify.sh    # 先确认备份能用，不影响线上库

# 恢复会覆盖线上数据。先停掉三个服务，再还原到新建的空库。
gunzip -c /backup/db-日期.sql.gz | docker exec -i comic-postgres psql -U <用户> <空库名>
tar -xzf /backup/uploads-日期.tar.gz -C /software/ai-comic-drama/app/public/
cp -an /backup/private/assets/. /software/ai-comic-drama/app/.private/assets/
cp -an /backup/private/asset-derived/. /software/ai-comic-drama/app/.private/asset-derived/
```

## 健康检查和排查

`GET /api/health` 会查询一次数据库，数据库不通返回 503。`commit` 先取环境变量 `GIT_COMMIT`，没有就读发布脚本写的 `app/.git-commit`。

```bash
curl -fsS http://127.0.0.1:3100/api/health
systemctl status ai-comic-drama ai-comic-screenplay-worker ai-comic-asset-worker
journalctl -u ai-comic-drama -n 200 --no-pager
docker ps --filter name=comic-postgres
```

日志里出现 `启动配置校验失败`，说明 `.env.local` 缺少必填变量或格式不对。进程会退出并被反复重启，先改配置。

## 历史发布记录

历次上线的过程和证据在 `docs/motion-comic/*deployment*.md` 和 `.codex/`，只反映当时的情况。
