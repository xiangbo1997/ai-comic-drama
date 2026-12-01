# 漫剧提示词质量升级独立审查

审查时间：2026-12-01。范围为本轮工作区差异及图片/视频实际生成调用链；本次仅静态代码审查与本地单元测试，没有调用真实模型、修改生产数据或生成新成片。

## 结论

当前方案方向合理，但截至本次检查尚有 3 项阻断问题，不能标记为审核通过或成片质量通过。独立审查不能由测试数量代替，最终发布前须确认下列问题已修复，并核对实际提交给供应商的提示词。

## 阻断问题

1. **导演仍能覆盖已写好的动作与运镜。** `app/src/services/generation/jobs/video.ts` 的 `buildDirectedVideoPrompt` 给导演传入已有 `actionBeat`，却没有传入已有 `cameraMovement`，重建时又以 `direction.actionBeat`、`direction.cameraMovement` 优先。`app/src/services/agents/workflow/steps/videos.ts` 的自动工作流同样优先采用导演产出。用户指定“右手把信封提到胸前、固定机位”时，导演可将其改成抬眼、推近。修复应使明确的作者动作/运镜持续成为约束或保留其原文，导演只补缺失部分；尾帧也必须与最终采用的动作一致。需通过服务/工作流测试检查传给视频生成层的最终 prompt，不能只检查导演 prompt 字符串。**边界修正：短视频 `options.shortVideoParent` 已跳过该导演调用，不应把此覆盖错误泛化到该分支。**
2. **允许主体动作后，仍残留禁止转身的相机规则。** `app/src/lib/prompts/video-prompt.ts` 在存在 `actionBeat` 时关闭了 `MICRO_EXPRESSION_RULES`，但除首尾帧模式外仍保留 `CAMERA_DELTA_RULES`。后者包含 `no sudden profile-to-back turns`，与“主体从侧面转为背对镜头、面向门口站定”的明确动作冲突。相机视角限制应明确只管相机，不能再次限制已写好的主体转身。另一个兼容边界是仅有 `description` 动作而缺少 `actionBeat` 的旧镜头仍会收到禁止走位/姿势变化的规则，应在发布说明中保留该限制或实现兼容处理。
3. **写稿少样本仍把动作结果画入首帧。** `app/src/lib/prompts/script-parse.ts` 酒杯示例的 `description` 已为“在大理石地面炸裂成碎片”，`composition` 又指定 `shattered glass`，但 `actionBeat` 随后要求“脱手坠落→炸裂”。这会让生图先画碎片，再要求视频重新摔碎；与新增 `SHOT_DIRECTION_RULES` 自相矛盾。需将示例首帧改成杯尚完整、手/杯/地面的具体起始接触关系，结果与碎片留给动作或尾帧。婚礼与宣言示例也应复核多时态描述。

## 已确认的改进

- 尾帧导演已从“起始姿势/起始景别”改为动作完成后的终态和末端景别，并将缓存版本升级为 v5。
- 明确 `actionBeat`、首尾帧或 impact 镜不再自动受到微动作禁令压制。
- `static` 只约束相机，允许主体执行动作，且不再额外注入多层背景视差。
- 共享写稿纪律覆盖小说普通解析、Agent 解析、短剧生成、短视频完整视频脚本和导出入口，明确首帧/动作过程、持物接触、前中后景与光源。
- 图片模式保留“没有视频模型”的实际执行边界，没有宣称提示词能凭空产生连续人物动画。

## 验证

本审查运行：

```text
node node_modules/vitest/vitest.mjs run \
  tests/lib/prompts/video-prompt.test.ts \
  tests/lib/prompts/limited-animation.test.ts \
  tests/services/generation/video-director.test.ts \
  tests/lib/prompts/shot-direction.test.ts
```

结果：4 文件、97 测试通过。此结果说明已覆盖断言通过，尚不覆盖上述服务提交语义冲突，也不代表真实模型生成的动作、声音、字幕或观看质量通过。

## 复核要求

修复后用具体“取物→放下”“转身→站定”“完整杯→坠落破碎”案例检查最终生图/视频 prompt，确认起态与终态不同且不矛盾。发布代码仍须完整类型、相关回归、lint、隔离生产构建与上线健康检查。若提交真实样片，应按项目既有质量规则检查实际编码帧、声音/字幕边界及封面，审核失败或未知保留待核对。

## 2026-12-01 16:24 UTC 独立复审

**结论：初次三项阻断已修复；仍有一项辅助尾帧保真阻断，当前不能记为最终审核通过。** 本次只更新此报告，未修改应用代码、生产数据或调用真实模型。

已核对并确认：

- 手动任务保留完整调用方提示词，无调用方提示词时已有动作/运镜优先；自动工作流也保留作者 actionBeat/cameraMovement，并把既定运镜传给导演。服务与工作流回归检查最终提交参数。
- 相机规则现为 camera viewpoint only，明确不限制已写好的主体转身或姿态变化；固定相机不再限定主体只能微动。
- 酒杯示例首帧保留完整杯子与手/地面关系，碎裂只出现在 actionBeat；婚礼、宣言示例也改成单一瞬间。
- 生图原始具体场景前置于分析摘要，分析/自动分镜共享首帧规则；分析缓存 v3、导演缓存 v6。
- 尾帧图提示词允许采用明确的末端景别，不再一边要求末端特写、一边强制沿用首帧景别。

### 剩余阻断：辅助尾帧门控不足以支持“无法确定一致时跳过”的承诺

位置：`app/src/lib/video-direction-fidelity.ts:17`，以及 `jobs/video.ts:219` 和 `workflow/steps/videos.ts:208` 的调用。

