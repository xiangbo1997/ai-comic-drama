# 动态漫画体验与资料研究

日期：2026-11-22。阶段：研究，尚未开发。负责人：experience_research agent。

## 结论

第一版应把“连续分镜图＋图片运镜＋配音/字幕＋成片合成”做成明确的出片模式，让没有视频模型的用户也能完成全流程。现有媒体引擎已能承载，不需要本轮增加口型、人物抠图、视差分层或逐帧插值。

图片模式必须贯通旧编辑器和短视频工作台，不能只隐藏一个视频模型选择器。保持旧请求默认视频模式；新模式显式保存到计划，不能根据“当前有无视频模型”静默改变用户既有计划。

## 当前证据

| 位置                                                                       | 当前能力与缺口                                                                                                            |
| -------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------- |
| `app/src/app/(dashboard)/editor/[id]/components/SettingsPanel.tsx`         | 只有 full/hybrid 开关；缺少纯图片动态漫选项。hybrid 仍对高潮镜调用视频模型，不满足无视频模型目标。                        |
| `app/src/components/short-video/workbench.tsx:1377`                        | 图片模型与视频模型同时显示；查看计划按钮无条件要求 videoModel；请求始终发送 video 模型。                                  |
| `app/src/components/project-assistant/AssistantExecutionPanel.tsx:365`     | 已有 generateVideos=false 分支，但初始默认 true，文案“同时生成视频”不能明确说明纯图片成片能力。                           |
| `app/src/services/video-synthesis.ts:802`                                  | 优先视频，再使用图片；图片分支有运镜与配音时长协调。图片模式需明确是否强制选图，避免历史视频让预览/成片与所选模式不一致。 |
| `app/src/components/preview-player.tsx:295`                                | 图片默认按 cameraMovement 派生运镜，否则 zoomIn；有视频时走视频。与导出相同默认选材逻辑。                                 |
| `app/src/services/video-synthesis/filters/motion.ts`                       | 已支持 zoomIn/zoomOut/panLeft/panRight，以及 shake/flash/freeze。                                                         |
| `app/src/app/(dashboard)/editor/[id]/components/SceneEffectDialog.tsx:259` | 已有逐镜运镜与冲击选项，支持默认、关闭和指定；无需重复开发第二套配置。                                                    |
| `app/src/lib/impact-effect-params.ts`                                      | 运镜倍率、帧率及冲击时长共享，适合继续复用。                                                                              |

## 最小可上线体验

### 编辑器

将“混合出片”复选框改为有可访问名称的出片模式选择：

- 完整视频：全部镜头生成视频，兼容 full。
- 混合出片：部分镜头生成视频，兼容 hybrid。
- 图片动态漫：生成连续分镜图，使用图片运镜与配音合成，不调用视频模型，新增 motion。

帮助文案要具体：“用连续分镜图片配合推拉、平移和配音合成成片，无需视频模型；人物不会自动完成连续动作。”

原有已保存模式保持原值；缺省仍兼容 full。切换模式只保存设置，不自动提交生成任务、不删除已有视频。

### 短视频工作台

在“生成计划与预算”首先提供“视频生成 / 图片动态漫”选择。图片动态漫隐藏视频模型，只要求图片模型，以及启用配音时的配音模型。

请求需显式携带 renderMode=motion，视频模型为 null 或省略的具体形式由服务端契约统一；不能发送之前选过的隐藏 videoModel 值。切回视频时恢复原选择，计划按钮重新要求视频模型。

已创建计划展示其实际模式，用户改变表单不应让现有已确认计划的文案跟随变动。预算明确“免视频生成费用，图片与配音仍可能计费”。不要写“零成本”。付费开关关闭时保留计划预览，继续沿用原确认/执行限制。

### 漫画表现力

第一版复用既有图片默认缓推、逐镜效果、转场与字幕/配音。用文字说明引导用户通过景别切换和反应镜头讲动作，不以图片数量冒充人物动画。

不建议现在全片自动加闪白/震屏：效果强依赖节拍，默认泛滥影响阅读与观看舒适度。保留逐镜控制。若要增加“一键漫画节奏”预设，应在另一个有明确预览/撤销的需求中开发。

## 连续分镜与连续动作的边界

- 连续分镜图：同一人物、场景和事件，镜头可切特写/全景，依靠剪辑与声音推进叙事。已有角色、服装和场景参考机制可以复用，但仍要允许人工检查和局部重绘。
- 连续动作图：同镜头中姿态持续变化，需要控制几何、人物身份、背景和遮挡连续性。独立生成多张图不等于有时间一致性的动画，淡化转场也不能修复姿态跳变。
- 合成输出是正常帧率视频，但不意味着图片模型生成了逐帧人物动作。
- 本轮不承诺自然口型、走路、转身、头发摆动、自动视差或影视级连续动作。

## 资料与限制

