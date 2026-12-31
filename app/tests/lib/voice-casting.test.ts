import { describe, expect, it } from "vitest";

import {
  assignVoices,
  castingFromText,
  voiceDisplayName,
  ASSIGNABLE_VOICE_COUNT,
} from "@/lib/voice-casting";
import {
  currentVoiceId,
  findCatalogVoice,
  VOICE_CATALOG,
  voiceAge,
  voiceGender,
} from "@/lib/voice-catalog";
import { VOLCANO_NARRATOR_VOICE_ID } from "@/lib/tts-voice";

/**
 * 音色分配契约。
 *
 * 背景：此前角色没手动设音色就全部回落 provider 默认，典型成片是旁白一个磁性
 * 男声、所有角色不分男女老少全是同一个甜美女声——观众三秒内就能判定"这是 AI 做的"。
 */
describe("assignVoices", () => {
  it("同性别多角色拿到不同音色（项目内互斥）", () => {
    const result = assignVoices([
      { id: "a", gender: "female" },
      { id: "b", gender: "female" },
      { id: "c", gender: "female" },
    ]);
    const voices = [...result.values()];
    expect(voices.length).toBe(3);
    expect(new Set(voices).size).toBe(3);
  });

  it("按性别取对应音色池", () => {
    const result = assignVoices([
      { id: "f", gender: "female" },
      { id: "m", gender: "male" },
    ]);
    expect(result.get("f")).toContain("zh_female");
    expect(result.get("m")).toContain("zh_male");
  });

  it("识别中文与缩写性别写法", () => {
    const result = assignVoices([
      { id: "a", gender: "女" },
      { id: "b", gender: "M" },
      { id: "c", gender: "男性" },
    ]);
    expect(result.get("a")).toContain("zh_female");
    expect(result.get("b")).toContain("zh_male");
    expect(result.get("c")).toContain("zh_male");
  });

  it("旁白音色不参与角色分配——否则角色会和说书人同声", () => {
    // male 池里排除旁白音色后仍有值，且分配结果不含它
    const result = assignVoices([
      { id: "a", gender: "male" },
      { id: "b", gender: "male" },
      { id: "c", gender: "male" },
      { id: "d", gender: "male" },
    ]);
    for (const voice of result.values()) {
      expect(voice).not.toBe(VOLCANO_NARRATOR_VOICE_ID);
    }
  });

  it("已有音色的角色被跳过——用户手选与系列前作分配的都不覆盖", () => {
    const result = assignVoices([
      {
        id: "kept",
        gender: "female",
        voiceId: "zh_female_wenrouxiaoya_moon_bigtts",
      },
      { id: "new", gender: "female" },
    ]);
    expect(result.has("kept")).toBe(false);
    expect(result.has("new")).toBe(true);
  });

  it("新角色避开已被手选占用的音色", () => {
    const taken = "zh_female_shuangkuaisisi_moon_bigtts";
    const result = assignVoices([
      { id: "manual", gender: "female", voiceId: taken },
      { id: "auto1", gender: "female" },
      { id: "auto2", gender: "female" },
    ]);
    expect(result.get("auto1")).not.toBe(taken);
    expect(result.get("auto2")).not.toBe(taken);
    expect(result.get("auto1")).not.toBe(result.get("auto2"));
  });

  it("角色数超过池容量时轮转复用，不漏分配", () => {
    const many = Array.from({ length: 10 }, (_, i) => ({
      id: `c${i}`,
      gender: "female",
    }));
    const result = assignVoices(many);
    // 每个角色都拿到音色（即便有复用）
    expect(result.size).toBe(10);
    for (const v of result.values()) expect(v).toBeTruthy();
  });

  it("性别未知走兜底池，角色间仍尽量互不相同", () => {
    const result = assignVoices([
      { id: "a" },
      { id: "b", gender: "" },
      { id: "c", gender: "不明" },
    ]);
    expect(result.size).toBe(3);
    expect(new Set(result.values()).size).toBe(3);
  });

  it("按年龄段选声，老年女性不会拿到少女音", () => {
    const result = assignVoices([
      { id: "grandma", gender: "女", age: "七十多岁" },
      { id: "boss", gender: "男", age: "52" },
      { id: "kid", gender: "男", age: "8岁" },
      { id: "girl", gender: "女", age: "22" },
    ]);
    expect(findCatalogVoice(result.get("grandma"))?.age).toBe("elder");
    expect(findCatalogVoice(result.get("boss"))?.age).toBe("adult");
    expect(findCatalogVoice(result.get("kid"))?.age).toBe("child");
    expect(findCatalogVoice(result.get("girl"))?.age).toBe("young");
  });

  it("没有老年男声时借用中年男声，不用青年音", () => {
    const result = assignVoices([{ id: "a", gender: "男", age: "老年" }]);
    expect(findCatalogVoice(result.get("a"))).toMatchObject({
      gender: "male",
      age: "adult",
    });
  });

  it("同段音色用完先借相邻年龄段，再复用本段", () => {
    const result = assignVoices(
      Array.from({ length: 12 }, (_, i) => ({
        id: `c${i}`,
        gender: "女",
        age: "25",
      }))
    );
    expect(new Set([...result.values()].slice(0, 9)).size).toBe(9);
    expect(findCatalogVoice(result.get("c10"))?.age).toBe("young");
  });

  it("空输入返回空 Map", () => {
    expect(assignVoices([]).size).toBe(0);
  });

  it("可分配音色数 > 1——否则分配毫无意义", () => {
    expect(ASSIGNABLE_VOICE_COUNT).toBeGreaterThan(1);
  });
});