`canUseDirectedTail` 仅比较 actionBeat 原文、数据库 cameraMovement，并在完整提示词中查找动作子串；它不核验完整提示词的运镜约束，也不接收或校验 endFrameDesc。因此以下两种相反结果都返回 true：

```ts
canUseDirectedTail(
  {},
  { actionBeat: "放下杯子", cameraMovement: "orbit" },
  "固定机位，放下杯子"
); // true：DB无运镜时，完整提示词的固定机位没有进入比较。

canUseDirectedTail(
  { actionBeat: "右手放下杯子", cameraMovement: "static" },
  {
    actionBeat: "右手放下杯子",
    cameraMovement: "static",
    endFrameDesc: "杯子仍举在头顶，手指紧握杯柄",
  }
); // true：终态本身未被检查。
```

第二例在运行时传入包含 endFrameDesc 的 VideoDirection 对象，结构类型不会移除该字段，但门控完全忽略它。只要变化幅度为 large、模型支持首尾帧，当前调用链就能把该 endFrameDesc 送入辅助生图，再将生成图交给视频模型。第一例则能让已确认的静态相机与导演环绕尾帧相冲突。

建议的最小修复是保守禁用无法核验的辅助尾帧：对完整作者提示词不能仅凭动作子串判定一致；对已确认动作无法验证的 endFrameDesc 不自动生成/提交。也可引入有收据的独立语义核对，明确检查最终采用动作、运镜和终态。用户显式提供的尾帧可维持现有优先级。需补服务/工作流测试，断言冲突情况下 `generateIntraShotTailFrame` 未被调用，而最终视频提示词仍保留原动作；不能仅靠单独函数字符串断言证明该路径。

### 本次验证

在 `app/` 运行：

```text
node node_modules/vitest/vitest.mjs run \
  tests/lib/prompts/image-frame-quality.test.ts \
  tests/lib/prompts/shot-direction.test.ts \
  tests/lib/prompts/video-prompt.test.ts \
  tests/lib/prompts/limited-animation.test.ts \
  tests/lib/video-direction-cache.test.ts \
  tests/lib/video-direction-fidelity.test.ts \
  tests/services/generation-jobs-safety.test.ts \
  tests/services/generation/video-director.test.ts \
  tests/services/agents/workflow-motion.test.ts \
  tests/services/generation/tail-frame.test.ts \
  tests/lib/prompt-builder.test.ts
```

结果：11 文件、141 项通过，2.74 秒。额外用本地 TypeScript transpileModule 加载实际 `canUseDirectedTail`，上述两例实测均返回 true；无网络、模型或数据库调用。静态审查与单元测试不能证明真实生成画面的动作/声音/字幕或观看质量，仍须后续实际成片复核。


## 2026-12-01 16:28 UTC 最终独立代码复审

**结论：PASS，本次代码复审通过，未发现剩余发布阻断。** 此结论针对当前 `app-files.json` 所列代码与测试，不替代主流程最终类型检查、完整回归、发布构建和上线核验，也不代表真实模型成片质量通过。历史两次失败记录保留。

已确认修复：

- 初次三项阻断已解除：手动任务完整保留已确认提示词，无提示词时已有动作/运镜优先；自动工作流也保留作者动作/运镜；相机规则不再禁止明确的主体转身；酒杯首帧仍完整，碎裂留在后续动作。
- 后续辅助尾帧阻断已解除：字符串匹配门控 `canUseDirectedTail` 及其文件已移除。`generation/jobs/video.ts` 和 `agents/workflow/steps/videos.ts` 均不再导入或调用 `generateIntraShotTailFrame`/`shouldGenerateTailFrame`。因此即便导演返回相同动作文字但相反的 `endFrameDesc`，这份未核验终态也不会自动转成尾帧图片或下发给视频模型。
- 用户明确传入的 `lastFrameImage` 仍由任务入口保存并传给分段器；分段器继续只在末段且模型支持首尾帧时下发。辅助尾帧暂停不会清空用户的显式选择。
- 新服务/工作流回归使用“右手放下杯子，但尾帧仍举在头顶”的导演响应，断言辅助尾帧生成未被调用、最终视频提示词保留作者动作、未注入自动尾帧；另有显式用户尾帧保留回归。
- 原始生图场景优先于提炼摘要，首帧规则覆盖分析与自动分镜，分析缓存 v3、导演缓存 v6；短视频完整视频路径接入共享动作/场景纪律，纯图路径仍明确没有连续人物动画能力。

本次在 `app/` 运行：

```text
node node_modules/vitest/vitest.mjs run \
  tests/lib/prompts/image-frame-quality.test.ts \
  tests/lib/prompts/shot-direction.test.ts \
  tests/lib/prompts/video-prompt.test.ts \
  tests/lib/prompts/limited-animation.test.ts \
  tests/lib/video-direction-cache.test.ts \
  tests/services/generation-jobs-safety.test.ts \
  tests/services/generation/video-director.test.ts \
  tests/services/agents/workflow-motion.test.ts \
  tests/services/generation/tail-frame.test.ts \
  tests/lib/prompt-builder.test.ts \
  tests/lib/short-video-creation.test.ts \
  tests/lib/short-video-script-direction.test.ts \
  tests/lib/short-video-trend-context.test.ts
```

结果：13 文件、165 项通过，3.92 秒；`git diff --check` 通过。审查输入 SHA256 留于 `.codex/artifacts/comic-prompt-quality-20261201/independent-final-review-inputs.json`。本次未修改应用代码、调用真实模型或写生产数据。

保留的能力边界：旧镜头仅有 `description`、缺少 `actionBeat` 时，默认微动纪律仍可能限制其动作；应补齐明确动作后再生成。提示词约束不是语义验证器，实际画面动作、人物/道具连续性、声音/字幕边界与封面仍须按项目门禁独立复核。自动辅助尾帧待有可核验终态审核后再恢复。
