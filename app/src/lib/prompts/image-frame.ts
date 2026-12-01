/** 生图只画一个可见瞬间；分析与分镜生成复用，避免两条链路给出相反时态。 */
export const IMAGE_FRAME_RULES = `【单一首帧与场景保真】
- description/imagePrompt 只写单一首帧的静态瞬间；已有静止姿态原样保留，连续动作取可执行的起始姿态，不提前画动作结束结果，不把先后姿势、动作轨迹或多个时刻拼在一张图里。
- 明确本镜实际可见主体的姿势、画面位置、朝向、视线、持物手，以及手/脚/道具的接触点、支撑关系；表情用眼眉嘴和身体姿态描述，不能只写“紧张”等情绪词。
- 保留来源中已有的地点、时间、前景/中景/背景地标、道具位置、材质和主光源方向；只描述景别实际能看见的部分，特写不强塞全身或完整房间。
- 原始具体场景优先，分析只补充可见细节；不新增人物、道具、动作后果、光源或装饰，不把已明确的持物/空间关系改成泛化摘要。信息不足时保留未知，不用刻意繁复的环境填空。
- 同地点沿用既有地标、光位与人物道具关系；动作过程放 actionBeat/videoPrompt，字幕、对白文字与水印不画入首帧。`;

/** 确定性拼接器使用英文约束，兼容当前各生图协议。 */
export const IMAGE_FRAME_RENDER_RULES =
  "Render one single opening-frame instant with readable pose, facing, eyeline, held objects and contact points; preserve specified spatial landmarks and light direction. " +
  "Source scene takes priority over inferred details; use analysis only to clarify visible details, never invent new people, props or outcomes. " +
  "One composition, no sequential poses, no multi-panel action montage, no on-screen dialogue text";
