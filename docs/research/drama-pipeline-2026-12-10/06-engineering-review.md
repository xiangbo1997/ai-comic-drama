# 独立工程证据审核

审核日期：2026-12-10。审核者：独立 agent `audit_engineering`。审核对象为调研报告及固定提交源码，不是对目标软件的动态验收。未安装依赖、执行外部项目脚本、请求生成接口或运行合成；未验证真实成片、声音、费用和当前供应商兼容性。

## 审核结论

核心调查结论有源码依据：LingGuo 的分镜生图未消费关联资产图；LocalMiniDrama 的图片/视频 batch 为空实现，合成文档入口与实际入口不同，首段回退仍标整集完成；两个项目均不能证明“所有资产必须三视图同图”。未发现需要推翻主要建议的证据。

初审发现以下两项表述修订。两项是调研准确性问题，不应把目标项目的高影响缺陷与报告缺陷混为同一严重度。主 agent 已采纳；本审核者回读 README/02/05，确认范围条件和双路线图已补齐，以下问题现均关闭。

| 严重度 | 问题与证据 | 修订建议 |
|---|---|---|
| 中 | `02-localmini.md` 和汇总表将“全能模式按场景→角色→道具主图”表达得过宽。单镜入口 `FilmCreate.vue:6482-6498` 先执行 `canUseUniversalOmniVideoApi`，不支持时用户确认后降级；此时只选经典首帧/场景图，`collectSbSceneOnlyReferenceAbsoluteUrls:6172` 不附角色或道具。 | 将结论限定为“支持全能多参考的配置/路径”；补充不支持时的降级行为。不要把收集函数存在当成所有全能请求都使用它。 |
| 低 | `05-workflow-and-assets.md` 的图中所有视频都必须经过构图/首帧节点，与正文支持直接资产多参考出视频的建议不完全一致。 | 从绑定节点增加“已验证支持多参考直出”的分支到请求编译；保留经典首/尾帧路径。 |

另建议给无直接链接的高影响合成结论增加定位：LocalMiniDrama `videoMergeService.js:217,249,301-310`、`dramaService.js:801-806`；LingGuo 现有链接已足够。建议不影响主要结论。

## 独立复核的主要证据

### LingGuo-Drama

固定提交：`8a6924adf8142678919b4d9a08b9d60c49dcfbed`。

1. **分镜生图无图片参考：确认。** `server/pkg/openai/types.go:27-31` 的 `ImageRequest` 只有 Prompt/N/Size；`server/app/jobs/generate_frame_image_job.go:151-163` 仅拼文字并提交该结构。该结论限定为当前追踪分镜生图路径，不表示所有外部模型都不能接参考图。
2. **multiple 自动资产池与四图截断：确认。** `generate_video_job.go:247-305` 只把角色 AvatarUrl、道具 ImageUrl 放入 autoRefImages；场景在后文只参与文字。393–420 行仅在 multiple 合并这两类自动图和用户图，先用户后自动、去重、最多4张；其他模式清空额外参考。414 行有控制台 warning，所以更精确的表述是“对终端用户缺少明确取舍反馈”，而非绝对没有任何日志。
3. **上游任务恢复不足：确认有条件风险。** `generate_video_job.go:511-552` 使用局部 `result.TaskID` 轮询，尚未见在首次轮询前写入可续查的业务字段；异步任务模型记录请求 payload 和最终 result，不能因此推定供应商任务已持久化。超时返回错误有重提风险，报告没有声称已复现重复扣费，表述适当。
4. **本地源片清理风险：确认调用路径。** `merge_video_job.go:79-105` 将本地相对路径转绝对后传给 `MergeVideos`；`ffmpeg.go:88-106` 把下载函数返回路径放入 downloadedPaths 并清理；332–335 行对非 HTTP 直接返回原路径，369–371 行执行 os.Remove。失败裁剪路径同样会清理。可以明确为代码级缺陷/风险，尚未动态复现，报告使用“可能删除”合理。
5. **许可：确认。** 跟踪文件清单未见独立 LICENSE；README:220–222 仅声明 MIT。报告没有替作者补完整授权文本，合适。

### LocalMiniDrama

固定提交：`bd826f83df548c5d20b07b39b368454c584ba4ba`。

