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


## 6. Persistent Product Priority — 用户于2026-12-01明确要求

- 后续所有内容更新以质量为最高产品优先级；每日3条与09:00开工是目标，不能以数量或准时为由降低成片标准。
- 不得通过删掉物理演示、全片改为文字卡或只换模板文字来让任务通过；新机制必须有实际可用的图解能力。
- 新内容须先完成来源/稿件/图解审核；出片后必须检查实际编码帧、字幕/声音技术边界与封面，独立成片复核通过才交付。失败或未知保留待核对，不能绕过门禁或伪造通过记录。
- 技术测试、分辨率、镜头数量和下载成功均不是观看质量的充分证据；不得把静帧复核说成完整听审或真实观众效果验证。
- 质量检查必须贯穿之后每次更新，不能仅为当前样片临时执行。验收参考与能力边界见 `docs/short-video/science-daily/series.md`。


## 7. 生活物理选题的长期目标 — 2026-12-01

- 流量与科普是共同目标，质量仍为前提。必须主动搜索、分析和识别受众具体问题，不以旧图解模板方便为唯一选题依据。
- 研究覆盖厨房、衣物材料、声音、光学、电器、运动平衡、出行天气等生活场景；保留可制作、待核查与待开发的候选，避免少数机制换标题重发。
- 平台作品、评论、季节线索只证明不同程度的受众需求；不得代替科学证据，不编造热度、评论、播放预测或未观看视频的内容。
- 写稿、审稿和修稿应保留选题研究与取舍理由，科学主张单独绑定可读原文。发布后以留存、理解反馈、收藏/分享和关注等实际数据复盘；没有后台数据则如实留空。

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
