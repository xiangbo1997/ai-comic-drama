# 多角色配音后端进行中
发布准备第一版和刷新后的第二版Web完整构建、类型检查均通过，asset-worker bundle通过；stage /tmp/comic-video-board-release.tgfkk6ej 保留，不切生产。当前新voice功能尚未放入stage。

已读取具体配音任务，开始实现 sourcePrompt UTF16范围与说话人音色校验、持久voice job和逐行外部提交回执、私有ffmpeg混音。已创建 lib/video-board-voice.ts 和 prisma/sql/video-board-voice.sql，service/API接下来写入。生成测试先覆盖角色错配、原范围、幂等、未知提交不重投。未修改生产。

## 16:55 服务及API已落盘
services/video-board-voice.ts 16790字节，新API已创建，包含配音提交/列表、lease领取、逐行SUBMITTING回执、UNKNOWN保护、角色厂商核对、积分预扣退款、ffprobe/ffmpeg合成和新视频结果注册。当前立即开始单测/类型/真实ffmpeg验证，未继续构建，未切生产。
