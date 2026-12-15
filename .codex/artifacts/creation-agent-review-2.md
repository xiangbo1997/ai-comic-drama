# Agent 创作模式产品与前端审核（二）

审核范围：`/software/.comic-agent-launch-20261215` 当前 Agent 页面、API 调用链、任务恢复、剧本/分镜/资产产物链接与媒体制作入口。

## P1 必须修复

1. **首次对话无法在空白需求上工作**
   - 位置：`app/src/components/creation-agent/CreationAgentWorkspace.tsx:25-32`、`app/src/app/api/creation-agent/route.ts:21-27`、`app/src/lib/creation-agent.ts:3-10`
   - 页面初始化的 `title` 和 `requirements` 都是空字符串。用户按产品提示直接发送第一条自然语言描述时，`chat` 请求会先经过 `CreationBriefZ`，由于 `title.min(1)` 和 `requirements.min(10)` 直接返回 400，Agent 无法完成“对话收集需求”的核心入口。
   - 建议：为 chat 使用允许空字段的输入 schema，或在 API 中对当前 brief 使用 partial schema，再由 Agent 返回结果时使用完整 schema。start 仍使用完整 schema。

2. **媒体制作仍需人工确认，未达到页面承诺的自动推进和自动生成视频**
   - 位置：`app/src/components/creation-agent/CreationMedia.tsx:38-40,86-93`
   - ready 后仅嵌入 `AssistantExecutionPanel`。该面板明确要求先查看计划再点击确认，且其文案说明流程不含成片导出。当前 Agent 只自动保存剧本、Scene、TimedStoryboardRevision 和 LibraryAsset，图片/视频生成没有被自动派单。用户需求包含自动进入下一步并生成视频，当前链路会在 ready 后停住。
   - 建议：在 Agent run 中持久化媒体阶段任务并自动创建/确认安全的制作计划，至少将每集的图片和视频任务状态纳入 Agent 轮询结果。若保留人工费用确认，应在 Agent 页面明确标为“剧本与分镜完成，媒体需确认”，避免显示为全链路自动完成。

3. **产物入口没有直达剧本、分镜和资产**
   - 位置：`app/src/components/creation-agent/CreationMedia.tsx:66-83`
   - ready 卡片只提供 `/editor/<projectId>?legacy=1`，没有 screenplayId、timed storyboard scope 或资产库链接。用户无法从 Agent 结果直接打开写作工作区、查看独立 TimedStoryboardRevision 或核对生成的角色/地点资产，真实产物验证路径不完整。
   - 建议：API 结果返回每集的 writing workspace、project、storyboard scope 和资产 ID/数量的可用链接，页面分别提供“打开剧本”“打开分镜”“查看资产”“进入媒体制作”。

## P2 建议修复

4. **刷新后无法恢复模型选择状态**
   - 位置：`CreationAgentWorkspace.tsx:66-68,80-89`
   - GET 恢复 run 时只恢复 brief 和 run，没有将 `run.configId`、`run.modelId` 写入本地选择状态。活动任务期间不影响轮询，任务失败/停止后重新开始按钮会因 `canStart` 要求 configId/modelId 而保持禁用，用户必须再次选择模型。
   - 建议：恢复 run 时同步设置 configId/modelId，并在模型配置失效时给出明确提示。

5. **对话失败重试会重复插入用户消息**
   - 位置：`CreationAgentWorkspace.tsx:132-163`
   - 发送前先把用户消息写入 `messages`，失败后又把同一内容放回输入框。用户点击重试时会再次追加相同消息，传给 LLM 的历史包含重复消息，长对话可能扩大 token 成本并改变结果。
   - 建议：为消息增加临时 ID 或失败状态，重试复用原消息，不再追加副本。

6. **媒体结果选择器在结果集更新时不会校正选择项**
   - 位置：`CreationMedia.tsx:21-26`
   - `selectedProjectId` 只在首次渲染初始化。若任务完成后结果数组变化，当前选中的项目可能已不存在，页面只显示集选择器但不显示任何产物区域。
   - 建议：在 `episodes` 变化时检查当前 ID，不存在则选择第一集。

7. **前端展示“制作完成”与实际阶段不一致**
   - 位置：`CreationAgentWorkspace.tsx:375-386`
   - ready 后提示“剧本、分镜和资产结果已保存”，这句话本身准确，但页面紧邻“Agent 媒体制作”且上方说明自动制作，容易让用户理解为视频已完成。需要明确区分脚本/分镜/资产完成与图片/视频待确认或执行中。

## 已核对通过项

- `/creation-agent` 页面服务端校验登录，proxy 也包含路径保护。
- 页面使用 `localStorage` 恢复 brief 和对话，轮询失败会保留当前 UI 状态和输入。
- 任务 GET 使用用户归属检查，跨用户传入任务 ID 返回 404。
- `CreationMedia` 在 1280px 使用双栏，窄屏回落单列，表单控件有 aria-label，主要状态有 `role=status/alert`。
- 产物保存层创建了独立 Project、Scene、TimedStoryboardRevision、LibraryAsset，并以 `ai_agent` 标记写作 revision。
- 当前工作树 `pnpm exec tsc --noEmit` 和相关 ESLint 检查已通过。
