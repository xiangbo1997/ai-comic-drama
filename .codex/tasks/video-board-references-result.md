# 视频画板 @引用实现交付

已新增：

- `app/src/lib/video-board-references.ts`
- `app/tests/lib/video-board-references.test.ts`
- `app/tests/fixtures/video-board-banquet.ts`

导出 `VideoBoardReferenceZ`（另名 `videoBoardReferenceSchema`）、`VideoBoardReference`、`VideoBoardReferenceCandidate`、`VideoBoardMention`、`CompiledVideoBoardMention` 及任务约定的四函数。

alias 含前导 `@`。半角与全角标记等价匹配，出现范围保留原字符，统一 UTF-16。已知别名最长匹配，数字边界防止 `-1` 截断 `-10` 或声音基础别名截断 `-2`。未知标记保留待确认，不猜资源。解析不会改写原文。

编译依据引用目录生成有序附件，按具体 mediaId/contentHash/purpose 去重；同资产不同媒体保留两个附件。起画参考若指定则移到首槽。请求副本图像标记变为 `[图N]`，声音标记只从副本移除，其后重复“的声音”等正文保留。返回 sourcePrompt、compiledPrompt、compilerVersion、附件和 occurrence→slot/media/hash 映射。未知标记仍在副本且列 unresolved，生成层必须据此阻止未处理图像下单。

单处替换为另一资源会复用目标已有别名或分配新别名，并避开其它未确认标记的编号，防止一次选择暗中确认其它标记。整卡替换保留旧 alias 和 referenceId，更新资源目标。目录别名与ID冲突会报错。

宴会厅原文 fixture：图像8处（林秀兰5处、其余3各1处）、4媒体，音色2处。坐标、四镜、对白与重复声音表述逐字保留。

验证：

- 新模块红测确认缺模块后实现。
- `pnpm exec vitest run tests/lib/video-board-references.test.ts tests/lib/storyboard-reference-query.test.ts` 通过18/18。
- `pnpm exec vitest run tests/lib/video-board-references.test.ts --coverage --coverage.include=src/lib/video-board-references.ts --coverage.reporter=text --coverage.reportsDirectory=/tmp/video-board-reference-coverage` 通过15/15；statements95.96%、branches89.02%、functions100%、lines97.16%。
- 新增3文件 Prettier/ESLint 通过。
- 初轮 UTF16测试的结束值手工误算为9，修正为正确8，未更改正确解析逻辑。随后测试暴露的编号声音前缀与未确认标记碰撞已修复。

本模块不承担资产权限、审核状态、媒体哈希读取及供应商能力核验，这些必须由服务端保存/生成层重校验。未执行数据库、浏览器或实际生成验收，不代表已上线。

## 追加：前驱尾帧槽偏移

`compileVideoBoardPrompt` 新增 `options.slotOffset?: number`，默认0；合法非负整数，外部前驱尾帧占图1时传1，本卡attachments仍只列真实4媒体，正文协议别名编译图5。定向单测新增后16/16通过，Prettier/ESLint通过。独立生成链路首审另见 `.codex/tasks/video-board-generation-review.md`，尚有阻塞，未作为上线通过。

偏移追加后覆盖率：16/16，statements96.06%、branches89.88%、functions100%、lines97.24%；git diff --check通过。
