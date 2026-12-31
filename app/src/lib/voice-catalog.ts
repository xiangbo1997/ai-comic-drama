/**
 * 火山「豆包语音合成 1.0」的内置音色。
 *
 * 编号只收官方音色列表里原样出现的（docs.volcengine.com/docs/doubao-voice/tone-list-3，
 * 2026-12-31 核对）。年龄段是按音色名称和官方用途归的类，供选声和自动分配参考。
 * 1.0 列表没有老年男声；老年男角色用最沉稳的成年男声，界面会说明。
 */
export type VoiceAge = "child" | "young" | "adult" | "elder";
export type VoiceGender = "male" | "female";

export const VOICE_AGE_LABELS: Record<VoiceAge, string> = {
  child: "儿童",
  young: "青年",
  adult: "中年",
  elder: "老年",
};

export interface CatalogVoice {
  id: string;
  name: string;
  gender: VoiceGender;
  age: VoiceAge;
}

const voice = (
  id: string,
  name: string,
  gender: VoiceGender,
  age: VoiceAge
): CatalogVoice => ({ id, name, gender, age });

/** 同一年龄段里按通用程度排序，自动分配从前往后取。 */
export const VOICE_CATALOG: readonly CatalogVoice[] = [
  voice("zh_female_shuangkuaisisi_moon_bigtts", "爽快思思", "female", "young"),
  voice("zh_female_tianmeixiaoyuan_moon_bigtts", "甜美小源", "female", "young"),
  voice("zh_female_wenrouxiaoya_moon_bigtts", "温柔小雅", "female", "young"),
  voice("zh_female_gaolengyujie_moon_bigtts", "高冷御姐", "female", "young"),
  voice("zh_female_linjianvhai_moon_bigtts", "邻家女孩", "female", "young"),
  voice("zh_female_kailangjiejie_moon_bigtts", "开朗姐姐", "female", "adult"),
  voice("zh_female_wenroushunv_mars_bigtts", "温柔淑女", "female", "adult"),
  voice("zh_female_gujie_mars_bigtts", "顾姐", "female", "adult"),
  voice("zh_female_wuzetian_mars_bigtts", "武则天", "female", "adult"),
  voice("zh_female_popo_mars_bigtts", "婆婆", "female", "elder"),
  voice("zh_female_yingtaowanzi_mars_bigtts", "樱桃丸子", "female", "child"),
  voice("zh_male_yangguangqingnian_moon_bigtts", "阳光青年", "male", "young"),
  voice("zh_male_wennuanahu_moon_bigtts", "温暖阿虎", "male", "young"),
  voice("zh_male_aojiaobazong_moon_bigtts", "傲娇霸总", "male", "young"),
  voice("zh_male_shaonianzixin_moon_bigtts", "少年梓辛", "male", "young"),
  voice("zh_male_linjiananhai_moon_bigtts", "邻家男孩", "male", "young"),
  voice("zh_male_dongfanghaoran_moon_bigtts", "东方浩然", "male", "adult"),
  voice("zh_male_yuanboxiaoshu_moon_bigtts", "渊博小叔", "male", "adult"),
  voice("zh_male_baqiqingshu_mars_bigtts", "霸气青叔", "male", "adult"),
  voice("zh_male_jieshuoxiaoming_moon_bigtts", "解说小明", "male", "adult"),
  voice("zh_male_tiancaitongsheng_mars_bigtts", "天才童声", "male", "child"),
  voice("zh_male_naiqimengwa_mars_bigtts", "奶气萌娃", "male", "child"),
];

/**
 * 早期内置过、但官方列表里没有的编号。已保存的角色仍可能带着它们，
 * 合成前换成同性别、风格相近的有效音色，不改动保存的数据。
 */
const RETIRED: Readonly<Record<string, string>> = {
  zh_male_chunhou_moon_bigtts: "zh_male_jieshuoxiaoming_moon_bigtts",
  zh_male_yangguang_moon_bigtts: "zh_male_yangguangqingnian_moon_bigtts",
  zh_female_linjie_moon_bigtts: "zh_female_kailangjiejie_moon_bigtts",
};

export const currentVoiceId = (voiceId: string) => RETIRED[voiceId] ?? voiceId;

export const findCatalogVoice = (voiceId?: string | null) =>
  voiceId
    ? VOICE_CATALOG.find(({ id }) => id === currentVoiceId(voiceId))
    : undefined;

/** 把各种性别写法归一；无法判断返回 undefined。 */
export function voiceGender(raw?: string | null): VoiceGender | undefined {
  const text = raw?.trim().toLowerCase();
  if (!text) return undefined;
  if (text === "male" || text === "m") return "male";
  if (text === "female" || text === "f") return "female";
  const male = text.includes("男");
  const female = text.includes("女");
  return male === female ? undefined : male ? "male" : "female";
}

const DIGITS = "零一二三四五六七八九";
function chineseNumber(text: string) {
  const [tens, ones] = text.includes("十") ? text.split("十") : ["", text];
  const digit = (value: string) => Math.max(0, DIGITS.indexOf(value || "零"));
  return text.includes("十")
    ? (tens ? digit(tens) : 1) * 10 + digit(ones)
    : digit(ones);
}

/** 从「28岁」「五十多岁」「中年」这类写法判断年龄段；写得不明确就不猜。 */
export function voiceAge(raw?: string | null): VoiceAge | undefined {
  const text = raw?.trim().toLowerCase();
  if (!text) return undefined;
  const number =
    /(\d{1,3})\s*(?:多|来|几|余)?\s*岁/u.exec(text)?.[1] ??
    /^(\d{1,3})(?:\+|s)?$/u.exec(text)?.[1];
  const written =
    /([一二三四五六七八九]?十?[一二三四五六七八九]?)[多来几余]?岁/u.exec(
      text
    )?.[1];
  const years = number
    ? Number(number)
    : written
      ? chineseNumber(written)
      : undefined;
  if (years !== undefined)
    return years < 13
      ? "child"
      : years < 36
        ? "young"
        : years < 60
          ? "adult"
          : "elder";
  if (/中老年/u.test(text)) return "adult";
  if (/老年|老人|老头|老太|年迈|elder|senior/u.test(text)) return "elder";
  if (/中年|middle/u.test(text)) return "adult";
  if (/儿童|小孩|孩童|幼年|child|kid/u.test(text)) return "child";
  if (/青年|少年|少女|年轻|青春|young|teen/u.test(text)) return "young";
  return undefined;
}
