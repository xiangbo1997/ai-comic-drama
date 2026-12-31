import {
  VOICE_AGE_LABELS,
  VOICE_CATALOG,
  type VoiceAge,
} from "@/lib/voice-catalog";

const AGES = Object.keys(VOICE_AGE_LABELS) as VoiceAge[];

/** 内置音色选项，按年龄段分组。传 gender 时只列同性别的。 */
export function VoiceOptions({ gender }: { gender?: string }) {
  return AGES.map((age) => {
    const voices = VOICE_CATALOG.filter(
      (voice) =>
        voice.age === age &&
        (!["male", "female"].includes(gender ?? "") || voice.gender === gender)
    );
    if (!voices.length) return null;
    return (
      <optgroup key={age} label={VOICE_AGE_LABELS[age]}>
        {voices.map(({ id, name, gender: own }) => (
          <option key={id} value={id}>
            {gender ? name : `${name}（${own === "male" ? "男" : "女"}）`}
          </option>
        ))}
      </optgroup>
    );
  });
}

export const NO_ELDER_MALE_VOICE =
  "内置音色没有老年男声，可以先用中年男声，或填写 Fish Audio 声音编号。";
