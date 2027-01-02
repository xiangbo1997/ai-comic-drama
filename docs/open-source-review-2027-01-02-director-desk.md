# 站位导演台和拍摄导演台：开源项目的分析和采用

2027-01-02。读了代码、文档和许可证，没有运行，也没有用它们真实出片。仓库里的内容只当资料。

## 结论

没有一个项目能直接搬进来：它们都是单独的网页，不认识咱们的剧本、分镜、素材和 Muse 编排。采用的是做法和一套免费人物动作，代码按咱们的数据重新写。

| 项目 | 许可证 | 看到的好做法 | 这次怎么用 |
| --- | --- | --- | --- |
| [storyai-3d-director-desk](https://github.com/jiguang132/storyai-3d-director-desk) | MIT | 体型和姿势预设、机位按画幅算视野 | 采用做法，重新写。**不用它的人物模型**，文件写明是 Sketchfab 标准许可，源自 Epic |
| [3d-director-desk](https://github.com/xiaozangao/3d-director-desk) | MIT | 运镜节奏预设、走位时间、导出参考视频 | 采用做法，重新写。**不用它的道具模型包**，没有写清来源 |
| [ai-filmmaking-camera-control-seedance-2-5](https://github.com/sirioberati/ai-filmmaking-camera-control-seedance-2-5) | MIT，内带人物动作为 CC0 | 换镜角度差、越轴、贴脸距离、起停放缓；白模人形会被模型照着拍，改用圆柱加朝向点 | 采用规则。人物动作取自其中的 Quaternius 文件。不用它的视频合成依赖和示例路径数据 |
| CozyClay、blockout-engine | AGPL-3.0、GPL-3.0 | 摆位和灰模搭建 | **不采用**。用了就要公开咱们的全部代码 |
| novanova-studio、awplanet、monoform | 没写清 | 镜头时间轴 | **不采用**，只知道有这类做法 |

## 用到的第三方内容

| 内容 | 许可证 | 能否商用 | 放在哪里 |
| --- | --- | --- | --- |
| [three](https://github.com/mrdoob/three.js) | MIT | 能 | npm 依赖 |
| [Quaternius Universal Animation Library 1、2](https://quaternius.com/) 标准版 | CC0 1.0 | 能，不用署名 | `app/public/stage/mannequin.glb`，删掉没用到的动作并压缩，许可证放在同一目录 |

桌椅等家具是代码画的方块，没有用别人的模型。

## 人家的经验，还不是咱们的结论

- 参考白模视频能让模型照着运镜走，是那位作者在 Seedance 上少量试拍的结果。Muse 没有验证过。
- “白模人形会被照着拍进成片”同样来自那位作者。咱们先按圆柱处理，试拍后再看要不要换回人形。