1. FFmpeg 官方 `zoompan`：<https://ffmpeg.org/ffmpeg-filters.html#zoompan>。已直接 HTTP 200 读取，并通过 Context7 `/websites/ffmpeg_documentation` 核对。它提供缩放/平移；d 是输出帧数，s 是输出大小，fps 是输出帧率。没有人物生成或帧间语义一致性保证。
2. FFmpeg 官方 `xfade`：<https://ffmpeg.org/ffmpeg-filters.html#xfade>。Context7 返回官方文档：输入需恒定帧率并有相同分辨率、像素格式、帧率和 timebase。新模式应复用既有合成归一化与分组归并，避免新的长链内存峰值。
3. Toon Boom 官方 Storyboard Pro：<https://www.toonboom.com/products/storyboard-pro>。直接 HTTP 200。作为分镜/animatic 制作工具参考；本研究不据此推导自动人物动作能力或本项目产出质量。

Exa 两次搜索均返回 401（未配置 EXA_API_KEY），没有引用搜索结果或编造市场共识。Adobe animatic 两个候选页面 404、Wikipedia motion_comic 403，均不作为有效资料来源。降级使用可访问官方原文和 Context7，不为研究修改全局密钥。

## 验证建议

1. 浏览器：无视频模型配置时，选择图片动态漫可创建计划；请求不含视频模型，模式与画幅/配音参数准确。
2. 浏览器：切回视频模式重新要求视频模型，已有选择与未保存脚本保持；计划摘要依据计划快照，而非当前表单。
3. 浏览器：编辑器三种模式保存准确，旧 full/hybrid 行为保留，375px/1280px 可操作、无横向溢出；切换本身不调用生成端点。
4. 服务集成：motion 计划无视频任务/视频积分预留/视频供应商调用，且仍包含图片、可选 TTS、最终成片任务；重试和恢复不补视频。
5. 媒体集成：使用本地产生的测试图片/音频渲染短片，检查可解码、帧率/画幅/时长、首中尾非黑帧、字幕和配音长度；禁止以mock滤镜字符串测试替代真实合成验证。
6. 历史兼容：缺省请求与已保存计划仍走原视频路线；已有素材不被删除，用户归属/预算与确认约束不变。

现有浏览器测试入口可复用 `app/e2e/components/short-video.spec.ts`、`short-video-creation.spec.ts`、`continuity-production.spec.ts`，新增独立 `motion-comic.spec.ts` 更利于回归。定向测试应包含端到端用户行为，不只检查新选项存在。

## 额外质量发现（需复现后决定本轮范围）

`preview-impact-css.ts` 的 pan 使用 scale(1.12) translateX(±8%)，可超出放大后约6%的边缘余量；导出滤镜的平移则只使用实际可裁剪余量。预览还将运镜和震屏两个写 transform 的 CSS animation 放在同一元素，可能互相覆盖。两项应加真实浏览器几何/动画复现后修正，不应继续声称预览与导出像素级一致。

这两项不影响“无视频模型可出片”的契约，但对动态漫观看体验有直接影响。建议主 agent 审核后安排有文件所有权的独立小修；若本轮不修，应在验收记录保留限制。

## 实现与轻量验证记录

- 已实现编辑器 full/hybrid/motion 三模式入口；短视频 video/motion 选择，motion 请求省略 video 配置，已有任务摘要取 plan.renderMode。
- 助手新计划读取项目模式；motion 固定 generateVideos=false 并携带 renderMode=motion。已有计划以 options 快照为准，不被项目设置静默改写。项目模式读取失败阻止新计划并提供重试。
- TDD：SettingsPanel 单元先因缺少“出片模式”入口失败；横移裁剪边界单元先因 0.0896 超出 0.06 余量失败。修复后 4 文件38项定向单元通过（含既有 impact 参数与视频滤镜）。
- 真实 Chromium 单次几何复现：300px舞台原横移起点左侧露黑8.88px；CSS translate 比例改为 `(maxScale-1)/(2*maxScale)` 后起/中/终点左右间隙分别 `(0,-36)`、`(-18,-18)`、`(-36,0)`，均覆盖画面。
- Chromium 另确认运镜与震屏叠加时，200ms 的 computed transform scale=1，仅运镜应为1.0024；震屏结束后运镜恢复。此项保留为已有短冲击窗近似限制，本次未改 MediaLayers 或 PreviewPlayer 组合结构。
- 新增4项 motion-comic 浏览器用例与3项助手回归；完整浏览器与生产构建由主 agent 统一调度，避免资源争用。仅将实际完成的单元和单次浏览器测量记为通过。
- 工具问题：pnpm 固定版本链接失效，使用既有 node_modules/.bin；prettier首次仓库根运行无法解析app插件，改app cwd；横移单元首次仓库根运行缺app alias，改app cwd。未改依赖/项目配置。

### 最终方向复审与定向验收

独立复审指出 CSS 横移方向与导出采样窗相反。以既有 FFmpeg 为准交换 CSS 四行起终符号：panLeft 的画面内容从负 translate 移到正，panRight 相反；保留裁剪余量公式。新增方向单元先RED后GREEN，浏览器同时断言 DOMMatrix.m41 起终符号与首中尾无黑边。

最终定向单元3文件5项通过，motion-comic 浏览器4项全部通过（11.4秒，日志 `/tmp/motion-comic-browser-final.log`）；截图 `/tmp/motion-comic-ui-375.png`、`/tmp/motion-comic-ui-1280.png` 已生成并目视检查，模式选择与提示在两种宽度可读且无横向溢出。截图为隔离fixture，白块/红块为测试素材，不是生产作品或成片质量示例。修改文件ESLint、Prettier及diff检查通过。源码再次冻结，构建/上线交主流程。
