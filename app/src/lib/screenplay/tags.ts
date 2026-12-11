export interface WritingTagOption {
  id: string;
  label: string;
  tags: WritingTagOption[];
}

export interface WritingTagGroup {
  id: string;
  label: string;
  description: string;
  categories: WritingTagOption[];
}
type RawTag = string | { label: string; tags: RawTag[] };
const RAW_TAG_GROUPS: Array<
  Omit<WritingTagGroup, "categories"> & {
    categories: Array<{ id: string; label: string; tags: RawTag[] }>;
  }
> = [
  {
    id: "world",
    label: "世界观 · 背景设定",
    description: "故事发生在什么世界",
    categories: [
      {
        id: "reality",
        label: "现实生活",
        tags: [
          "现实都市",
          "都市情感",
          {
            label: "家庭伦理",
            tags: ["普通家庭生活", "多代同堂", "家庭照护日常"],
          },
          "豪门家族",
          "商业斗争",
          {
            label: "乡村社会",
            tags: ["当代村庄", "村庄拆迁", "村镇务工家庭"],
          },
          "校园青春",
          "娱乐传媒",
          "美食生活",
          "职场行业",
          "体育竞技",
        ],
      },
      {
        id: "imagination",
        label: "幻想与历史",
        tags: [
          "科幻未来",
          "末日灾变",
          "东方幻想",
          "西方幻想",
          "过去历史",
          "灵异诡秘",
          "超能力",
          "虚拟游戏",
          "时空幻想",
          "犯罪黑暗",
        ],
      },
    ],
  },
  {
    id: "conflict",
    label: "核心冲突机制",
    description: "先点大类，也可继续选择具体冲突",
    categories: [
      {
        id: "identity",
        label: "身份认知冲突",
        tags: [
          "隐藏身份",
          "真假身份",
          "身世谜团",
          "血统秘密",
          "被误解身份",
          "马甲",
          "双重身份",
          "被冒认身份",
        ],
      },
      {
        id: "wealth",
        label: "阶层财富冲突",
        tags: [
          "穷富差距",
          "门第差异",
          "豪门排斥",
          "财产争夺",
          "拆迁补偿分配",
          "继承竞争",
          "资本竞争",
          "财富碾压",
        ],
      },
      {
        id: "family",
        label: "家庭伦理冲突",
        tags: ["婆媳矛盾", "养老照护责任", "家庭偏心", "夫妻矛盾"],
      },
      {
        id: "power",
        label: "权力争夺冲突",
        tags: ["团队领导权", "家族权力", "继位之争", "规则制定"],
      },
      {
        id: "relationship",
        label: "情感关系冲突",
        tags: ["信任背叛", "亲情疏离", "误会和解", "控制与自由"],
      },
      {
        id: "revenge",
        label: "复仇清算冲突",
        tags: ["旧案追查", "责任追偿", "公开真相"],
      },
      {
        id: "survival",
        label: "生存危机冲突",
        tags: ["资源争夺", "灾难逃生", "绝境互助"],
      },
      {
        id: "growth",
        label: "成长突破冲突",
        tags: [
          "能力突破",
          "价值选择",
          "命运改变",
          "规则挑战",
          "竞争争夺",
          "失去与寻找",
          "禁忌突破",
          "阵营对抗",
          "人类与未知",
        ],
      },
    ],
  },
  {
    id: "payoff",
    label: "情绪体验 · 爽点设计",
    description: "为观众建立可以兑现的情绪期待",
    categories: [
      {
        id: "comeback",
        label: "逆袭成长",
        tags: [
          "逆袭",
          "翻盘",
          "打脸",
          "废柴崛起",
          "小人物逆袭",
          "隐藏大佬",
          "扮猪吃虎",
          "王者归来",
          "强者回归",
          "人生重启",
          "开挂人生",
          "一夜暴富",
          "神豪",
          "首富系统",
        ],
      },
      {
        id: "emotion",
        label: "关系与情绪",
        tags: [
          { label: "女性成长", tags: ["女性觉醒"] },
          "亲情修复",
          "浪子回头",
          "双向救赎",
          "爱情关系",
          {
            label: "婚姻家庭",
            tags: ["付出被辜负", "家庭反击", "付出被看见"],
          },
          "喜剧生活",
          "热血动作",
          "悬疑犯罪",
          "职场商业",
          "重生穿越",
        ],
      },
    ],
  },
];
export const WRITING_SPECIAL_REQUIREMENTS = {
  real_places: [
    "对齐真实地名",
    "核对实际行政区划、地点及其距离。不确证的细节标记待核对。",
  ],
  fictional_places: [
    "避开真实地名",
    "使用虚构地名，并保持同一地点的名称和方位前后一致。",
  ],
  period_details: [
    "体现时代质感",
    "用当时可见的器物、制度和表达写出年代，避免时代错置。",
  ],
  historical_events: ["结合历史事件", "核对史实与时间线，明确虚构部分。"],
  local_history: [
    "结合历史人文",
    "用人物行动呈现相关的人文背景，缺乏资料的细节标记待核对。",
  ],
  folk_customs: [
    "加入民俗元素",
    "让具体习俗参与人物选择，核对其地区和使用场合。",
  ],
  industry_knowledge: [
    "嵌入行业知识",
    "用合理的职业操作、工具和限制推动事件，专业细节无来源时标记待核对。",
  ],
  dialect: ["融入方言表达", "用少量易懂的地域表达塑造人物，保持对白可读。"],
  current_events: [
    "结合热点事件",
    "仅采用用户提供且可核对的事件，缺资料时标记待核对。",
  ],
  real_people_reference: [
    "参照真实人物",
    "从可核对公开资料提取创作依据，不把编造情节当作真实经历。",
  ],
  cultural_allusions: ["引用名言典故", "核对出处与原意，存疑时不冒充原话。"],
  dramatic_conflict: ["强化戏剧冲突", "用对立目标和可见的行动建立并升级冲突。"],
  suspense_reversal: [
    "设置悬念反转",
    "设置可回看的线索，反转要改变人物选择或处境。",
  ],
  dialogue_tension: [
    "增强台词张力",
    "用立场差、言外之意和反应写台词，避免同一信息多次复述。",
  ],
  dialogue_share: [
    "增加台词比重",
    "用对白推进决定或关系，保留必要的可表演动作。",
  ],
  ensemble_cast: ["丰富角色群像", "让主要配角各有目标、行动和结果。"],
  international_audience: [
    "海外剧本",
    "按故事需求说明的目标地区处理表达和社会背景，保留关键人物动机。",
  ],
  domestic_platform: [
    "符合中国平台审核规范",
    "结合用户指定的中国平台规则审视表达，无法核对的项目标记待核对。",
  ],
} as const;

