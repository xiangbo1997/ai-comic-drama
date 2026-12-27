# 第 1 轮审核：事实、快照、许可和来源

审核日期：2026-12-15（UTC）

## 结论

主文档的两个外部仓库 commit 与本地浅克隆一致，许可证描述与两个仓库根目录 LICENSE 一致。文档明确写出未安装依赖、未启动、未调用第三方模型，事实、推断和建议基本分层。没有发现会改变路线的事实错误。

## P1 问题

1. 当前项目基线的链接 `../app/src/app/(dashboard)/dashboard-shell.tsx` 含括号。部分 Markdown 渲染器会把括号解释为链接语法的一部分，导致路径不可点击。建议改用带尖括号的目标或直接引用本地路径。
2. 文档在“固定快照”表中将 Toonflow 许可证简写为“根目录 MIT，第三方节点和素材仍需分别核对”，在“不建议直接复制”中再次说明该边界。建议在参考材料中增加两个仓库根目录 LICENSE 链接，读者可以直接复核。

## P2 问题

1. Toonflow 的“干净片段和带镜号、时间码、字幕的审阅片可以分开输出”来自 TrumanMap 导出实现和 README，建议加上具体实现路径 `exportRender.ts`，便于复核干净片段来源。
2. Xiakeman 的“输入会先判断是小说、标注剧本还是松散剧本”同时来自 `ScriptInput.tsx` 和功能文档。建议在正文引用源码路径，避免读者误把 README 的产品说明当作已运行验证。
3. 当前项目“已有单元、API、隔离 PostgreSQL、Playwright、生产构建和 worker 自检”是历史验收和当前脚本共同支持的陈述。建议保留“已经用于多条关键链路”措辞，不写成全仓所有链路均覆盖。

## 已核对证据

- Toonflow HEAD：`4c38a988cf15864603b322baa1cf23be2e4f1bad`，`LICENSE` 首行 `MIT License`。
- Xiakeman HEAD：`6e9733928c9d637e50fdabc404b17a445591a8d5`，`LICENSE` 首行 `PolyForm Noncommercial License 1.0.0`，包含 `Required Notice`。
- 两个外部仓库克隆目录均为干净工作树，主文档列出的关键源码路径存在。
