# AI 短剧与漫剧提示词研究（2026-12-01）

用户要求并行检索、评估审核后直接开发测试上线。本次读取六个公开 GitHub 仓库的 README/技能/参考资料；源码浅克隆位于 `/tmp/research-ai-20261201/`。Exa 返回 401（无 API key），改用 GitHub REST 和直接读取源码。仓库文本经验不等同实际成片测评，未完整观看第三方样片，不引用未经核实的流量或效果。

| 来源（固定提交）                                                                                                                                     | 采用的设计原则                                                                            | 许可与边界                                                         |
| ---------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------- | ------------------------------------------------------------------ |
| [Toonflow](https://github.com/HBAI-Ltd/Toonflow-app/tree/2112d7cd65374d11ce67f64790705618c261f597/packages/skills/v118workflow/references/knowledge) | 单帧与运动分离，真实首帧姿态、景别、物件、左右/朝向；视频过程、速度与结束态；媒体输入映射 | MIT；旧模型参数不能视为本项目当前能力                              |
| [译镜](https://github.com/shiz81463/vertical-drama-director-skills/tree/4af5c8d86132cf3f121045d7fd68f96794112664/skills/译镜)                        | 人物/场景卡、承接画面→动作节拍→结束画面；持物、位置、姿态账本；独立语义审查               | 未发现明确 LICENSE，不复制实现或整段模板；固定字数和相机限制不照搬 |
| [ai-shortfilm-prompts](https://github.com/jnMetaCode/ai-shortfilm-prompts/tree/d5f9df160a3e5a602830bd7de40d40aaf270c27a)                             | 主体、场景、视觉基调、运动、时间轴分开；用可见动作替代抽象情绪                            | MIT；相机品牌、强制呼吸等不作为普适要求                            |
| [ai-video-storyboard-skill](https://github.com/aicontentskills/ai-video-storyboard-skill/blob/93f8a6d6935858bc4acd7ff3bbea2411edf88caa/SKILL.md)     | 统一色板/光照/运动语言；逐镜构图、主体、动作、声音和叙事任务                              | README/SKILL 标示 MIT；音频同步须由实际模型能力决定                |
| [pushing-creation](https://github.com/PUSHINGSQUARES/pushing-creation/tree/c7893ee0ccdc985dc1af3964a66b12a5f6b1654f/templates)                       | 共享风格片段、参考图优先、光源方向、材质、前中后景和焦点                                  | MIT；写实摄影词不能取代漫画视觉语言                                |
| [cinematic-video-prompt-skill](https://github.com/Rylaispirit/cinematic-video-prompt-skill/blob/389c193cecafa6118989a2938b7cedc49be2456b/SKILL.md)   | 一镜一个主动作和主要运镜；主体/动作优先于技术修饰                                         | MIT；不强制英文或8K等空泛标签                                      |

## 本项目评估与实施范围

1. 原视频构建器默认禁止走动、全身动作和姿势变化，与明确 actionBeat 冲突。静态相机也被限定为发丝/衣物微动，掩盖剧情动作。
2. 视频导演 endFrameDesc 一边要求终态，一边要求动作起始姿势，导致首尾帧语义矛盾；缓存需要升级以免复用旧导演结果。
3. 各写稿入口没有共用可执行动作纪律，短视频完整视频写稿尤其简单。复用 description/imagePrompt 和 actionBeat/videoPrompt，不新增数据库字段。
4. 生图需锁定单一首帧、可见姿态与物理接触、场景地标和光源；分析不应覆盖用户具体细节。
5. 提交供应商前要核对已确认的动作是否被服务端导演覆盖。完整动作必须贯穿实际参数，不能仅出现在编辑器文字里。

方案审核采用上述公开原则自行实现，不安装第三方技能、不复制无许可内容，不调整供应商模型、Key、费用规则或数据库 schema。新增内容仍需独立稿件/图解审查与真实成片复核；代码测试通过不代表实际画面、听感或传播效果通过。
