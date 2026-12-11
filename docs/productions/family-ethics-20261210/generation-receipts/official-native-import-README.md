# 官方补齐片段的原生导入准备

脚本：`app/scripts/import-family-official-clips.ts`。当前仅准备，尚未运行导入或生成。原项目固定为 `cmxhrnnlb0000ya320a27qs5l`，CLI 画布固定为 `18990270701580`；只接收 C05、C07、C10，对应当前画板第 5、7、10 张卡。其余七张卡和旧生成任务、候选、尝试记录均保留。

截至本次准备，`official-result-first-20261211T0451.json` 中 R05/R10 明确失败，原因「仅对会员用户可用」，实扣为 0；没有成功 MP4 或新片段的 A/B 实际复核证据。该失败凭据不能用于导入。后续若改模型，须先同步脚本固定 MODEL/CONFIG 与真实提交证据，不能把其他模型写成 Fast。

## 准入及命令

实际素材及独立审查齐备后，由主执行整理 `generation-receipts/official-native-import-manifest.json`。字段以脚本 `manifestSchema` 为准，最多三段，可只包含确已完成并有实际审核证据的段落。没有任何结果或审查占位文件可当通过记录。

从仓库 `app` 目录，使用原项目相同的数据库和私库环境：

```bash
pnpm exec tsx scripts/import-family-official-clips.ts --check
pnpm exec tsx scripts/import-family-official-clips.ts --apply
```

`--check` 只读；除核对文件和数据库外，会执行本地 ffprobe、全段音视频解码。此处的解码只能证明技术可读。`--apply` 才登记必要的私库参考图、保存画板、保存已有 MP4 并创建新候选；不会向任何视频模型提交，不会充值或扣站内生成积分。

manifest 主要约束：

- `schema=family-official-native-import-v1`；项目和画布 ID 固定；初次保存须匹配画板版本 12 及 `baselineBoardSha256`。该哈希为项目 `assetHash(videoBoardDocumentSchema.parse(board.document))`，不是原始 JSON 字节哈希。
- 每段 `card/cardId` 必须匹配固定位置，MP4 路径固定为 `out/E01/C05.official.mp4`、`C07.official.mp4`、`C10.official.mp4`，分别保留 10、6、9 秒意图。
- `receipt={path,sha256,runId,nodeId}` 指向原始 CLI 结果 JSON；结果所属画布、节点 key、runId、nodeId 均须对应，`state` 或 `status` 必须明确为 `succeeded`，并有 settled 的实扣凭据。`submitted`、`failed`、`unknown` 均不会通过。
- `promptFile={path,sha256}` 指向对应 `shots/Cxx-official-fallback.md`；`submittedPrompt` 保留实际 CLI 的 `{{}}` 原文。每个 `references` 条目保存 `token`、CLI 原始 PNG 的 `original={path,sha256}`、原生图片 `reference` 及 `nativeDifference`。后者须如实描述原 PNG 与私库图片是否相同及差异，不能声称私库 JPEG 曾发给 CLI。
- `mp4={path,sha256,durationMs,audioStreams}` 绑定实际编码文件。脚本复核实测时长、竖屏比例、音轨数和全段解码，保存后继续验证私库哈希。
- `reviews` 是两份不同 reviewer、分别角色 A/B 的独立记录。各份绑定 `mp4Sha256`、`evidence={path,sha256}`、`asrEvidence={path,sha256}`，实际核对编码帧、音轨和 ASR，`blockingP1=[]`，`decision` 可为 `pass` 或 `pass_with_limits`。两类证据正文须包含当前 MP4 哈希，不能沿用预审或旧片报告。
- `fullVideoWatched` 与 `fullAudioListened` 可为 `true/false/null`；未知或未做时必须保存限制 `limitations` 并使用 `pass_with_limits`，不能写成完整听审通过。ASR、采样帧和解码都不等同于完整主观听审或真实观众效果验证。

## 原生保存与重入

脚本先将实际 CLI 原文中的 `{{}}` 标记一一换成所选私库图片的 `@别名`，保存到当前卡片，只保留普通图片参考，清除这三卡的首帧和前驱设置，采用已有官方配置 `cmxgx5giw0001wb326jn8hs2x`。模型固定为 `seedance2.0_fast_vision`。该站内等价文本用于当前版本展示和绑定，未作为曾发给模型的编译文本记录。

C10 的 `cast/C09-actual-tail.png` 如需私库普通上传，使用 `registerActualTailUpload=true`、固定 `mediaId=upload:family-official-C09-4f363d6ea40c372a4181`、原 PNG 哈希，且不带 asset/revision/variant 身份。私库保存复用 `savePrivateAssetImage`，旧媒体不修改。其他已有资产继续使用原生权限、版本、用途审核及文件哈希校验。

原生画板保存自带独立事务；完成后，在另一个事务中同时新增本批所有 `COMPLETED` group/candidate。MP4 使用 `savePrivateDerivedFile` 保存。导入候选 `cost=0, charged=false` 仅指已有文件导入，`snapshot.externalOrigin.billing` 单列外部实扣与原始凭据。`externalOrigin.label=外部CLI生成结果`，记录真实 CLI 原文、原图、收据及 MP4 哈希、时长、音轨、审查限制。`inputHash` 使用独立 `external-cli-import-v1` 领域，避免混作站内模型生成输入。

相同 manifest 字节哈希形成稳定保存操作及候选 ID。进程若在画板保存后中断，可按相同 manifest 续跑；若保存后有人编辑画板，脚本停止，不覆盖编辑。改变 manifest 属于另一批导入，须重新核对基线，不自动替换原导入结果。失败回滚候选事务时，私库可能保留已核验、按内容寻址的文件；重入复用该文件，不删除共享媒体。

`readVideoBoardResult` 可再次读取导入候选并核对引用权限；后续采用及导出沿用原生链路，本脚本不会自动改动时间线或交付成片。原生列表当前不单独渲染 `externalOrigin` 标签；来源和限制保存在原始任务快照与本 manifest，不能把列表上的模型名当成站内实际发起过生成的证据。

若需撤回画板文本修订，使用原生历史恢复并保留本批候选及证据，不执行删除旧任务、清理 UNKNOWN、删除尝试记录或删除共享私库文件。

## 本次准备验证

2026-12-11：脚本与本文 Prettier 通过；脚本 ESLint 通过；仅包含该脚本、Next 类型声明及其真实源代码依赖的独立 TypeScript 检查通过。全库 TypeScript 检查仍有 6 个现存测试类型诊断，分布于 `character-view.spec.ts`、`video-board.spec.ts`、`screenplay-writing.postgres.ts` 与 `video-board-optimize.postgres.ts`，本脚本无诊断。未运行脚本的 `--check/--apply`、未连接项目数据库、未导入任何片段，未做本脚本的数据库运行时验收。
