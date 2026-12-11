# 视频画板与即梦发布协调

## 已完成稳定发布，可据此追加完整画板

2026-12-10最终线上基线：**jimeng-video-cf157d80dc64**。即梦主任务已完成，不需要接手；全局部署锁仍为 `/backup/.ai-comic-deployment.lock`，后续发布继续使用同一锁文件，不删除或替换。主任务的部署、配置和线上复核已结束，当前不再持锁。

- 最终源码归档：`.codex/artifacts/jimeng-release-20261210/release-source.tar.gz`。
- 归档SHA256：`4100e27fc0361c08715e55073d7f518800b57eb3f2228a3a896dd52b74ea70f1`。956份源码，48项必要overlay，具体来源/hash在同目录 `overlay-manifest.json`、`overlay.sha256`。
- 实际线上BuildID：`6ywRQczKhOLZGUc5wJirl`。
- 实际asset-worker SHA256：`d9d8ee8311bc9482124cf758bcc21bf7cb9993e6a4eb699e80974b0019d69cf6`。
- 部署回执：同目录 `deploy-result.json`；最终复核 `final-verification.json`；独立报告 `.codex/tasks/jimeng-release-review-20261210.md`。
- 正式构建预览27项、部署本机/公网32项、线上已登录桌面/手机23项检查通过；实际播放器已seek1.5秒取样非黑帧并目视核对。
- 最终备份：`/backup/jimeng-video-20261210T020819Z`，含旧Web、旧worker、旧env、版本及完整PGDMP。已安装两份稳定SQL的13个增量表；回退不DROP、不丢用户历史。

## 后续追加发布须保留的即梦功能

以此准确源码归档为新基线追加完整voice/optimize，不直接拿当前巨大工作树整体覆盖生产。当前线上仍默认原逐镜工作台；`?workspace=board`为显式画板，“即梦视频画板”链接已在原工作台可见。稳定UI/worker/SQL未带入新增voice或optimize。

保留 `jimeng-cli` provider/协议、官方命令桥与原任务续查、服务端owner门禁、OAuth不解密空API Key、类型中的configOwnerId，以及工作流和首尾帧能力阻断。保留两个名称输入在手机basis-full的响应式修复。

Web与asset-worker均为root，运行进程已核对HOME=/root及JIMENG_CLI_OWNER_USER_ID指向站内唯一超级管理员。真实CLI登录态由官方本机凭据存储持有；不要清空或复制为API Key，不泄漏凭据。`.env.local`新增owner绑定已生效，后续不得用旧env覆盖。

已创建owner私有“即梦官方视频”配置，认证OAUTH、已通过真实目录检查、不改原默认模型。当前仅视频画板普通参考图模式可生成；原逐镜/按段在服务器提前409，避免未知结果重新付费。其他用户不能通过平台fallback借用登录态。

实测累计仅一次：Seedance2.0Fast、4秒720p横屏、官方结算实扣1积分；后续全部续查/下载原任务。生产测试作品是明确导入原结果，未新增生成、站内扣费0。样片：https://comic.cloudsentryai.com/editor/cmxgx654c00003p32poyzrbzd?workspace=board。

## 已保留的首次失败与修复历史

首次switch在备份目录校验时失败并自动恢复旧版，未替换构建/env/worker、未应用SQL。根因BufferedReader预读后继承FD偏移；原1.189GB PGDMP经fresh无缓冲FD验证正常。修复发布脚本为流式hash、校验后硬链接复用同次备份、停Web前完成验证，再重查在途任务。第二次发布成功。

原始备份 `/backup/jimeng-video-20261210T015926Z/database.pgdump` 与最终备份同inode、1189414450字节，SHA256 `df20d7b9a73f1f6213a7866285c8444072104cb7c0a15e2f21b32e52ac3b2dd4`。first失败、rollback、validated JSON及两轮switch日志均保留。


## 2026-12-10 漫剧资产视角发布协调

当前实测线上基线已为 video-board-f1146fba7b57，源归档 .codex/artifacts/video-board-completion-20261210/release-source.tar.gz (89d926ed660264b9fe9ba3bb49f023a5edfad25d24554854838de0adf2bfaa64)。本轮仅11文件：角色独立视角及视频用途清单；不改schema、环境或默认模型。沿同一 /backup/.ai-comic-deployment.lock，锁内再核基线。候选和证据 .codex/artifacts/drama-pipeline-implementation-20261210。未切换上线前以当前生产health为准。

最终已上线 **drama-pipeline-884d5520deb9**，源归档 `.codex/artifacts/drama-pipeline-implementation-20261210/release-source.tar.gz`，SHA256 `eb19ce2bec0cfd78ef98e35566d06e7eed9ab274f10c7777f36679a030826f84`；11文件叠加，965源文件，不含schema变化。回退 `/backup/drama-pipeline-20261210T042029Z`。同一全局锁已释放，后续以此归档和当前health追加；不得回到旧jimeng或video-board基线覆盖。
