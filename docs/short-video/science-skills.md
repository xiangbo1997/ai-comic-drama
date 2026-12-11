# 抽象短视频科普 Skill

## 勾选、上传和编辑

1. 在抽象短视频打开 **动画 Skill**。入口为 `/short-videos/skills`。
2. 在列表勾选启用希望用于创作的 Skill。上传自己的 Skill 时选择带 `name`、`description` 和正文的 `SKILL.md`（最多 16 KiB）。新上传的 Skill 默认停用，保存后可以编辑名称、用途、正文和样例。
3. 打开作品的「站内模型改编（可选）」，为本次脚本勾选所需 Skill，再查看脚本改编计划。方案会展示所选 Skill 及版本，确认后脚本模型读取计划中保存的正文。修改或停用影响新建计划。
4. 用站内样例观察流程推进、部件运动、拆解和条件对照的视觉表现。样例是本站原创浏览器动画，可播放、拖动进度、录制并下载 6 秒 MP4 或 WebM，格式取决于浏览器。脚本计划使用所选 Skill 的文本指导，站内样例可单独下载。

Skill 库可用于手动脚本改编及生活物理定时任务。定时任务选择已启用的 Skill 后，将其版本和正文冻结供研究、写稿和审稿参考；实际成片继续使用通过能力检查的专用物理图解，不直接套用浏览器样例。[定时任务说明](./science-automation.md)。

## 来源与许可

| Skill | 上游提供的表现形式 | 上游许可与来源 |
| --- | --- | --- |
| TinyCharts | 手绘风格图解，包括流程、时间线和拆解。免费版有 9 种，Pro 覆盖 28 种。 | 免费版限个人非商业用途。付费版允许按条款用于商业项目，仍限制再分发工具。站内 Skill 采用原创手绘流程描述与演示。[官网和使用条款](https://april-zhu.com/tinycharts/) |
| teardown | 可操作的 3D 机器拆解。仓库含 V8 和仿生连杆等示例，提供离线 HTML 构建和逐帧视频录制。 | MIT。[固定版本 README](https://github.com/elvarofficial/teardown/blob/a91262ac1109051e014662d42ecb0b7bc1f113b1/README.md) |
| factory-skill | 移轴视觉的微缩生产线动画。物料经过不同工位，交互可改变节拍和缓冲，离散事件模型计算队列与瓶颈。 | MIT。[固定版本与样例](https://github.com/AirsupHQ/factory-skill/tree/9fde7554e6a30e77ea1008dec08f2ba8d8d37f27) · [LICENSE](https://github.com/AirsupHQ/factory-skill/blob/9fde7554e6a30e77ea1008dec08f2ba8d8d37f27/LICENSE) |
| machine-skill | 可剖切、拆解和操作的 Three.js 机械演示。上游展示工艺泵及压缩机，并提供把浏览器动画录成视频的脚本。 | MIT。[固定版本与样例](https://github.com/AirsupHQ/machine-skill/tree/e0bd066ac5beaf48512935de2fc0f0e55636853a) |
| SeeCode | 流程和结构动画，支持可交互的等距图与爆炸图，也可导出 SVG、PNG、GIF 或 MP4。 | MIT。[固定版本与样例](https://github.com/Aryanutkarsh/SeeCode/tree/99252b42731e049fc1bbe093c4e508450750b0c7) |
| Anatomy | 等距 SVG 技术图解，可展示机械剖面和移动部件。波纹槽例子把可选 WebGL 效果接到同一个物理模型。 | MIT。[固定版本 Skill](https://github.com/wheresryan22/anatomy/blob/1482e8469b0a9e0d8cc18ea2740a01423d29ae80/SKILL.md) · [波纹槽示例](https://github.com/wheresryan22/anatomy/tree/1482e8469b0a9e0d8cc18ea2740a01423d29ae80/examples/ripple-tank) |
| Anima | 带来源的等距生物机制图解，官方例子包含幼苗向光弯曲。仓库内还有用于 SVG 和独立 HTML 的试验性 `.ani` 渲染器。 | MIT。GitHub 作者名末尾是小写 `l`。[固定版本 Skill](https://github.com/Garinmckayl/anima/blob/ae5e5f98050cef7a7fb4cfdee3b4e3cc104e6f8b/SKILL.md) · [向光性演示](https://anilogy.gg/examples/sunflower-bend/sunflower-bend.html) |

复用 MIT 上游文件或其中的大部分内容时，应随文件保留原版权与许可证声明。
