import type { WritingMedium } from "./types";

export const WRITING_TECHNIQUES = {
  motion_comic: {
    label: "漫剧",
    draft:
      "每集开场用约三秒读得懂的可见冲突、异常或选择。转折由前文证据和角色行动触发。集尾先兑现本集结果，再留下由结果引发的下集问题，终集回收核心承诺。按可视因果写作：每个变化指定动作主体、可辨轮廓、前后状态和知道该信息的人。把复杂场面拆成环境建立、单一动作和结果。用能持续复用的地点、服饰和道具建立辨识度，给定格、对话反应和运动留足时间。同场先交代入口、相对位置与视线；必要的入离场有剧情依据，角色不因切镜默认离场，不逐镜机械重复进出。道具、服饰的破损和环境变化在后续镜头累积，恢复须有修复动作或明确时间依据。",
    review:
      "用当前稿逐字原文核对开篇可见冲突、前置证据、主角代价和结尾结果。没有铺垫的反转、重复悬念或终集未兑现的核心承诺须具体定位。检查动作与信息是否能通过画面读懂，长段独白和复杂同屏表演是否有可制作方案，跨集服饰、持物与角色知识是否连续。引用具体前后段，核对同场人物无故消失、相对位置或破损状态倒退；无依据恢复属于当前稿的问题，真实拍摄和读演仍保留为后续核验。",
  },
  live_drama: {
    label: "真人短剧",
    draft:
      "每场写清角色想拿到什么、对方有什么筹码、谁为结果付出代价。开场用具体行为让观众迅速理解局面；把解释藏在签名、目光、动作中断和被迫选择中。集尾先兑现本集的一个结果，再留下由此产生的下一件事。",
    review:
      "检查对白可说、动作可演、反转有前置证据，情绪转变有行为过渡。检查角色语体差异、失去资源后如何改变行动、纸面权利与实际控制的区别。",
  },
  commerce_story: {
    label: "带货剧情",
    draft:
      "先写买家能识别的真实任务与失败成本，角色通过可复现的使用行为解决问题。将产品、规格、限用条件和可证实利益逐条绑定用户提供的证据，缺失时保留待核实。用屏幕可读的演示和一句行动引导。商品、优惠和合作标记独立为可替换后期层。",
    review:
      "逐项检查口播、字幕、道具演示和前后镜头共同暗示的商品主张；标出证据、规格、适用条件、广告标识和报价有效期缺口。播放与成交的归因只能用已给出的可核实数据。",
  },
  film: {
    label: "电影叙事",
    draft:
      "按幕和场组织人物弧线、时空与反复出现的视觉信息。通过连续行动承接场间因果，给表演留白。",
    review: "检查跨场时空和人物弧线、关键视觉线索铺垫、人物选择与结局兑现。",
  },
} as const;

export const DRAMA_TECHNIQUE_IDS = [
  "motion_comic",
  "live_drama",
  "commerce_story",
] as const;
export type DramaTechnique = (typeof DRAMA_TECHNIQUE_IDS)[number];

export function writingTechnique(
  medium: WritingMedium,
  selected?: DramaTechnique
) {
  const id =
    medium === "film"
      ? "film"
      : medium === "spoken_ad"
        ? "commerce_story"
        : (selected ?? "live_drama");
  return { id, ...WRITING_TECHNIQUES[id] };
}
