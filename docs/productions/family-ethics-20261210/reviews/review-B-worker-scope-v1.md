# 独立审核 B｜按作品执行视频画板任务 v1

审核对象：`runOneVideoBoardGeneration({ projectId })` 的可选定向执行补丁。审核者与实现者独立；仅审diff、保存输入与运行隔离测试，不改业务源码、生产任务、配置或部署。

结论：**补丁在已测范围内通过独立复核，无新增P1/P2工程阻断。** 不传参数仍执行原全局worker；显式传projectId时，过期清理、退款选择、依赖解锁和原子领取全部限制在该项目。它不改变作品质量审核或已有收费/重试语义。

## 审查依据与修正

初版仅限制领取QUEUED；本审核指出之前的过期PROCESSING清理、FAILED退款选择、WAITING解锁仍会触及其他项目。实现者随后将四段查询统一加入相同范围限制。最终补丁：

- projectId为undefined时保留原SQL；不会因为空串、未找到项目或未找到候选回退全局。
- projectId始终作为SQL绑定参数；没有字符串拼接。恶意引号文本的单测确认参数绑定，而非将值直接插进SQL。
- 原子领取限定g.projectId，并使用FOR UPDATE OF c SKIP LOCKED只锁候选行，保留外层QUEUED条件和90秒租约。
- 过期处理以候选groupId对应的项目过滤；退款通过generation.projectId过滤；WAITING列表先按项目过滤，后续只处理该已选列表。
- onTaskSubmitted持久化、leaseToken/attemptNumber完成检查、UNKNOWN恢复与新一批重试/扣费逻辑均未改。TypeScript节点边界比较确认目标函数之外的原有源码文本不变。

最终源SHA-256：`1d74272f95b24acc555c921c9ce6a1bfc25bda43426965bd31d6baaeacf25302`。修前源SHA：`d170c4186f97784bf9924b3c97d9fbf12505e3bcad3e5c95560be70150e5c715`。

## 独立验证

单测独立执行：`pnpm exec vitest run tests/services/video-board-generation-scope.test.ts`，6项/1文件通过。

PostgreSQL独立执行：`pnpm exec vitest run --config vitest.postgres.config.ts tests/integration/video-board-generation-scope.postgres.ts tests/integration/video-board-generation.postgres.ts`，26项/2文件通过，6.12秒。

PostgreSQL使用本机127.0.0.1:55441、`ai_comic_verify_family_ethics_scope_20261210`隔离库；显式清除DATABASE_URL并设置COMIC_POSTGRES_TEST_URL，配置拒绝非本机或非ai_comic_verify前缀库，不读取.env.local。视频供应商为mock，未提交任何真实生成。

新增7项真实SQL检查覆盖：

1. 其他作品更早QUEUED时，只执行目标作品候选。
2. 目标无排队候选时返回false，不回退领取其他作品。
3. 其他作品已过期PROCESSING的状态和leaseToken不变。
4. 不退款其他作品FAILED/charged候选，用户站内credits不变。
5. 不解锁其他作品已具备前驱的WAITING卡。
6. 同项目两runner并发完成不同候选，保留租约完成检查。
7. 不传参数仍执行全局最早候选。

原19项画板生成PG回归也通过。上述证明项目范围和任务持久化逻辑，不证明供应商出片、原生中文声音或成片质量。

## 版本与使用边界

源码、单测、PG用例、PG配置及修前基线已冻结到 `input-B-worker-scope-v1/`，最终对照活动文件哈希均一致。独立PG日志为 `worker-scope-independent-postgres.log`，结构化结果为 `worker-scope-independent-evidence.json`。源码与单测在独立运行期间没有发生修改；其原始mtime早于本轮测试启动。

本轮未运行全工作区typecheck，未声称全量编译通过。此前全量检查已有失败记录仍保留，由主制作单独记录源码定向类型检查。

这是内部worker服务参数，不是新增面向用户的公开任意项目执行API。调用处仍须用授权作品ID；真正运行定向模式必须加载含本补丁的源模块/构建，旧运行构建不会因源码保存自动具备新参数。全局生产worker默认调用不变，未为本补丁擅自重启或部署。

## 最终增强用例补核

实现者随后只增强了三项housekeeping用例，增加“本项目正常清理/退款/解锁，其他项目仍不动”的正向断言；服务源码和单测未变化。最终PG用例SHA为 `f130334538f16578b4be30b17f0038454f3ead79ac11c08e63d5b091c1bda268`，独立先冻结于 `input-B-worker-scope-final/`，再于17:15:52Z在同一隔离库重跑26项/2文件，全部通过（6.10秒）。原17:13快照/日志保留，不用旧测试结果错绑新输入。新用例中本项目退款使站内credits由100到110，恰好只退本项目10，其他项目charged仍true；不应把原用例“credits不变”描述成最终这组带自身退款的断言。新独立日志为 `worker-scope-independent-postgres-final.log`。
