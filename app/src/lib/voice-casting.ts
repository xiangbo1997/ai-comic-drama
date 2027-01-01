/**
 * 音色分配：角色没有手选音色时，按性别、年龄段和作品内互斥自动选声。
 *
 * 在角色建档时算一次并写回 Character.voiceId，配音路径只读。
 * 若在每镜配音时现算，同一角色会因「当时已占用」不同而换声。
 * 续集关联同一条 Character，因此跨集声音一致。
 */
import { fishVoiceReference, VOLCANO_NARRATOR_VOICE_ID } from "./tts-voice";
import {
  currentVoiceId,
  findCatalogVoice,
  VOICE_AGE_LABELS,
  VOICE_CATALOG,
  voiceAge,
  voiceGender,
  type VoiceAge,
} from "./voice-catalog";

/** 旁白音色不分给角色，否则观众分不清是旁白还是剧中人在说话。 */
const ASSIGNABLE = VOICE_CATALOG.filter(
  ({ id }) => id !== VOLCANO_NARRATOR_VOICE_ID
);

/** 本年龄段用完或没有音色时，依次借用的年龄段。儿童声不借给成人，反之亦然。 */
const AGE_ORDER: Record<VoiceAge, readonly VoiceAge[]> = {
  child: ["child", "young"],
  young: ["young", "adult"],
  adult: ["adult", "young"],
  elder: ["elder", "adult"],
};

export interface CastingCharacter {
  /** 角色标识（用作返回 Map 的键） */
  id: string;
  /** 性别：识别 male/男/f/female/女 等常见写法；无法判定时两性都可选 */
  gender?: string | null;
  /** 年龄：如「28」「五十多岁」「中年」；无法判定时按青年处理 */
  age?: string | null;
  /** 已有音色：非空则原样保留，不参与重新分配 */
  voiceId?: string | null;
}

const ELDER_NAME = /奶奶|姥|外婆|婆婆|爷爷|外公|公公|老太|老头|大爷/u;
const PARENT_NAME = /妈|母|阿姨|婶|爸|父|叔|伯|舅/u;
const FEMALE_NAME =
  /妈|母|奶奶|姥姥|外婆|婆婆|阿姨|姨|姑|姐|妹|嫂|婶|媳|妻|太太|女士|女儿|女孩|少女|老太/u;
const MALE_NAME =
  /爸|父|爷|外公|公公|叔|伯|舅|哥|弟|丈夫|先生|儿子|男孩|少年|老头/u;

/** 只认称呼和“林晚（女，28岁）”这类明写的资料。看不出来就留空，不按名字猜。 */
export function castingFromText(name: string, details: readonly string[] = []) {
  const escaped = name.replace(/[.*+?^${}()|[\]\\]/gu, "\\$&");
  const pattern = new RegExp(
    `${escaped}\\s*[（(：:]\\s*([^）)。\\n]{1,40})`,
    "u"
  );
  const described = details
    .map((text) => pattern.exec(text)?.[1] ?? "")
    .filter(Boolean)
    .join("，");
  const sex = /(?:^|[，,、\s])(男|女)(?:性)?(?=$|[，,、\s\d])/u.exec(
    described
  )?.[1];
  const female = FEMALE_NAME.test(name);
  const male = MALE_NAME.test(name);
  return {
    gender: sex ?? (female === male ? undefined : female ? "女" : "男"),
    age: voiceAge(described)
      ? described
      : ELDER_NAME.test(name)
        ? "老年"
        : PARENT_NAME.test(name)
          ? "中年"
          : undefined,
  };
}

/**
 * 写进视频提示词的声音要求，如“老年女声”。年龄段写不明确时不写，
 * 避免模型按错误的年龄配音。
 */
export function voiceDescription(
  name: string,
  { description = "", gender }: { description?: string; gender?: string } = {}
): string | undefined {
  // 资料开头写的是本人，后文可能提到别人的年龄和性别。
  const opening = description
    .trim()
    .split(/[。；\n]/u)[0]
    .slice(0, 40);
  const cast = castingFromText(name, [`${name}：${opening}`]);
  const age = voiceAge(cast.age) ?? voiceAge(opening);
  if (!age) return;
  const woman = /女性|女人|女孩|少女|老太|老妇/u.test(opening);
  const man = /男性|男人|男孩|少年|老头|老汉/u.test(opening);
  const sex =
    voiceGender(gender) ??
    voiceGender(cast.gender) ??
    (woman === man ? undefined : woman ? "female" : "male");
  return (
    VOICE_AGE_LABELS[age] +
    (sex ? (sex === "female" ? "女声" : "男声") : "的声音")
  );
}

/**
 * 给一批角色分配音色。
 *
 * 先取同性别、同年龄段里没人用的；没有就借相邻年龄段；都用完则轮流复用，
 * 复用时留在本年龄段内。
 *
 * @returns 仅包含**新分配**的 characterId → voiceId；已有音色的角色不在结果里
 */
export function assignVoices(
  characters: readonly CastingCharacter[]
): Map<string, string> {
  const assigned = new Map<string, string>();
  const used = new Set<string>();
  // 用户手选的音色优先，其他角色要避开它
  for (const { voiceId } of characters)
    if (voiceId?.trim()) used.add(currentVoiceId(voiceId.trim()));

  const cursors = new Map<string, number>();
  for (const character of characters) {
    if (character.voiceId?.trim()) continue;
    const gender = voiceGender(character.gender);
    const ages = AGE_ORDER[voiceAge(character.age) ?? "young"];
    const pools = ages
      .map((age) =>
        ASSIGNABLE.filter(
          (voice) => voice.age === age && (!gender || voice.gender === gender)
        )
      )
      .filter((pool) => pool.length > 0);
    const [home] = pools;
    if (!home) continue;
    const key = `${gender ?? ""}:${home[0].age}`;
    const cursor = cursors.get(key) ?? 0;
    const picked =
      pools.flat().find(({ id }) => !used.has(id)) ??
      home[cursor % home.length];
    cursors.set(key, cursor + 1);
    used.add(picked.id);
    assigned.set(character.id, picked.id);
  }
  return assigned;
}

/** 供 UI 展示：音色 id → 中文名 */
export function voiceDisplayName(voiceId?: string | null): string | null {
  if (!voiceId) return null;
  if (fishVoiceReference(voiceId)) return "Fish Audio 音色";
  return findCatalogVoice(voiceId)?.name ?? null;
}

/** 可分配音色总数（角色超过这个数时必然有人共用音色） */
export const ASSIGNABLE_VOICE_COUNT = ASSIGNABLE.length;
