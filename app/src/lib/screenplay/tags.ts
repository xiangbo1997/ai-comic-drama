import {
  CONFLICT_DETAILS,
  EMOTION_DETAILS,
  FANTASY_DETAILS,
  HISTORICAL_DETAILS,
  REALITY_DETAILS,
  SPECIAL_SETTING_DETAILS,
  type RawWritingTag as RawTag,
} from "./tag-catalog";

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
        label: "幻想世界",
        tags: [
          "科幻未来",
          "末日灾变",
          "东方幻想",
          "西方幻想",
          "灵异诡秘",
          "超能力",
          "虚拟游戏",
          "时空幻想",
          "犯罪黑暗",
          ...FANTASY_DETAILS,
        ],
      },
      { id: "history", label: "历史与古代", tags: HISTORICAL_DETAILS },
      { id: "special", label: "特殊社会环境", tags: SPECIAL_SETTING_DETAILS },
    ],
  },
  {
    id: "conflict",
    label: "核心冲突机制",
    description: "选择主冲突及需要的辅助冲突",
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
      { id: "rules", label: "规则与价值冲突", tags: [] },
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
      { id: "release", label: "情绪释放与爽感", tags: [] },
      { id: "suspense", label: "悬念与反转", tags: [] },
      { id: "healing", label: "催泪与治愈", tags: [] },
      { id: "tension", label: "紧张与危机体验", tags: [] },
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
        : writingTagOption(tag.id ?? `${id}:${tag.label}`, tag.label, tag.tags)
    ),
  };
}

export const WRITING_TAG_GROUPS: WritingTagGroup[] = RAW_TAG_GROUPS.map(
  (group) => ({
    ...group,
    categories: group.categories.map(({ id, label, tags }) => {
      const details =
        group.id === "conflict"
          ? CONFLICT_DETAILS[id]
          : group.id === "payoff"
            ? EMOTION_DETAILS[id]
            : undefined;
      const expanded =
        id === "reality" && group.id === "world"
          ? tags.map((tag) => {
              const name = typeof tag === "string" ? tag : tag.label;
              return {
                label: name,
                tags: [
                  ...(typeof tag === "string" ? [] : tag.tags),
                  ...REALITY_DETAILS[name as keyof typeof REALITY_DETAILS],
                ],
              };
            })
          : [...tags, ...(details ?? [])];
      return writingTagOption(`${group.id}:${id}`, label, expanded);
    }),
  })
);

type TagMetadata = {
  label: string;
  path: string;
  type: "world" | "conflict" | "payoff";
  categoryId: string;
  parentId?: string;
};
const tagOptions = new Map<string, TagMetadata>();
function indexTagOptions(
  option: WritingTagOption,
  type: TagMetadata["type"],
  categoryId: string,
  parentId?: string
) {
  const parent = parentId && tagOptions.get(parentId);
  const path = parent
    ? `${parent.path.replace(/（大类）$/, "")} / ${option.label}`
    : `${option.label}（大类）`;
  tagOptions.set(option.id, {
    label: option.label,
    path,
    type,
    categoryId,
    parentId,
  });
  for (const child of option.tags)
    indexTagOptions(child, type, categoryId, option.id);
}
for (const group of WRITING_TAG_GROUPS)
  for (const category of group.categories)
    indexTagOptions(category, group.id as TagMetadata["type"], category.id);

export const WRITING_TAG_OPTIONS: ReadonlyMap<string, TagMetadata> = tagOptions;

export function isWritingTagDescendant(id: string, ancestor: string): boolean {
  for (
    let parent = tagOptions.get(id)?.parentId;
    parent;
    parent = tagOptions.get(parent)?.parentId
  )
    if (parent === ancestor) return true;
  return false;
}

export function normalizeWritingTags(ids: string[]): string[] {
  const unique = [...new Set(ids)];
  return unique.filter(
    (id) => !unique.some((other) => isWritingTagDescendant(other, id))
  );
}

export function resolveWritingTagLabels(ids: string[]): string[] {
  return normalizeWritingTags(ids).map((id) => {
    const tag = readCategorizedWritingTag(id);
    return tag
      ? `${STORY_TAG_CATEGORIES[tag.category].label} · ${tag.label}`
      : (tagOptions.get(id)?.path ?? id);
  });
}

