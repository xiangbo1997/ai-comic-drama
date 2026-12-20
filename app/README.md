This is a [Next.js](https://nextjs.org) project bootstrapped with [`create-next-app`](https://nextjs.org/docs/app/api-reference/cli/create-next-app).

## 编剧选择和选题搜索

在「剧本撰写 → 新建剧本 → 02 故事创意」选择通用编剧或「视频号·中老年女频家庭伦理」。后者面向 45—65 岁女性，适用于养老、住房和亲情冲突等短剧，默认搜索微信视频号。其他作品继续使用各自保存的选择。

「选题搜索 Agent」可以只填公开关键词。已有故事梗概时，关键词可以留空。勾选搜索平台后点击「搜索平台并推荐选题」。公开查询使用关键词和平台，推荐会结合项目规格和创作要求。可展开核对来源，点击「采用此方向」后继续编辑梗概。没有公开结果时，独立构思不代表平台热度。

分集写作中，当前正文通过审核或人工确认后，可点击「打开本集分镜」。审阅与下载会按已保存的内容提供下载。创作 Agent 对话支持「查看第 3 集剩余片段状态」等指令。根据当前项目进度选择建议，粗剪入口打开剪辑页，实际生成仍按原流程确认。

## 独立创作模块

各模块独立保存作品。需要将产物用于下一步时，先下载文件，再到目标模块上传。

| 模块     | 导入                                               | 下载                             |
| -------- | -------------------------------------------------- | -------------------------------- |
| 剧本撰写 | 剧本 JSON、TXT、MD、DOCX                           | 剧本 TXT、JSON、DOCX，可按集下载 |
| 时间分镜 | 剧本 TXT、MD、DOCX、JSON，或已保存的分镜 JSON、ZIP | 分镜 JSON、TXT、ZIP              |
| 素材制作 | 剧本文件、分镜文件、参考图或素材备份               | 素材 JSON 和参考图               |
| 视频生成 | 时间分镜 JSON、ZIP 和本地参考图                    | 生成的视频片段                   |
| 视频剪辑 | 本地视频片段                                       | MP4 成片                         |

例如，在剧本正文旁选择「下载当前集剧本 TXT」，到「时间分镜」导入刚下载的文件，核对正文后生成分镜。下载分镜 JSON 后，可以在素材制作或视频生成中上传使用。要剪辑生成的片段，先下载片段，再在视频剪辑中上传。较大的剧本可以逐集下载和导入。

需要四栏视频角色参考时，在「素材制作」的角色卡选择「准备四栏视频角色参考图」，沿用已审核的基础定妆生成横图。确认头肩特写和正、侧、背三张完整全身在同一张图后，下载图片，到视频画板选择「上传四栏视频角色参考图」。四栏合计占一个角色参考位。「核对提交图片和提示词」会显示其外观用途。需要起画图时，另选实际开场画面。

历史项目可从视频生成的「历史项目」入口查看。已有分镜也可从时间分镜的「已保存的分镜」打开和下载。

短剧脚本的钩子审核依据原稿中的冲突、因果、兑现、结尾和可见动作。待修稿可点「重新审核原稿」，沿用保留的正文和研究。对白或旁白的口播预算不参与钩子审核。

创作 Agent 逐集审核。报告格式或证据校验失败时，自动按原稿证据编号重审，由服务端核对引文。有效审核给出待修意见后，Agent 修订当前稿件并独立审核新稿，通过后推进下一集。历史稿件和报告随任务保留。

新生成的短剧钩子计划还要求前三秒的可见目标、阻碍、代价和关系事实，以及至少二级的每集主冲突、不可逆动作和结果镜。家庭伦理题材把冲突落到房产、债务、照护、钥匙、合同和账本等可见筹码上。旧稿继续使用兼容审核路径。

## 历史项目的自动制作

在时间分镜的「制作预检」可点击镜号，定位对白超时、画面缺口或重叠、同场轴线变化及人物或道具状态变化。视频画板的「核对提交图片和提示词」展示图号、参考职责和素材版本。起画图和前卡尾帧按生成时的附件顺序占用首槽。

重新打开编辑器会读取本项目最近一次自动制作。运行中可选择「停止自动制作」。后台确认后会停止安排后续步骤，已发给模型的请求可能继续完成。停止请求失败时，面板会保留重试入口。

## Getting Started

First, run the development server:

```bash
npm run dev
# or
yarn dev
# or
pnpm dev
# or
bun dev
```

The dev server listens on `0.0.0.0`, so you can access it from the same machine with [http://127.0.0.1:3000](http://127.0.0.1:3000) or from your LAN with `http://<your-local-ip>:3000` such as `http://192.168.0.124:3000`.

You can start editing the page by modifying `app/page.tsx`. The page auto-updates as you edit the file.

This project uses [`next/font`](https://nextjs.org/docs/app/building-your-application/optimizing/fonts) to automatically optimize and load [Geist](https://vercel.com/font), a new font family for Vercel.

## Learn More

To learn more about Next.js, take a look at the following resources:

- [Next.js Documentation](https://nextjs.org/docs) - learn about Next.js features and API.
- [Learn Next.js](https://nextjs.org/learn) - an interactive Next.js tutorial.

You can check out [the Next.js GitHub repository](https://github.com/vercel/next.js) - your feedback and contributions are welcome!

## Deploy on Vercel

The easiest way to deploy your Next.js app is to use the [Vercel Platform](https://vercel.com/new?utm_medium=default-template&filter=next.js&utm_source=create-next-app&utm_campaign=create-next-app-readme) from the creators of Next.js.

Check out our [Next.js deployment documentation](https://nextjs.org/docs/app/building-your-application/deploying) for more details.

### 从已完成的分集正文继续分镜

在短剧「分集写作」中，审核通过或人工确认当前正文后，选择「打开本集分镜」。页面按当前正文版本打开独立分镜，带入剧本的画幅、画风和时长目标。选择「生成本集分镜」，后台回执可在刷新后恢复。先核对候选，再应用和保存。每段可查看已匹配的已审核素材及缺图项。视频制作仍从确认后的分镜及实际提交图片开始。

### Agent 创作工作区

登录后打开 `/creation-agent`。发送故事构思或剧本文字即可启动后台创作，影响结果的选择会在对话里提问。桌面可拖动标题栏、停靠或收起对话，手机使用全屏对话。发送“第 9 集分镜”后可用“10集”继续。点“在画布查看”定位剧本、共享资产、分集故事板、视频和成片。

可发送“补齐资产主图”“生成第 5 集视频”“把第 5 集分镜第 2 镜台词改成「我们回家」”或“把第 5 集合成成片”。积分确认、后台进度和失败原因在同一对话显示。分镜修订保留历史版本，制作同步仍遵循原有正文和分镜版本门禁。生产沿用账户已配置的模型与当前制作项目的媒体服务。

新剧本的结尾需要写清本集结果如何触发人物下一步行动，并给出对应镜头。Agent 会保留每版稿件和审核意见。审核退回后自动修订并复审，等待期间可以关掉页面，服务恢复后会续跑。审核暂时不可用时，后台稍后重审当前稿。对话输入框上方会显示后台状态、当前集数、预计自动开始时间和上轮审核意见。钩子复审通过后自动进入下一集或保存产物。缺少原稿的旧任务按已有审核意见重写失败集。已完成的分集沿用保存的进度。
