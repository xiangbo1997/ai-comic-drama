# C08/C09近侧状态图与动作v4修复记录

本轮由创作制作agent执行。根agent明确授权必要图像修复，使用当前项目已配置的gpt-image-2.6图像服务；不使用即梦CLI模型或余额，不输出密钥，不写DB、board，不提交任何视频。

## 问题与修复

- 根agent原“起画”图：C08儿子仍在长桌右端，配原导演“已到母亲旁”会诱发跨桌伸手；C09儿子手中两只碗都显示汤，缺少母亲蓝边米饭，原图不能直接用于交还米饭的动作。
- 近侧v2：改为同一窗侧桌角中景，三脸和取碗距离可用，C09一饭一汤已修；自检发现儿媳饭碗遮挡/位置问题后交A，A确认C08未明确看见儿媳碗、C09新素饭碗出现在近侧中央，故未计通过，也未提交视频。
- 近侧v3：C08仅在儿媳身前靠后桌面补上其素白米饭碗，人脸与站位保留；C09从正确v3基准派生，仅把母亲蓝边饭和儿子汤移到儿子手中，保留儿媳靠后饭与儿子右缘饭，母亲原位和原汤位清空。实际view_image逐张检查后交A独立审核。

## 当前候选与字节

| 卡 | PNG | SHA-256 |
| --- | --- | --- |
| C08 | cast/饭桌端碗.近侧v3.png | 740e8fcfd0c34490ebbe17b21eb4927970d9e4cb8b2e23e7b6372efbe9e092d6 |
| C09 | cast/饭桌送回.近侧v3.png | fe9d65299928978488e6beea45f2a4bb1fb00fd52fb01e9968d7ed43b10e0b51 |

拟用导演修复文件：shots/C08-C09-state-repair-v3.md，SHA-256 83f270b09660e81eed9ad25321e2741e99a7af5b248b9db1905e939bf57e2e50。两卡仍各10秒，三句对白与原lines/E01-muse/C08.txt、C09.txt逐字同序。原v1/v2图片、prompt和回执保留，不作当前提交图。

当前v3为自检完成、独立A审核待回执状态；不能据此宣称视频动作通过。手持汤碗与桌面视角的外形/尺度，以及实际拿取、落碗、手指、说话口型、闭口进食仍需独立审核和视频验收。

## 生成与防重

本轮新增4次明确图像请求：端碗close-v2、送回close-v2、端碗close-v3、送回close-v3，均收到图像并落PNG；各自独立回执保存在generation-receipts，记录promptHash、输入hash、结果hash、generationCalls=1、automaticRetry=false。未用账号余额差猜费用，接口未给实际费用，actualProviderCost保留null。

脚本在调用前以wx创建独立版本回执，存在任何状态的回执就返回原状态，不自动再生成；generateImage显式disableRetries。完成后用不加载任何账号环境的方式再次运行pickup v3和return v3，两次均直接返回completed/reused=true，未进入账号读取或生成代码。没有覆盖旧PNG。

## 动作正文v4

已先保存story/old/E01-v3.md和project-script.v3.json，再写story/E01.md动作v4与project-script.json对应description/actionBeat，以及复制世界观中的旧推动词。原17句、JSON各dialogue字段、总90秒及六个源段不变；实际视频执行仍是十卡计划，不把六个源段直接提交给10秒上限通道。

v4明确开头不推汤，母亲坐着、不真起身、不拉椅，儿媳只悬空指饭；C07儿子坐着反思，C08切到已走近母亲旁，先饭后汤进厨房；几分钟后先还母亲饭，再切回儿子原位放汤；母亲在别人说话时进食并完成吞咽，最后才说末句。A按保存字节另行审核，未写入DB或共享画板。

后续仅修正导演文件前言：C07儿子仍坐着，C08省略起身走近的时间。两卡实际prompt区逐字未变，前言修正前文件保留为shots/C08-C09-state-repair-v3.before-C07-note.md。正文与JSON开场汤定位也按A意见改为同桌起画唯一汤碗原位，v4前版另存历史；最终保存字节见.breakdown/story-action-v4-verification.json。