describe("voiceDisplayName", () => {
  it("已知音色返回中文名", () => {
    expect(voiceDisplayName("zh_female_popo_mars_bigtts")).toBe("婆婆");
  });

  it("未知 / 空值返回 null", () => {
    expect(voiceDisplayName("unknown")).toBeNull();
    expect(voiceDisplayName(null)).toBeNull();
    expect(voiceDisplayName(undefined)).toBeNull();
  });
});

describe("音色目录", () => {
  it("编号不重复，停用的编号换成仍在目录里的同性别音色", () => {
    const ids = VOICE_CATALOG.map(({ id }) => id);
    expect(new Set(ids).size).toBe(ids.length);
    expect(ids).toContain(VOLCANO_NARRATOR_VOICE_ID);
    for (const retired of [
      "zh_male_chunhou_moon_bigtts",
      "zh_male_yangguang_moon_bigtts",
      "zh_female_linjie_moon_bigtts",
    ]) {
      expect(ids).not.toContain(retired);
      expect(ids).toContain(currentVoiceId(retired));
      expect(currentVoiceId(retired).slice(0, 7)).toBe(retired.slice(0, 7));
    }
  });

  it.each([
    ["28", "young"],
    ["28岁", "young"],
    ["二十八岁", "young"],
    ["十岁", "child"],
    ["五十多岁", "adult"],
    ["女，68岁，退休教师", "elder"],
    ["中年", "adult"],
    ["神秘", undefined],
    ["", undefined],
  ])("年龄写法 %s", (raw, expected) => {
    expect(voiceAge(raw)).toBe(expected);
  });

  it("性别同时出现两种时不猜", () => {
    expect(voiceGender("女主的男友")).toBeUndefined();
    expect(voiceGender("女，28岁")).toBe("female");
  });
});

describe("从称呼和资料判断性别与年龄", () => {
  it.each([
    ["林妈妈", [], "女", "adult"],
    ["外婆", [], "女", "elder"],
    ["张爷爷", [], "男", "elder"],
    ["李建国", ["李建国（男，62岁，退休）"], "男", "elder"],
    ["林晚", ["林晚（女，二十八岁）"], "女", "young"],
    ["小雪", ["小雪拿起旧表"], undefined, undefined],
  ] as const)("%s", (name, details, gender, age) => {
    const cast = castingFromText(name, details);
    expect(cast.gender).toBe(gender);
    expect(voiceAge(cast.age)).toBe(age);
  });
});
