# 本片独立技术证据工具

仅使用 Python 标准库及本机 ffprobe/ffmpeg。不会生成视频、改业务数据或规范化原音频；loudnorm 仅对 null 输出做测量，判定使用 **input_i / input_tp**。

在生产目录建立 `selected-manifest.json`，参照 `manifest.example.json`。所有相对路径均相对于 manifest 所在目录。示例只列两卡，正式运行必须填入全部实际采用片段、真实 SHA-256 和裁切范围；不填写的片段不会被审查。`expectedDurationSeconds` 是名义目标，87–91秒范围控制时长验收；实际片段裁切和声明转场重叠仍须与成片长度一致。改变速率时可增加 `speed`，缺省1。

示例的开头裁2秒仅演示字段，不能机械套用到补拍片段；按被采用版本的真实首句与动作决定剪点，不能剪掉台词来满足总长。成片采用H264/AAC作为本片兼容性目标。

```bash
python3 reviews/B-tools/verify_final.py selected-manifest.json --out reviews/final-B-technical
```

输出目录必须是新的，防止覆盖既有证据。每个源片及成片保存 ffprobe JSON、完整音视频解码日志，成片另存响度、真实峰值、音量、静音区间；`report.json` 含选择清单、脚本、源片、成片及字幕哈希。审查前后重算输入/成片哈希，检测并发变化。音视频分别检查流起点、时长与终点，不用容器总时长掩盖音轨提前结束。

台词使用 `final.subtitlesFile` 指向独立 SRT；`final.overlaySubtitlesFile` 可指向包含片名、时间条和 AI 标识的 ASS。两者都检查解析及起止边界；ASS 的多层覆盖允许重叠，台词 SRT 要按时排序、不重叠。不提供台词字幕文件会保留 UNKNOWN。字幕时点通过不证明烧录在视频里、与口型同步或处于手机安全区。

默认尺寸、87–91秒、响度 -20至-12LUFS、峰值≤-1dBTP 是本片可调整的技术目标，**不是微信官方标准或观看质量指标**。默认不会固定要求88秒。全静音、指标缺失、缺少工具或超时不伪记通过。退出码0为技术PASS，1为技术FAIL，2为UNKNOWN/无效输入；`deliveryStatus` 始终 NOT_EVALUATED。

**非完整听审。** 该工具不能判断台词可懂度、音色与情感、口型、人物/道具连戏、连续运动、字幕字体与位置、封面或真实观众效果；这些项始终留 UNKNOWN，仍由独立作品审核核实。哈希与声明时长一致也不证明片段内容、顺序或转场正确；最终实际视频和选择版本还需人工核对。

验证命令使用短合成色视频/正弦音，既不调用模型，也不代表本剧成片：

```bash
python3 -m unittest discover -s reviews/B-tools -p 'test_*.py' -v
```

文档依据：Context7 读取 FFmpeg 官方文档的 loudnorm / silencedetect 条目；索引没有6.1专版，返回当前文档，再以本机 FFmpeg6.1.1 执行验证。证据与完整听审边界不因工具返回0而改变。
