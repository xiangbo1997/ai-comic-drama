import { stableHash } from "@/lib/stable-hash";

/**
 * 作者说过不要的人名（文档 A19 第 3 条）。
 * 只从作者自己的话里认，写完后按固定规则换掉，不靠模型记住。
 */
const SURNAMES =
  "王李张刘陈杨黄赵吴周徐孙马朱胡郭何林高罗郑梁谢宋唐许韩冯邓曹彭曾肖田董袁潘蒋蔡余杜叶程苏魏吕丁任沈姚卢姜崔钟谭陆汪范金石廖贾夏韦付方白邹孟熊秦邱江尹薛闫段雷侯龙史陶黎贺顾毛郝龚邵万钱严覃武戴莫孔向汤温康施文牛樊葛邢安齐易乔伍庞颜倪庄聂章鲁岳翟殷詹申欧耿关兰焦俞左柳甘祝包宁尚符舒阮柯纪梅童凌毕单季裴霍涂成苗谷盛曲翁冉骆蓝路游辛靳管柴蒙鲍华喻祁蒲房滕屈饶解牟艾尤阳时穆农司卓古吉缪简车项连芦麦褚娄窦戚岑景党宫费卜冷晏席卫米柏宗瞿桂全佟应臧闵苟邬边卞姬师和仇栾隋商刁沙荣巫寇桑郎甄丛仲虞敖巩明佘池查麻苑迟邝封谈";
/** 两个字的全名只按这些大姓认。 */
const COMMON =
  "王李张刘陈杨黄赵吴周徐孙马朱胡郭何林罗郑梁谢宋唐许韩冯邓曹彭曾肖田董袁潘蒋蔡余杜苏魏吕丁沈姚卢姜崔钟谭陆汪范石廖贾韦邹孟熊秦邱江尹薛侯史陶贺顾郝龚邵钱";
const COMPOUND = ["欧阳", "上官", "司马", "诸葛", "司徒", "慕容"];
/** 名字本身也是常用词，只在连名带姓时才算，免得误改正文。 */
const WORDS = new Set(
  "平安 幸福 建国 和平 胜利 解放 光明 小雨 小雪 春天 国庆 团圆 如意 吉祥 富贵 长寿 美丽 健康 光荣 立春 立夏 冬至 清明 海洋 阳光 天明 黎明 黄河 长江 高兴 希望 永远 欢喜 太平 安宁 安静 文明 自强 立秋 春分 秋天 晨光 大海 月亮 星星 来福 进步 成功 向前 团结 友谊 勤劳 朝阳 夕阳 秋水 明月".split(
    " "
  )
);
/** 不可能是人名的常见字词，避免把“不要这个名字”“别叫外卖”认成人名。 */
const NOT_NAME =
  /[这那哪什么谁的了吗呢吧啊不别没很太更就都也还再又请帮给把被让和或与跟]|名字|名称|姓名|主角|女主|男主|人物|角色|配角|片名|书名|标题|医生|老师|护士|老板|警察|外卖|高利贷|安保|保安|妈|爸|爹|娘|爷|奶|姑|姨|叔|伯|哥|姐|弟|妹|嫂|婶|孩|儿|女|男/u;
const NAME = "[“\"'「《]?([\\p{Script=Han}]{2,4}?)[”\"'」》]?";
const END =
  "(?=$|[^\\p{Script=Han}]|了|啦|吧|呢|这|那|的|名|或|和|与|、|也|都|就|换|改|行)";
const NO = "(?:不能|不可以|不要|不许|不准|不想|不用|不该|别|甭|禁止|不得)";
const PERSON = /主角|女主|男主|主人公|人物|角色|名字|名称|姓名|起名|取名/u;

const pattern = (source: string) => new RegExp(source, "gu");
const CALLED = pattern(
  `${NO}(?:再|还|又)?(?:叫|取名|起名|取名叫|起名叫|名叫)(?:做|成|作)?${NAME}${END}`
);
const NAMED = pattern(
  `(?:${NO}|不喜欢|讨厌|去掉|换掉)(?:再|还)?(?:用|叫|要|有|出现)?${NAME}(?:这个|那个|这种|这|的)?(?:人物|角色)?(?:名字|名称|姓名|名)`
);
const NAME_NOT = pattern(
  `(?:名字|姓名|名称)(?:里|上)?(?:也|都)?${NO}(?:再|还)?(?:用|叫|是|有|出现|要)?${NAME}${END}`
);
const RENAMED = pattern(
  `把${NAME}(?:这个|的)?(?:名字|名称|姓名|名)?(?:都|全部|全)?(?:改成|改为|换成|换为|改叫|换掉|改掉)(?:叫)?(?:[“"'「]?([\\p{Script=Han}]{2,4}?)[”"'」]?${END})?`
);
const ACCEPTED = pattern(
  `(?:还是|就|可以|继续|仍然|仍|要|改回|恢复|主角|女主|男主|女儿|儿子|母亲|父亲)(?:角)?(?:叫|用|改回)${NAME}${END}`
);

