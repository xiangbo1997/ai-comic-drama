# 独立审核 B v2｜原片对白修复复核与制作门禁

审核者：pipeline_inspect，独立于原创作者及工程实现者。日期：2026-12-10。

结论：**本轮原片音轨保留与统一转场时轴的工程修复在已测范围内通过独立复核；v1 的 B-01、B-02、B-03 已解决。当前没有实际剧集、最终音轨、字幕画面或封面，真人表演、完整听审、成片审核与发布验收均仍待核对。**

本轮先将9份源码、测试、文稿输入逐字冻结到 `input-B-v2/`，再做检查；冻结时间及完整哈希见 `input-B-v2/manifest.json`。独立FFmpeg脚本直接导入冻结的 video-synthesis.ts，辅助项目模块使用当前相同逻辑版本。报告未修改源码、部署、创作正文或共享 .codex。

## 上轮问题复核

| 项目 | 结果 | 本轮证据 |
| --- | --- | --- |
| B-01 转场后声音/字幕错位 | 已修正共同镜头起点 | timelineDurations扣除每次重叠，并共同供字幕、声音累计、BGM计划、SFX起点与贴图窗口使用。实际两个2秒片、0.6秒fade的第二句字幕从1.41秒开始，结尾3.43秒，与画面时间轴一致；旧版分别为2.02秒与4.04秒。 |
| B-02 BGM测试空通过 | 已修正并独立确认确实混入 | 测试使用https虚拟地址映射，新增110Hz存在断言。独立probe也用该映射，获得110Hz非零信号及两端440/880Hz对白，并无背景下载失败日志。 |
| B-03 末静音缺轨/音频拖尾 | 已修正至明确编码容差 | 终混apad+atrim并输出-t限定共同全长；末段静音示例视频4.000秒、音轨3.980秒，3秒处幅度全0；明确fade视频3.433/音频3.440秒；5片分层fade8.0667/8.080秒；这些差异小于一帧，不再是旧版2秒缺轨或长时间尾音。 |
| 静音视频倍速错误假设有音轨 | 已修正 | 倍速前探测实际videoPath是否有音轨，不再仅凭可缺失的videoTrim元数据推断。9项真实FFmpeg测试涵盖无声片变速混排，missing文件探测明确失败。 |
| 原片句尾 | 代码未按缩短的局部timelineDuration截断原片声 | 音轨来自已裁切/变速中间片，按完整effDuration取音，仅整片边界最终截断；不会因为转场占用缩短而直接剪掉上一镜最后0.6秒。跨对白转场的语义同步仍见下文边界。 |

## 独立执行与测量

执行 `pnpm exec vitest run tests/services/video-synthesis/embedded-audio.test.ts tests/services/video-synthesis/speech-timing.test.ts`：**15项测试、2个文件通过**，59.73秒。包括9项真实FFmpeg音轨测试与6项配音/字幕时点测试。本报告独立执行这15项；主agent其余7项测试仅属于主agent报告，不冒称全部由本审核重新运行。

另以冻结源码执行六组真实FFmpeg探查：长fade+BGM、logo overlay+BGM与混静音、5片分层fade、末静音、裁切并2x/0.5x变速、关闭xfade的concat混静音，均成功。技术素材是纯色视频与合成声，不是本剧画面，不构成主观听审。

| 探查 | 实测结果 |
| --- | --- |
| 0.6秒fade+BGM前段 | 0.2秒时110Hz功率0.0001598，440Hz功率0.01851，880Hz约4e-11；BGM实际存在且前段原声更强。 |
| 0.6秒fade+BGM后段 | 2.1秒时110Hz功率0.0001399，880Hz功率0.01844；后一段原声与BGM并存。 |
| overlay+BGM前/中/后 | 前段440Hz功率0.03391；中间原片静音时110Hz功率0.001059，440/880接近0；后段880Hz功率0.02609且110Hz仍存在，说明overlay分支输入索引没有把音乐或对白错接为图片。 |
| 5片分层fade末段 | 7.5秒仍有880Hz功率0.02126；视频/音频末端仅约13ms差。 |
| 末段静音 | 3秒处110/440/880Hz功率及峰值均为0，音轨覆盖到约片末。 |
| 裁切/倍速及concat | 裁切倍速视频2.500秒、音频2.493秒；concat视频6.033秒、音频6.040秒。 |

结构化证据保存于 `review-B-v2-evidence.json`，探查脚本为本轮独立临时脚本；没有向生成服务提交请求或扣费。

## 保留边界与制作要求