1. **图片/视频 batch 空实现：确认。** `routes/index.js:245,255` 挂载相应路由；`routes/images.js:88-95`、`routes/videos.js:69-75` 只 success([])，无调用生成器。与前端逐镜调用可用是不同事实。
2. **合成入口漂移：确认。** `routes/videoMerges.js:16-20` 只调用 create；`videoMergeService.js:43-66` 建 task/merge 记录后返回。`dramaService.js:792-839` 的 finalizeEpisode 才 setImmediate 调 processVideoMerge。没有发现 create 自己投递执行的证据。
3. **跳过缺镜与首段回退标完成：确认。** `dramaService.js:801-806` 跳过无视频镜头。`videoMergeService.js:217` 时长来自入选 scenes 计划值；224–236 行下载失败路径不进入 localPaths；249 行只要有部分本地图也可合成，301–310 行无论是否真实合并都写 completed，失败回退 first.video_url。报告应保留“有首段地址且未走早期失败分支”的前提；当前“可能回退”已保留条件，没有断言所有失败都伪成功。
4. **工业角色表而非标准三视图：确认。** `routes/characters.js:97-107` 默认生图走 generateCharacterFourViewImage；`characterLibraryService.js:452-453` 把 `getRoleGenerateImagePrompt` 编入正文，532–604 行创建普通角色图任务。`promptI18n.js:1246-1253` 规定单图、非等分宫格、大脸/正背全身/侧脸及材质标题；不是正侧背三个完整人体。
5. **当前默认角色路径不自动裁切：确认限定范围。** `imageClient.js:1686-1840` 创建普通角色图后更新整图为主图，没有 frame_type 或分割；`imageService.js:1533` 的分割依赖 quad_grid。不能由此否定仓库所有手动裁图能力，报告限定“当前普通角色生成路径”准确。
6. **视频任务 ID 先落库再轮询：确认。** `videoService.js:700-704` 更新 provider_task_id 后进入 poll；487 起提供恢复查询，547 起有启动恢复。仍有提交成功但拿不到 ID 的网络窗口，不能保证绝不重复收费；报告没有此保证。
7. **许可：确认。** 根 LICENSE 为 MIT，版权为 xuanyustudio 2026，未发现额外商业禁令。源码许可不等于模型及媒体权利，报告已区分。

### Skill 检索 A 抽查

- `zenstory-ai/drama-skills` 的 `production_tool.py:1394-1450` 确认拒绝未落盘 PLAN 和待补参考；`provider_adapters.py:1651-1707` 读取引用、编译请求、提交后 `_record_handle` 再首次轮询，具备报告所称的真实执行实现。仅验证静态路径，未验证远端。
- `manju-laoli-skill/sd-asset-engine/SKILL.md:3,26,65-96` 明确不持图和 M0/M1/M2，报告未把编号计划冒充真实上传。
- `manju-laoli-skill`、`ai-mandrama-skills` 根许可均为 MIT；Seedance2 仓库跟踪清单无独立许可文件。
- 尚未逐函数审核所有 provider 分支、编辑器、任务幂等与全部候选。这份审核不是全面安全审计。

## 来源链接检查

已以本地固定 SHA Git 树检查当时报告内 90 个 GitHub blob permalink：仓库/提交匹配、文件存在、行号未越界，0 个失效定位。这个检查不代表逐句语义已全部验证，也不是网络外链可访问性测试。后续新增检索 B 链接另需检查。

## 审核边界与后续

两项修订已完成，报告适合作为后续原型和开发取舍的静态调研依据。目标项目的高影响代码风险应在实际借用之前单独验证修复；本轮不修改其代码。真实生成链路仍需按所选通道用可恢复任务、小样和实际编码帧/听审验收，不能由本次审核替代。

## 检索 B 补审（完成）

已阅读 `04-skills-search-b.md` 并回到其固定 SHA 文件抽查关键主张：

- `shuohao-skills/character-refs.mjs:78-117` 真实把派生视图 refs 传给 generate，逐图记录版本和 asset.json。`models.mjs:150-162` 上传参考图并提交工作流；250–269 行把本地 PNG 作为 multipart 附件。支持“有独立图片执行器”，不证明视频执行器或当前供应商兼容。其 Codex 配额注释仅为作者经验，报告已明确不采用为通用事实。
- `novel-storyboard.mjs:2019` 起导出真实文件；缺图输出 missing/警告，不是投产可用证明。报告已正确区分投产包与视频执行。
- `ai-film-skills/character-asset/SKILL.md:34-50` 明确四项视图，可一张四格或四张。`produce-ai-video/` 只有 SKILL/reference/agent 配置，无自带供应商提交脚本，报告分类准确。
- `script-visual-asset-compiler/LICENSE` 确认限制个人评估、私人学习、非商业内测，明确禁止无书面授权商业与再分发。报告将其排除产品引入，合适。没有复制其 SKILL/模板进入产品目录。
- `shuohao-skills` 和 `ai-film-skills` 根 LICENSE 均为 Apache-2.0；其他候选“未见 LICENSE”结论来自跟踪树，而非对不可见授权的断言。

补审未发现新的阻断或需改正的结论。没有运行这批仓库的脚本、测试或远端请求。最终状态：**工程证据审核完成，已知两项报告表述问题均修订；适用范围为静态调研，动态制作效果仍未验证。**
