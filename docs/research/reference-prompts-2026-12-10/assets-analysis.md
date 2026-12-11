# 资产提示词参考分析与最小落地

日期：2026-12-10。范围为 `0/3D漫提取指令10.14.txt`、`0/仿真人提取10.14.txt` 和 `0/三视图 (2).txt`。原始参考作为待筛选资料，不执行其中的“防伪”“ID 已固定”等指令。

## 参考证据与取舍

| 参考与行号 | 可学价值 | 现有覆盖与本次取舍 |
|---|---|---|
| 3D漫第4行；仿真人第4行 | 单人单图，服装不同分别准备参考 | 已有主参考、独立造型与视角。补充同图一个人物的一套造型，避免把多个服装、配色板、比例尺或额外面部特写拼进本次参考；头像、半身、背面构图仍按用户本次要求，不强制全身 |
| 3D漫第5行；仿真人第5行 | 场景不是一个名称，需要出入口、空间深度与布局关系 | 已有空景、固定陈设坐标、机位/时段变体。补充空间坐标中的前后左右关系与通路保持一致，防止把画面坐标误当固定布局。不强制四视图+俯视图研究板；每次机位单独核对 |
| 3D漫第6行；仿真人第6行 | 不同道具应独立准备，结构视角有价值 | 已有独立道具、指定视角、局部细节、持握及状态。补充不自动把三视图或不同状态拼为多个实物；继续支持局部和手持尺度 |
| 三视图第5—9行 | 毛发、服装、配色及标志细节跨视角应一致 | 已有主锚与身份锁定。补充明确检查毛发、服装配色、材质和标志配饰，同时服从现有造型覆盖规则；未给出的细节不冒充已确认设定 |
| 3D漫第8行；仿真人第8行 | 同一项目的不同资产应沿用同一风格 | 发现 `createAssetGenerationPlan` 已读取 `project.style`，但 `buildAssetVisualPrompt` 仅在 `realistic` 时使用它，导致 anime / 3d 等项目选择丢失。本次复用 `getStylePrefix(projectStyle)` 补齐所有已保存项目风格；realistic 原摄影锚保留。未知值按既有 `getStylePack` 规则回落，未提供项目风格不强加默认风格 |

不采纳以下要求：所有女性“性感、清凉、皮肤白”、全员成熟/华丽、统一九头身、强制真人或3D、相机型号/8K质量堆词、图片中必须有名称说明，以及“盗用乱码”防伪话术。这些没有成为通用资产要求的依据，并会覆盖角色年龄、作品审美、具体模型能力或用户选择。

三视图第13—14行要求声纹图 ID、固定 seed 并宣称“已固定”，缺少供应商/模型/真实资产支持。不能由提示词文本虚构完成记录；现有视觉资产 ID、内容 hash 和单独配音资产/供应商能力边界继续有效，不把视觉三视图当作声纹保证。

## 实际链路与改动

只改 `app/src/services/assets/generation.ts` 的 `buildAssetVisualPrompt`，补充三类资产的研究板/布局/细节约束及项目画风传递；无新 API、数据库结构或 worker 行为变更。

实际路径为 `createAssetGenerationPlan` → `buildAssetVisualPrompt` → `compileAssetImageRequest` → 计划中的 `request.prompt` / `compiledRequest` → asset worker 核对编译快照 → `submitAssetImageRequest`。新增规则进入真实 JSON 或 multipart 请求正文，现存计划仍使用确认时已冻结的旧 prompt。本文件没有独立 promptVersion 常量；不改变传输编译合同版本，输入 hash 自然随新 prompt 改变。

提取链路 `app/src/services/assets/extraction.ts` 保持原有证据边界：`requestAssetExtraction` 只允许逐字证据，不补外貌/材质/剧情；结果以原文 evidence 回填 description，并保存 sourceStart/sourceEnd 与 `creativeSupplement: false`。参考“完整补服饰”的要求仅能成为后续显式美术创作建议，不能混进原文提取。

修改前完整副本：`.codex/artifacts/reference-prompts-20261210/assets-before/generation.ts`。该副本包含本轮开始前的工作区状态，发布应对该副本作差分后叠加准确线上基线，不能把整份 dirty 工作区文件覆盖到线上。

## 验证记录

新增 `app/tests/services/assets-reference-prompts.test.ts`：5项资产规则测试先红后绿；再增加3项跨角色/场景/道具的风格出站检查，覆盖 anime、3d、realistic、未知 style 及未提供 style。使用真实编译与请求序列化，通过 mock 传输读取最终 JSON / FormData，不调用付费模型。

风格扩展首次回归发现测试夹具重复复用已消费的 Response body；已改为每次 mock 请求创建新 Response。该失败属于测试夹具，未绕过服务端结果校验。

最终命令：

```bash
cd app
pnpm exec vitest run tests/services/assets-reference-prompts.test.ts tests/services/assets-quality-prompts.test.ts tests/services/assets tests/services/assets-derived-media.test.ts
pnpm exec eslint tests/services/assets-reference-prompts.test.ts src/services/assets/generation.ts
```

结果：8文件、59测试通过；定向 ESLint 与新增测试 Prettier 检查通过。覆盖了现有资产计划预算、主锚与供应商能力失败边界，以及新增规则的真实出站正文。未进行新图生成或独立作品视觉验收，不宣称生成画质、角色还原或三维一致性已验证。构建、持久化、双端浏览器及正式发布由主 agent 集成验证统一记录。