const surname = (name: string) =>
  COMPOUND.find((s) => name.startsWith(s) && name.length > s.length) ??
  (SURNAMES.includes(name[0]) && name.length <= 3 ? name[0] : "");
const clean = (name: string | undefined) =>
  name && !NOT_NAME.test(name) ? name : undefined;

/** 连名带姓时去掉姓，单字名保留全名。“刘桂兰”记成“桂兰”，换个姓也不行。 */
function token(name: string) {
  const given = name.slice(surname(name).length);
  // “桂兰”这样的两个字先当作名，只有“李梅”这种才是姓加单字名。
  return name.length >= 3 && given.length >= 2 && !WORDS.has(given)
    ? given
    : name;
}

/** 一条作者消息里新拒绝和重新接受的名字。 */
export function nameRules(message: string) {
  const text = message.normalize("NFKC");
  const rejected = new Set<string>();
  const accepted = new Set<string>();
  for (const sentence of text.split(/[。！？!?;；\n]/u)) {
    // “我不是说过不要桂兰吗”仍是拒绝。“不是不能叫桂兰”才是否定之否定。
    const clauses = sentence.replace(/\s+/gu, "");
    if (!clauses || /不是(?:说)?(?:不能|不要|不许|别)/u.test(clauses)) continue;
    const person = PERSON.test(clauses);
    for (const m of clauses.matchAll(CALLED)) {
      const name = clean(m[1]);
      const quoted = /[“"'「]/u.test(m[0]);
      if (name && (person || quoted || (name.length >= 3 && surname(name))))
        rejected.add(name);
    }
    for (const m of clauses.matchAll(NAMED)) {
      const name = clean(m[1]);
      // “不要俗气的名字”说的是风格，不是某个人名。
      if (name && (surname(name) || !/的(?:名|姓)/u.test(m[0])))
        rejected.add(name);
    }
    for (const m of clauses.matchAll(NAME_NOT)) {
      const name = clean(m[1]);
      if (name) rejected.add(name);
    }
    for (const m of clauses.matchAll(RENAMED)) {
      const name = clean(m[1]);
      const next = clean(m[2]);
      if (
        name &&
        surname(name) &&
        (/(?:名字|名称|姓名)/u.test(m[0]) || (next && surname(next)))
      ) {
        rejected.add(name);
        if (next) accepted.add(next);
      }
    }
    if (/怎么|为什么|为啥|又叫|还叫/u.test(clauses)) continue;
    for (const m of clauses.matchAll(ACCEPTED)) {
      const before = clauses.slice(Math.max(0, m.index - 3), m.index);
      const name = clean(m[1]);
      if (name && !new RegExp(NO, "u").test(before + m[0])) accepted.add(name);
    }
  }
  return { rejected: [...rejected], accepted: [...accepted] };
}

/** 按时间从旧到新读作者的话，后说的为准。返回的每一项直接用来查正文。 */
export function rejectedNames(messages: string[]): string[] {
  const names = new Set<string>();
  for (const message of messages) {
    const { rejected, accepted } = nameRules(message);
    for (const name of rejected) names.add(token(name));
    for (const name of accepted)
      for (const ban of names) if (name.includes(ban)) names.delete(ban);
  }
  return [...names];
}

/** “不要叫某某”“怎么还叫某某”是在说规则，不是在故事里用这个名字。 */
const aboutNames = (part: string) =>
  /(?:怎么|为什么|为啥|又|还).{0,6}叫|(?:叫|名字|名称).{0,12}(?:太土|难听|不好听|不喜欢)/u.test(
    part
  ) || nameRules(part).rejected.length > 0;
const parts = (text: string) => text.split(/(?<=[。！？!?;；\n，,])/u);

/** 作者自己写进故事的名字、已经保存的人物，都不改。 */
export function activeRejections(names: string[], used: string[]) {
  const texts = used.map((text) => ({
    // 同一份要求里明确不要时，其他地方提到也不算在用。
    banned: rejectedNames([text]),
    text: parts(text)
      .filter((part) => !aboutNames(part))
      .join(""),
  }));
  return names.filter(
    (name) =>
      !texts.some((t) => t.text.includes(name) && !t.banned.includes(name))
  );
}

/** 换掉需求里的名字，作者说规则的那几句保留原话。 */
export function swapStoryNames(text: string, swaps: NameSwap[]) {
  return parts(text)
    .map((part) => (aboutNames(part) ? part : swapNames(part, swaps)))
    .join("");
}

const FEMALE =
  /[兰芳梅英秀霞玲珍凤娟燕芬丽美娥萍莲云芝桂淑婷娜雪琴玉花菊红艳香慧敏]/u;
const GIVEN = {
  female:
    "素云 文慧 巧珍 雅琴 秋萍 佩芳 若梅 月娥 惠敏 春霞 静宜 翠莲 婉清 银凤 晓棠 思齐",
  male: "德厚 志远 永康 树林 明礼 学文 守成 景行 振东 立诚 承志 广田 长庚 怀山 伯年 少安",
};
const SINGLE = {
  female: "岚 蓉 瑶 茵 蔓 薇 桐 菀",
  male: "涛 磊 斌 峰 毅 钧 铮 骁",
};

/** 同一部作品、同一个名字始终换成同一个新名字。 */
function replacement(name: string, seed: string, avoid: string) {
  // “桂兰”首字也是姓，但两个字都是名。只有“李梅”这种才保留姓。
  const lead =
    name.length > 2 ? surname(name) : COMMON.includes(name[0]) ? name[0] : "";
  const given = name.slice(lead.length);
  const kind = FEMALE.test(given) ? "female" : "male";
  const pool = (given.length === 1 ? SINGLE : GIVEN)[kind].split(" ");
  const start = parseInt(stableHash(seed + name).slice(0, 8), 16) || 0;
  const pick = (i: number) => lead + pool[(start + i) % pool.length];
  for (let i = 0; i < pool.length; i++)
    if (!avoid.includes(pick(i))) return pick(i);
  return pick(0);
}
export type NameSwap = { from: string; to: string };
/** 换过的名字写进需求，以后每一步都换成同一个。 */
export const nameSwapRule = ({ from, to }: NameSwap) =>
  `名字不用${from}，改用${to}。`;
const decided = (text: string, from: string) =>
  text.match(
    new RegExp(`名字不用${from}，改用(\\p{Script=Han}{1,4})。`, "u")
  )?.[1];

/** 作者自己指定了新名字：“把刘桂兰改成王秀珍”。简称跟着一起换。 */
export function askedSwaps(message: string): NameSwap[] {
  return [...message.normalize("NFKC").matchAll(RENAMED)].flatMap((m) => {
    const from = clean(m[1]);
    const to = clean(m[2]);
    if (!from || !to || !surname(from)) return [];
    const short = { from: token(from), to: token(to) };
    return short.from === from ? [{ from, to }] : [{ from, to }, short];
  });
}

/**
 * 作者在这部作品的对话里说过不要、稿件里却还有的名字（文档 A21 第 3 条）。
 * 后来改口，或在自己写的内容里接着用，就不换。
 */
export function unwantedInWork(messages: string[], texts: string[]) {
  const names = new Set<string>();
  for (const message of messages) {
    const { rejected, accepted } = nameRules(message);
    const told = parts(message)
      .filter((part) => !aboutNames(part))
      .join("");
    for (const ban of names)
      if (told.includes(ban) || accepted.some((name) => name.includes(ban)))
        names.delete(ban);
    for (const name of rejected) names.add(token(name));
  }
  const used = texts
    .flatMap(parts)
    .filter((part) => !aboutNames(part))
    .join("");
  return [...names].filter((name) => used.includes(name));
}

export function nameSwaps(
  names: string[],
  seed: string,
  avoid = ""
): NameSwap[] {
  const taken = [avoid, ...names];
  return names.map((from) => {
    const to = decided(avoid, from) ?? replacement(from, seed, taken.join(" "));
    taken.push(to);
    return { from, to };
  });
}
export function swapNames(text: string, swaps: NameSwap[]) {
  return swaps.reduce((t, { from, to }) => t.replaceAll(from, to), text);
}
/** 整份结构一起换，人名、台词和正文保持一致。 */
export function swapNamesDeep<T>(value: T, swaps: NameSwap[]): T {
  if (!swaps.length) return value;
  if (typeof value === "string") return swapNames(value, swaps) as T;
  if (Array.isArray(value))
    return value.map((item) => swapNamesDeep(item, swaps)) as T;
  if (value && typeof value === "object")
    return Object.fromEntries(
      Object.entries(value).map(([k, v]) => [k, swapNamesDeep(v, swaps)])
    ) as T;
  return value;
}

export const rejectedNameRule = (names: string[]) =>
  names.length
    ? `\n作者说过不用这些名字：${names.join("、")}。任何人物、称呼和昵称都不能用，换一个姓再用也不行。`
    : "";
/** 新故事起名。已有人物沿用原名。 */
export const freshNames =
  "新人物的名字按年龄、籍贯、家境和父母的习惯来取，同一部作品里姓和用字不要重复，不沿用之前故事的名字，也不要总用那几个最常见的名字。作者已经定下的名字照用。";
