# 视频画板前端实现（进行中）

新增组件 `app/src/components/video-board/VideoBoardWorkspace.tsx` 与 `VideoBoardPrompt.tsx`，接收 projectId，调用共享任务约定API。

已接：多卡默认设置/数量/复制/移动/移除、来源分镜导入预览、完整正文、具体图像/音色候选、待关联定位选图、单处或整卡替换、素材池次序/解除引用、上传拖放/手机按钮、起画图和候选数、前驱卡、正文镜头列表、本地候选并列比较、请求编译预览、服务端保存/CAS反馈/持久operationId重放/自动保存/本机草稿恢复/历史恢复、单卡/批量生成和轮询恢复、下载、采用冲突选择。

模型复用 ModelSelector；资产媒体预览真实路径是 /api/asset-media/[id]/content。上传 mediaId=upload:ID 的预览还等待主 agent 提供内容路由。音色只关联，当前生成通道 picture-only，界面明确不会发送音色或自动完成配音。提示词结构候选为本地编辑，没有伪称AI优化。

验证：定向 tsc frontend config 通过；ESLint组件+fixture+spec通过。浏览器 `pnpm test:components video-board.spec.ts` 3/3通过：390/1366原文、保存冲突保留、生成等待刷新恢复；单处图替换四周正文保真、待关联解除、复制。初次测试locator exact text不匹配和重复保存文案选择失败已修正，后新增替换用例暴露候选图片用途未展示，修复显示purpose后通过。

待补：上传预览内容URL与发布级真实浏览器联调，主agent独立审核、后端能力及发布。尚未发布，不声称模拟通过等于真实模型质量。

## 最新补充
- 已读取 `.codex/tasks/video-board-frontend-next.md`，旧逐镜入口已加入，UNKNOWN结果提供 `POST generate {action:'resume',resultId}` 查询原供应商任务，按钮显示等待。
- 上传预览已接 `GET video-board/media?id=UPLOAD_ID`，上传后由客户端稳定分配新alias，避免同名上传冲突；已有本卡上传素材也进入@候选。
- 批量下载已接服务端ZIP接口，优先采用结果；未采用卡片必须显式选择“选为批量下载版本”，不再循环点击a或静默选最新。
- 采用请求响应丢失在当前页面内保持同operationId及预期时间线版本。远端版本读取后可展开正文比较，当前草稿不覆盖；自动保存关闭，由作者手动保存。
- 加入撤销上次编辑，正文与引用目录同步恢复。生成前若保存期间又有新输入，阻止提交旧稿并提示再次生成。
- 4/4 Playwright通过，含新增卡数量、来源导入预览和上传失败；最新代码格式/ESLint/定向TypeScript在最后复查。
- 当前未实现“自动生成AI优化建议”和“原生配音合成”，没有伪装入口；提供本地结构候选编辑、正文空间锚点/镜头顺序查看、音色关联及picture-only说明。模型能力仍由服务端预检准入，不声称草稿视频/1080P/参考视频已接通。

## 最终追加UI状态
AI optimize候选和多角色配音UI已完成，6/6浏览器、2/2对白范围单测、ESLint、定向TS通过。实际声音后端和供应商尚待主agent集成验证。完整状态见 video-board-extra-ui-status.md 与 video-board-product-review.md。