export type WritingSpecialRequirement =
  keyof typeof WRITING_SPECIAL_REQUIREMENTS;
export const WRITING_REQUIREMENT_GROUPS = [
  {
    label: "世界观与背景",
    ids: [
      "real_places",
      "fictional_places",
      "period_details",
      "historical_events",
      "local_history",
      "folk_customs",
      "industry_knowledge",
      "dialect",
      "current_events",
      "real_people_reference",
      "cultural_allusions",
    ],
  },
  {
    label: "情节与表达",
    ids: [
      "dramatic_conflict",
      "suspense_reversal",
      "dialogue_tension",
      "dialogue_share",
      "ensemble_cast",
      "international_audience",
      "domestic_platform",
    ],
  },
] as const satisfies ReadonlyArray<{
  label: string;
  ids: readonly WritingSpecialRequirement[];
}>;

export const WRITING_LOCATION_REQUIREMENTS = [
  "real_places",
  "fictional_places",
] as const;
export const WRITING_REFERENCE_INTENTS = [
  "reference",
  "rewrite",
  "continue",
] as const;
export const WRITING_AUTHOR_PRESETS = [
  {
    name: "家庭成长编剧",
    profile:
      "关注人物选择与代价，以生活细节建立情感。对白短且因人而异，冲突循序升级，关键道具提前交代，不靠身份标签替代能力。",
  },
  {
    name: "强情节编剧",
    profile:
      "用具体事件推动冲突，结果引出新的问题。保留清楚的因果、资源和时间约束，开场建立可兑现期待，结尾由人物行动自然引出悬念。",
  },
  {
    name: "克制现实编剧",
    profile:
      "尊重日常逻辑和行业程序，用行为与潜台词呈现情绪，避免空泛金句和无依据的职业能力。",
  },
  {
    name: "品牌口播编剧",
    profile:
      "先确认受众问题与可证实的产品利益，使用自然口语和演示步骤，卖点绑定资料证据，结尾行动引导具体，不编造效果、销量或用户证言。",
  },
];