const writingTagInstructions = new Map(
  Object.entries({
    "conflict:wealth:拆迁补偿分配":
      "分清补偿项目与归属、照护投入、家庭承诺和子女赡养责任。按征收材料、相关约定与证据推进，照护时长或口头承诺本身不足以预定补偿归属；政策地点或事实缺失时保留待核对。",
    "conflict:family:养老照护责任":
      "写清谁实际照护、谁分担时间与开支、谁承担后续义务。主角设立照护边界时安排现实可行的交接，体现被照护者的安全和尊严。用照护安排、当事人确认过的记录或照护支出支持人物的具体决定。结局通过当事人能决定的居住、开支或照护安排体现生活主动权。",
    "conflict:wealth:财产争夺":
      "涉及家庭房产时，分别交代登记权属、实际居住安排、签署或处置权限，以及照护投入与家庭约定。关键材料应在反转前交代来历和谁能取得，在反转后写清它能证明什么、改变了谁的决定。法律和手续缺少依据时保留待核对。",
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

// 背景与情绪区间用于提示，世界观及冲突上限用于保存校验。
export const WRITING_TAG_RULES = {
  worldCategories: 1,
  background: { min: 1, max: 5 },
  auxiliaryConflicts: 3,
  emotion: { min: 3, max: 8 },
};

export function classifyWritingTags(
  ids: string[],
  primaryConflictTag?: string | null
) {
  const tags = normalizeWritingTags(ids);
  const worldTags = tags.filter((id) => tagOptions.get(id)?.type === "world");
  const worlds = [
    ...new Set(worldTags.map((id) => tagOptions.get(id)!.categoryId)),
  ];
  const background = worldTags.filter((id) => tagOptions.get(id)?.parentId);
  const conflicts = tags.filter(
    (id) => tagOptions.get(id)?.type === "conflict"
  );
  return {
    worlds,
    background,
    conflicts,
    primaryConflict:
      primaryConflictTag && conflicts.includes(primaryConflictTag)
        ? primaryConflictTag
        : undefined,
    auxiliaryConflicts: conflicts.filter((id) => id !== primaryConflictTag),
    emotions: tags.filter((id) => tagOptions.get(id)?.type === "payoff"),
  };
}

export function writingTagSelectionError(
  ids: string[],
  primaryConflictTag?: string | null
) {
  if (primaryConflictTag === undefined) return undefined;
  const selection = classifyWritingTags(ids, primaryConflictTag);
  const { worldCategories, auxiliaryConflicts } = WRITING_TAG_RULES;
  if (!selection.primaryConflict) return "请选择一个主冲突";
  if (selection.worlds.length > worldCategories)
    return `最多选择 ${worldCategories} 个世界观一级分类`;
  if (selection.auxiliaryConflicts.length > auxiliaryConflicts)
    return `辅助冲突最多选择 ${auxiliaryConflicts} 个`;
}

const relatedTags: Array<{ when: string[]; recommend: string[] }> = [
  {
    when: ["world:reality:家庭伦理", "conflict:family:养老照护责任"],
    recommend: [
      "world:reality:家庭伦理:多代同堂",
      "world:reality:家庭伦理:养老生活",
      "world:reality:家庭伦理:子女不孝",
      "conflict:family:养老照护责任",
      "conflict:family:家庭偏心",
      "conflict:family:亲情背叛",
      "payoff:comeback",
      "payoff:emotion",
    ],
  },
  {
    when: ["world:reality:职场行业", "world:reality:商业斗争"],
    recommend: [
      "conflict:power:职位争夺",
      "conflict:wealth:利益分配不公",
      "payoff:comeback:事业崛起",
      "payoff:release:讨回公道",
    ],
  },
  {
    when: ["world:imagination:玄幻修仙", "world:imagination:系统世界"],
    recommend: [
      "conflict:growth:能力突破",
      "conflict:survival:资源争夺",
      "payoff:comeback:低谷崛起",
      "payoff:suspense:伏笔揭晓",
    ],
  },
  {
    when: ["world:reality:豪门家族", "conflict:wealth:继承竞争"],
    recommend: [
      "conflict:identity:真假继承人",
      "conflict:power:继承权争夺",
      "payoff:suspense:利益反转",
      "payoff:release:身份揭晓",
    ],
  },
  {
    when: ["world:reality:都市情感"],
    recommend: [
      "conflict:relationship:夫妻信任危机",
      "conflict:growth:摆脱依赖",
      "payoff:comeback:重新掌控人生",
      "payoff:healing:遗憾与释怀",
    ],
  },
  {
    when: ["world:history"],
    recommend: [
      "conflict:power:继位之争",
      "conflict:rules:个人与集体冲突",
      "payoff:suspense:立场反转",
      "payoff:tension:重大抉择",
    ],
  },
];

export function recommendWritingTags(ids: string[]) {
  const selected = normalizeWritingTags(ids);
  const matches = relatedTags
    .filter(({ when }) =>
      when.some((trigger) =>
        selected.some(
          (id) => id === trigger || isWritingTagDescendant(id, trigger)
        )
      )
    )
    .flatMap(({ recommend }) => recommend);
  const siblings = selected.flatMap((id) => {
    const parentId = tagOptions.get(id)?.parentId;
    return [...tagOptions]
      .filter(([, node]) => node.parentId === (parentId ?? id))
      .slice(0, 4)
      .map(([sibling]) => sibling);
  });
  return [...new Set([...matches, ...siblings])]
    .filter(
      (id) =>
        !selected.some((tag) => tag === id || isWritingTagDescendant(tag, id))
    )
    .slice(0, 8);
}

export function writingTagCreativeConstraints(
  ids: string[],
  primaryConflictTag?: string | null,
  storyPositioning?: string
) {
  const selection = classifyWritingTags(ids, primaryConflictTag);
  const {
    worlds,
    background,
    primaryConflict,
    conflicts,
    auxiliaryConflicts,
    emotions,
  } = selection;
  if (
    !worlds.length &&
    !conflicts.length &&
    !emotions.length &&
    !storyPositioning
  )
    return undefined;
  return {
    world: resolveWritingTagLabels(worlds),
    background: resolveWritingTagLabels(background),
    mainConflict: primaryConflict
      ? resolveWritingTagLabels([primaryConflict])[0]
      : undefined,
    supportingConflicts: primaryConflict
      ? resolveWritingTagLabels(auxiliaryConflicts)
      : [],
    conflictThemes: primaryConflict ? [] : resolveWritingTagLabels(conflicts),
    emotionalTargets: resolveWritingTagLabels(emotions),
    storyPositioning,
    execution: [
      "以背景下可见的生活规则、资源与人物关系建立故事。为关键人物写清利益诉求、约束和可承担的代价。",
      primaryConflict
        ? "以已指定主冲突组织开场事件、全剧因果与结局兑现。辅助冲突须改变主角的选择、筹码或后果。"
        : "从已选冲突和故事需求确定一条主线，让副线改变主角的选择或后果。",
      "按阶段安排情绪递进与具体爽点。把伏笔放在反转前，由行动、证据和可见后果兑现。每集结尾从本集结果引出下一集问题。",
    ],
  };
}

export const STORY_TAG_CATEGORIES = {
  genre: { label: "题材", options: ["家庭伦理", "都市", "玄幻", "悬疑"] },
  storyType: { label: "故事类型", options: ["逆袭", "复仇", "成长", "爱情"] },
  style: { label: "叙事风格", options: ["现实主义", "轻喜剧", "温情"] },
  experience: {
    label: "观众体验",
    options: ["爽感", "悬念", "压迫感", "情感共鸣"],
  },
} as const;

export type StoryTagCategory = keyof typeof STORY_TAG_CATEGORIES;

export function categorizedWritingTag(
  category: StoryTagCategory,
  label: string
) {
  return `story-tag:${category}:${label}`;
}

function readCategorizedWritingTag(id: string) {
  const match = /^story-tag:(genre|storyType|style|experience):(.+)$/u.exec(id);
  if (!match) return;
  return { category: match[1] as StoryTagCategory, label: match[2] };
}

export function writingTagCategory(id: string) {
  return readCategorizedWritingTag(id)?.category;
}

export function writingStoryTagCategory(
  id: string
): StoryTagCategory | undefined {
  const catalog = tagOptions.get(id)?.type;
  return (
    writingTagCategory(id) ??
    (catalog === "world"
      ? "genre"
      : catalog === "conflict"
        ? "storyType"
        : catalog === "payoff"
          ? "experience"
          : "genre")
  );
}

export function writingStoryTagLabel(id: string) {
  return (
    readCategorizedWritingTag(id)?.label ?? tagOptions.get(id)?.label ?? id
  );
}
