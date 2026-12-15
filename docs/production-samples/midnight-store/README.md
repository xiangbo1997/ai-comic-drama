# 《凌晨一点，把店还给我》制作包

断电的小票机吐出一张署名「妈」的票。五分钟后清场，女儿得决定，最后一盏灯由谁关。三集原创都市轻奇幻漫剧，半写实 2.5D，9:16，单集 56、56 和 58 秒。十维文本复核 95/100。

![三集关键画面](keyframes/overview.jpg)

## 用这套样片复跑

1. 阅读[完整剧本和审稿记录](screenplay.md)。要从原稿做新的分镜，在时间分镜导入[剧本 TXT](screenplay.txt)。
2. 要复用已审过的分镜，在时间分镜选择「导入分镜表」，导入[分镜 JSON](storyboard.json)。45 镜逐条核对了 24 句台词、18 个生成段和 11 条独立文字层。[人读逐镜版](storyboard.md)
3. 保存后选当前集，点击「创建本集资产」。选择已有制作项目，或者用预填名称创建项目，再点「按规则识别」和「保存剧内资产」。在资产详情上传同名参考图。[分集资产与参考图](assets.md)

## 研究怎样进入样片

| 已核对的公开材料 | 在样片里的体现 |
| --- | --- |
| TikTok Creative Codes 推荐 9:16、为界面留空间，以及用悬念、意外或情绪开场。 | 首镜用空插座、拔掉的插头、吐票同框。三者即使静音仍能辨认。小票和手机文字留后期图层。 [官方创作指南](https://ads.tiktok.com/business/en-US/creative-codes) |
| Novel2Drama 的三集公开诊断用逐集原文依据说明人物选择和情绪兑现。 | 先显示已付 300 元不退，再让许禾实际取消。最后通过主动问母亲、端碗和熄灯兑现关系变化。 [三集诊断样例](https://github.com/weijinqi222-png/Novel2Drama/blob/main/examples/script-doctor-demo/diagnosis-report.md) |
| Toonflow 展示角色、场景与镜头级引用。Runway 官方展示参考图跨镜复用。 | 两人、一店和关键道具固定身份。选择当前集后，只带该集和已保存版本进入资产工作台。 [Toonflow](https://github.com/HBAI-Ltd/Toonflow-app#readme) · [Runway Gen-4](https://runway.com/research/introducing-runway-gen-4) |
| YouTube Shorts 分别统计开头继续观看占比和观看者的平均观看比例。 | 试播时分别观察开篇异常是否能让人停下，以及中段争执和结尾是否撑得住平均观看比例。两项均需成片试播才能取得。 [平台指标定义](https://support.google.com/youtube/answer/12220281?hl=en) |

现有三张关键画面是静帧。真实配音、动态接镜和试播数据待成片验证。第 3 集最后一句约 1.87 秒，分镜留 2 秒，正式录音时若增加停顿，可以从前一镜借半秒。

[Dreamina 画布与原始参考图](https://dreamina.capcut.com/ai-tool/ai-canvas/cf340ac7-6412-4306-bc01-83f6e389cece)
