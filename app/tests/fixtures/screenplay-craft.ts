// 一个故事节点只属于本集。此样例只供验收，不能写入生产提示词。
export const dramaticBeat = {
  eventId: "e1.open",
  cause: "家里要把店卖掉",
  choice: "接受转让能还债，留下店就得自己接手",
  emotion: "从害怕签字到松一口气，又担心母亲独自撑店",
  relationship: "女儿不再替母亲签字，母亲让她坐下来商量",
  detail: "钥匙放到桌上以后，母亲的手仍压住钥匙圈",
  propState: "钥匙由母亲保管",
  hook: "女儿会不会把自己的那把也交出来",
};

export const craftStory = {
  title: "夜班车",
  logline: "女儿抢在发车前留住母亲",
  sellingPoint: "女儿拦下的车恰好是妈妈想搭的那趟",
  emotionalPromise: "从总失约到一起回家",
  angle: {
    world: ["都市"],
    conflict: ["母女失约"],
    payoff: ["和好"],
    avoid: [],
    source: "director" as const,
  },
  audience: "家庭",
  style: "温情",
  seconds: 120,
  situation: "妈妈拎包等车",
  conflict: "女儿想她留下，妈妈怕她再次失约",
  ending: "妈妈把车票折成小船",
  characters: [
    {
      name: "林静",
      aliases: ["女儿"],
      relation: "女儿",
      wants: "留住妈妈",
      fears: "错过团圆",
      pressure: "车马上开了",
    },
  ],
  beats: [
    {
      episode: 1,
      from: 0,
      to: 120,
      action: "林静按住包",
      keyLines: ["女儿：能陪我吃碗面吗？"],
      change: "妈妈没上车",
    },
  ],
  assumptions: [],
};
