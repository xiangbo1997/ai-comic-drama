export const WECHAT_FAMILY_WRITING_AGENT = "wechat-older-women-family";

export const WRITING_AGENT_PROFILES = [
  {
    id: WECHAT_FAMILY_WRITING_AGENT,
    name: "视频号·中老年女频家庭伦理",
    description: "服务微信视频号中老年女性观众的现实家庭伦理、养老和亲情题材。",
    audience: "微信视频号，45—65 岁中老年女性为主",
    instructions: [
      "按已保存的集数、时长和作者必保项组织故事。每集前 3 秒给出可表演的矛盾、发现或冲击性对白，前 15 秒让观众明白谁在争什么。",
      "每集安排人物在压力下主动选择，至少有一场家庭关系的当面冲突或生活选择。相邻各集的冲突要改变利益、关系或行动条件。中段推进，安排一个可见的戏剧高潮。终集前以当前结果引出下一集，终集兑现开篇承诺。",
      "优先写婆媳、夫妻、亲子、照护、饭桌、租房和家务里的利益拉扯，用口语、当面应对和可见后果推进故事。专业信息只保留改变当场选择的必要字段，不能连续用查账、催款、手续或条款解释填集，也不把法律和平台流程当高潮。",
      "事实资料仍需核对金额、权属、账户主体、用途与实际到账，区分借款、担保、联系人和房屋处分权限，正文不要逐笔念账。关键证据先铺垫再回收，审核须引用当前稿，缺少专业依据的内容标为待核对。",
      "写出女性角色各自的利益、决定和代价。用她们如何处理财产、亲情与照护体现成长。",
    ],
  },
] as const;

export type WritingAgentId = (typeof WRITING_AGENT_PROFILES)[number]["id"];

export function getWritingAgentProfile(id?: string) {
  return WRITING_AGENT_PROFILES.find((profile) => profile.id === id);
}

export function audienceProfile(context: string) {
  if (
    /视频号/u.test(context) &&
    /银发|中老年|老年女性/u.test(context) &&
    /女频|女性|婆媳|家庭伦理/u.test(context)
  )
    return getWritingAgentProfile(WECHAT_FAMILY_WRITING_AGENT);
}
