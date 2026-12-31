# 11 系列、项目助手与 MCP

## 系列

把多集组织在一起，共享世界观、角色和前情。状态：已实现。

- `Series.bible` 保存世界观、画风和基调。创建新集时带入编号、角色和上一集前情。
- `chronicle` 用文字模型从已完成的集提取大事记和伏笔，不扣平台积分，结果可以修改。
- `StoryBible` 保存带版本的故事设定，规则在 `lib/series-memory.ts` 和 `services/series/`。
- 删除系列不删除其中的项目，只解除关联。

| 接口 | 方法 | 说明 |
| --- | --- | --- |
| `/api/series`、`/api/series/[id]` | GET POST、GET PATCH DELETE | 系列 |
| `/api/series/[id]/episodes` | POST | 新增一集 |
| `/api/series/[id]/chronicle` | POST | 提取大事记 |

## 项目助手

项目和系列页面的对话窗口。状态：已实现。

- 对话绑定当前作品，工具只能操作该作品，模型不能换成别的用户或作品。
- 能讨论剧情、联网搜索、读取项目、修改用户明确要求的文字、设置配乐、创建自动制作计划。
- 只有明确要求修改时才写入，写入后显示真实操作记录。
- `AssistantThread`、`AssistantMessage`、`AssistantRequest` 保存对话。同一作品同时只有一条回复在执行，请求编号用于去重。
- 用户确认过的偏好保存在剧集记忆里，模型不会自动写入。知识条目由 `/api/assistant/knowledge` 管理。

### 自动制作

用户选定本集、模型、积分上限和修复轮数后查看计划，确认一次再执行。计划和进度存在 `GenerationTask`，网页进程每 15 秒推进一次，每进程最多两个项目。结果不明会暂停，不自动重新提交。细节见 [项目 AI 助手](../project-ai-assistant.md)。

| 接口 | 方法 | 说明 |
| --- | --- | --- |
| `/api/assistant` | GET | 对话、记忆和忙碌状态 |
| `/api/assistant/messages` | POST DELETE | 提问、清空对话 |
| `/api/assistant/memory` | PATCH | 修改记忆 |
| `/api/assistant/knowledge` | GET POST | 知识条目 |
| `/api/assistant/plans/[requestId]`、`/api/assistant/plans/[requestId]/events` | GET | 计划和进度流 |
| `/api/assistant/executions`、`/api/assistant/executions/[id]` | GET POST | 自动制作计划、确认、继续、停止 |

## 辅助起草

只返回草稿，由用户保存，不扣平台积分。

| 接口 | 方法 | 说明 |
| --- | --- | --- |
| `/api/assist/worldview-draft` | POST | 世界观 |
| `/api/assist/character-roster` | POST | 角色名册 |
| `/api/assist/appearance-draft` | POST | 外貌字段 |
| `/api/assist/prompt-suggest` | POST | 提示词建议 |

## MCP

外部 AI 工具用密钥访问 `/api/mcp`。状态：已实现。

- 在设置里创建密钥，只在创建时显示一次，数据库只存哈希。删除后立即失效。
- 工具：`draft_worldview`、`create_project`、`generate_drama_script`、`script_to_storyboard`、`draft_character_roster`。没有生成图片、视频和支付的工具。
- 资源：`comic://projects`、`comic://project/{id}` 及其 `storyboard`、`characters`、`progress`，`comic://series/{id}`。
- 只能读写密钥所属用户的内容，按密钥限流。

| 接口 | 方法 | 说明 |
| --- | --- | --- |
| `/api/mcp` | GET POST | 协议入口 |
| `/api/user/mcp-keys`、`/api/user/mcp-keys/[id]` | GET POST、DELETE | 密钥 |

## 代码

`services/series/`、`services/assistant*`、`services/assistant-execution/`、`lib/mcp/`、`components/assistant/`。