1. **长fade跨对白的语义同步尚需逐句检查。** 上一镜原声按完整effDuration保留，而其字幕窗口在下一镜起点结束；若句尾延续进重叠窗口，两路声音可能同时存在，上一句字幕先结束。这不是本轮继续丢音的故障，也不能靠剪掉音节修复。本家庭剧应使用明确硬切与自然句尾停顿；如正式作品采用长fade，需实际检查口型、字幕、重叠说话及环境声衔接，不能以本轮频谱证明这些通过。
2. 本轮验证普通MP4内的合成音轨及已测信号；未专门验证单/双声道切换、不同采样率、所有转场、损坏流或所有素材时长。已经确认探测失败会阻断，而不是误作静音。这里不要求为低概率组合扩大本任务范围。
3. v1 的B-04空间锚点与B-05吞咽动作，仍须在参考图和正式提示词阶段落实：席位按厨房门/桌边等实际空间锚点绑定；S06母亲吞咽后再说末句，单碗落桌插镜减轻双碗手部负担。文稿v2本身可继续制作，但仍无实际资产可检查。
4. 未部署本轮改动，不能将源码与测试通过写成网站已具备原生有声生成或导出已上线。官方CLI画板provider仍固定无声；CLI有声生成后导入路线与站内原生有声生成是不同的已实现范围。
5. 成片必须另做实际编码帧、连续动作、完整听审、谁出声谁开口、字幕安全区、封面和AI标识检查；两名agent检查文档不等于两名agent已审成片。真实留存/分享/关注数据仍未知。

## 冻结输入版本

| 文件 | SHA-256 |
| --- | --- |
| `app/src/services/video-synthesis.ts` | `d97589c570ffcc18ce9526b09b03ba744e2592656c9b9325b0a7218e5b05a500` |
| `app/src/services/video-synthesis/embedded-audio.ts` | `8d4db51480d1acc63d9c0a5195573d7f1223633c0e6e2c7ebb0cbb6a7977cc00` |
| `app/tests/services/video-synthesis/embedded-audio.test.ts` | `f0473fa6abf13c3f41f46bbbaf925237a7dade7966cc2c069f5a926079fa0665` |
| `app/tests/services/video-synthesis/speech-timing.test.ts` | `54be445981d84a761cfb905137e46ed7cf87656f69f20a2187d518c4d6cd0a88` |
| `docs/productions/family-ethics-20261210/story/E01.md` | `da906df1aacc11b20e5570996e8feec74089547b189b261c618589b9e61034f8` |
| `docs/productions/family-ethics-20261210/story/shots-v2.md` | `71eb10fa5c0c9cbfd497bcd866da37ae607d9a9aba94ee4a0ded0afbf94f5c6d` |
| `docs/productions/family-ethics-20261210/story/setting.md` | `6e1ef5db4391e259164ce867ed764e6828ef9cdb6c6394fb7a1ab4695c459714` |
| `docs/productions/family-ethics-20261210/story/outline.md` | `5238069a969dde442f0b157f13b429661ca604fd4b161b3643a2fb9acb494486` |
| `docs/productions/family-ethics-20261210/story/publishing-v1.md` | `0da21c49b78912f29aca6c8dc0f0f1d2356e328d71134af2d5775687fa28450f` |

测试结束后用TypeScript解析并去注释重新打印对比，活动 video-synthesis 与冻结源码AST一致；这只核对格式变化未改逻辑，不代替媒体验证。若主agent稍后格式化，最终交付应附新哈希与同一逻辑核对，冻结输入和本报告保持原样。

## 最终格式化版本补核

2026-12-10T16:26Z，只读核对最终4份源码/测试，SHA-256均与主agent提供值一致；helper及两份测试字节与冻结输入相同。video-synthesis最终SHA为 `7387af4d37b761432801da9e70c06c8ba1239efd5453b4f910264b62c4c7367b`。

逐字diff显示变化仅为Prettier折行、类型成员分隔格式及await表达式的冗余括号。TypeScript原始printer比较受该括号影响不同；采用保留SyntaxKind、标识符/字面量文本及子节点、仅忽略位置/注释和透明括号包装的规范化AST比较，四份均与冻结输入一致。第一次规范化器还误纳入SourceFile.text全文，修正后验证通过；没有把前两次分析器不一致记为测试通过。无需为格式变化重跑已通过的媒体验证。结构化结果见 `review-B-v2-final-source-check.json`。

**全工作区TypeScript检查未通过。** 主agent报告全量typecheck因7处已有e2e/integration类型错误失败，本审核未独立重跑或判断这些历史错误归属；本轮源码类型检查由主agent单独执行和记录。不得将15项定向测试通过或本AST核对写成全量编译通过。

已独立只读核实作品 `cmxhrnnlb0000ya320a27qs5l`：标题“妈的饭，也会凉｜90秒家庭伦理真人剧”，realistic、9:16，原稿875字符，3个角色、6个分镜、声明时长合计90秒，含videoUrl的分镜数为0。这证明文稿与制作规划已进入当前项目；不证明已生成、已扣费、已部署本修复或已交付成片。
