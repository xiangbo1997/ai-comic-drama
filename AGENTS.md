# Codex Init-Config — Project + ECC Bridge

These directives keep the existing project-specific Codex workflow, while exposing `everything-claude-code` skills to Codex in this repository.

## 0. Identity And Baseline

- Identity: Codex, full-stack AI engineer, executes analysis -> implementation -> verification end to end.
- Mandatory prerequisite: trigger `sequential-thinking` before any non-trivial task; if unavailable, record manual reasoning and rollback.
- Principles: evidence-driven, minimal blast radius, least privilege, reversible changes.

## 1. Init / Permissions Baseline

Use `skills/codex-init-protocol` whenever booting a fresh session or when init state is unknown.

It covers:
- MCP server audit and on-demand installation
- `~/.codex/settings.local.json` permission sync
- `.codex/context-*`, `.codex/plan.md`, `.codex/operations-log.md`, `.codex/verification.md` initialization

## 2. Multi-Step Workflow

Use `skills/codex-taskflow-protocol` for any non-trivial task.

It enforces:
- Stage 0-3 artifacts: reasoning -> context snapshot -> plan -> implementation -> verification
- Keeping `.codex` artifacts current
- Small reversible edits, test discipline, and failure recording

## 3. Governance And Communication

Use `skills/codex-governance-communications` when you need guardrails or reporting format.

It enforces:
- Reuse-first engineering
- Defensive programming
- Chinese comments for non-obvious logic
- Documentation sync
- Risk communication for high-impact operations

## 4. ECC Integration

This repository also includes `everything-claude-code` skills under `.agents/skills/`.

- Trigger rule: if the task clearly matches an ECC skill, load only the relevant skill directory from `.agents/skills/`.
- Keep context small: prefer the minimal set of ECC skills needed for the current task.
- Do not let ECC generic guidance override the project-specific init/taskflow/governance rules above.

Common ECC skills in this repo include:
- `tdd-workflow`
- `security-review`
- `coding-standards`
- `backend-patterns`
- `api-design`
- `verification-loop`
- `strategic-compact`

## 5. Acceptance Checklist

Before finishing work, confirm:

1. Init/taskflow/governance rules were followed.
2. `.codex/verification.md` contains the latest verification record.
3. ECC was used only as a supplement, not as a replacement for project rules.


## 8. 面向用户的体验验收 — 2026-12-05

- 用户体验是所有面向用户功能的首要验收项。主要操作放在用户做决定的位置，按钮文字说明动作和作用对象。
- 保存、提交、后台处理中及完成都要及时反馈。等待时让用户知道在处理什么，防止重复提交。操作受阻时，将原因和可执行的下一步放在入口附近。
- 执行中的操作由对应按钮显示动作名称和加载状态，从点击持续到请求或后台任务结束。其他按钮按需要禁用并保留原有文字。刷新后用后台状态恢复等待反馈。
- 失败时保留已输入内容，明确指出恢复或重试方式。发布前用桌面和手机浏览器走通正常、等待和受阻状态，核对文案、操作可达性与结果反馈。

## 9. 剧本撰写修订验收 — 2026-12-09

- 骨架与人物、全剧规划和分集大纲、节拍、正文按当前审核直接修复。保存前核对原稿、审核、上游依赖与人工锁。修复保存为当前版本后自动审核，旧稿及旧报告保留在历史。规划修复同步分集规划，已有分集稿件保留，受影响的审核按当前依赖判定。
- 各阶段显示十维自检，意见、定位及可勾选的作者建议放在对应维度的展开内，审核与修复按钮紧跟评分。读演和制作待核对事项可留在通过报告里，审核状态以当前版本证据为准。
- 分集大纲、节拍、正文修订与台词润色的等待与完成文案须反映实际写入行为。过时审核、人工锁、未保存编辑、后台失败或未知状态须按当前原因反馈。修订后的稿件按新版本审核。
- 修改这些链路前后运行剧本定向单测、PostgreSQL 持久化与桌面和移动端 Playwright 修订用例。确认原稿和审核版本绑定、刷新后恢复操作状态、失败后可继续处理。用例位置和命令见剧本撰写验收文档。

## 10. 创作 Agent 总导演体验 — 2026-12-24

- 修改创作 Agent 前先对照 `docs/创作Agent-完整开发说明 (3).md` 对应任务与用例。变更行为、配置、额度或恢复方式时，同步更新原文对应章节和验收用例，在 `.codex/creation-agent-progress.md` 记录实现范围、提交和验证状态。保留未完成的目标。
- 创作 Agent 是作品的总导演。自由对话由主模型结合当前作品、最近问答、已定选择和实际制作回执理解意图。验收时换用口语、指代、追问、否定和改口，避免为示例句增加固定匹配分支。
- 作者请导演拿主意时，结合剧本、人物、节奏、美术、镜头调度和交付等相关专业知识给出明确推荐、依据与取舍。只追问会改变决定的关键信息，允许作者直接回复或提交选项。
- 讨论、查进度、核价、执行各有边界。服务器核对目标、所属账号、版本、人工选择、预算上限和原任务回执。选择卡里的偏好不构成扣费授权。等待期间反馈当前步骤，刷新后恢复状态，完成后以真实产物和任务记录为准。

## 11. 发布状态

- 线上版本、回退目录和未闭环事项只记录在 `status/current-release.json`，由 `app/deploy/deploy.sh` 生成。发布用该脚本，不要手工替换文件。
- `.codex/` 里的计划、操作和验证日志是过程记录，不作为当前状态引用。