function writingTagOption(
  id: string,
  label: string,
  tags: RawTag[]
): WritingTagOption {
  return {
    id,
    label,
    tags: tags.map((tag) =>
      typeof tag === "string"
        ? writingTagOption(`${id}:${tag}`, tag, [])
        : writingTagOption(`${id}:${tag.label}`, tag.label, tag.tags)
    ),
  };
}

export const WRITING_TAG_GROUPS: WritingTagGroup[] = RAW_TAG_GROUPS.map(
  (group) => ({
    ...group,
    categories: group.categories.map(({ id, label, tags }) =>
      writingTagOption(`${group.id}:${id}`, label, tags)
    ),
  })
);

const tagOptions = new Map<string, { label: string; path: string }>();
function indexTagOptions(options: WritingTagOption[], parent?: string) {
  for (const { id, label, tags } of options) {
    const path = parent ? `${parent} / ${label}` : label;
    tagOptions.set(id, { label, path: parent ? path : `${label}（大类）` });
    indexTagOptions(tags, path);
  }
}
for (const group of WRITING_TAG_GROUPS) indexTagOptions(group.categories);
export const WRITING_TAG_OPTIONS: ReadonlyMap<
  string,
  { label: string; path: string }
> = tagOptions;

export function normalizeWritingTags(ids: string[]): string[] {
  const unique = [...new Set(ids)];
  return unique.filter(
    (id) =>
      !tagOptions.has(id) ||
      !unique.some(
        (other) => other.startsWith(`${id}:`) && tagOptions.has(other)
      )
  );
}

export function resolveWritingTagLabels(ids: string[]): string[] {
  return normalizeWritingTags(ids).map((id) => tagOptions.get(id)?.path ?? id);
}

const writingTagInstructions = new Map(
  Object.entries({
    "conflict:wealth:拆迁补偿分配":
      "分清补偿项目与归属、照护投入、家庭承诺和子女赡养责任。按征收材料、相关约定与证据推进，照护时长或口头承诺本身不足以预定补偿归属；政策地点或事实缺失时保留待核对。",
    "conflict:family:养老照护责任":
      "写清谁实际照护、谁分担时间与开支、谁承担后续义务。主角设立照护边界时安排现实可行的交接，体现被照护者的安全和尊严。",
    "payoff:emotion:女性成长:女性觉醒":
      "让主角从说出不公到记录事实、提出要求、决定下一步。用看得见的行动写觉醒，同时交代她为选择承担的代价。",
    "payoff:emotion:婚姻家庭:付出被辜负":
      "先用具体照护场面和承诺积累观众的委屈，再用推卸责任或否认付出的行动触发愤怒。",
    "payoff:emotion:婚姻家庭:家庭反击":
      "用核对事实、协商、调解或依法寻求帮助推动反击，让每次行动都改变真实处境。",
    "payoff:emotion:婚姻家庭:付出被看见":
      "用承认事实、分担责任或落实新的生活边界兑现情绪，和解取决于角色持续承担责任。",
    "payoff:comeback:翻盘":
      "用前文铺垫的证据、选择或行动重新分配话语权和责任，使结果及其代价在画面中可见。",
  })
);

export function writingTagGuidance(ids: string[]): string[] | undefined {
  const guidance = normalizeWritingTags(ids).flatMap(
    (id) => writingTagInstructions.get(id) ?? []
  );
  return guidance.length ? guidance : undefined;
}

export const RURAL_FAMILY_DRAMA_TEMPLATE = {
  id: "builtin:rural-family-drama",
  name: "乡村家庭伦理 · 照护与权益",
  tags: [
    "world:reality:家庭伦理:家庭照护日常",
    "world:reality:乡村社会:当代村庄",
    "world:reality:乡村社会:村庄拆迁",
    "conflict:family:婆媳矛盾",
    "conflict:family:养老照护责任",
    "conflict:family:家庭偏心",
    "conflict:wealth:拆迁补偿分配",
    "payoff:emotion:婚姻家庭:付出被辜负",
    "payoff:emotion:女性成长:女性觉醒",
    "payoff:emotion:婚姻家庭:付出被看见",
    "payoff:comeback:翻盘",
  ],
};
