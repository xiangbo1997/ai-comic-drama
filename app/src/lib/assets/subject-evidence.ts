import type { ContinuityShot } from "./importance";

export type SubjectShot = ContinuityShot & {
  manualCharacters?: readonly string[];
};

const normalized = (value: string) =>
  value.normalize("NFKC").trim().toLowerCase();
const period =
  /^(?:当天|当日|当晚|次日|翌日|第二天|次日清晨|次日上午|次日下午|次日傍晚|次日晚|早晨|清晨|凌晨|拂晓|晨|早上|早|上午|中午|正午|午间|午后|下午|黄昏|傍晚|日落|昏|夜晚|晚上|深夜|午夜|夜里|白天|日间|日|夜|day|night)$/iu;

// 仅移除独立的场记时段，空间方位、楼层、门内外等仍是场景名的一部分。
export function locationIdentity(raw: string) {
  // “夜 内 客厅”和“内 夜 客厅”都是常见写法，先统一成内外在前。
  const value = raw
    .normalize("NFKC")
    .trim()
    .replace(
      /^([^\s]+)\s+(内外|内\/外|内|外|int\.?|ext\.?)\s+(?=\S)/iu,
      (all, time: string, side: string) =>
        period.test(time) ? `${side} ${time} ` : all
    );
  const heading = value.match(
    /^(?:内外|内\/外|内|外|int\.?|ext\.?)\s+([^\s]+)\s+(.+)$/iu
  );
  const rest = heading && period.test(heading[1]) ? heading[2].trim() : value;
  const suffix = rest.match(
    /^(.+?)(?:\s*[(【[]\s*([^()【】[\]]+)\s*[)】\]]|[\s·•|/—_-]+([^\s·•|/—_-]+))$/u
  );
  const tag = (suffix?.[2] ?? suffix?.[3])?.trim();
  if (suffix && suffix[1].trim() && tag && period.test(tag))
    return { name: suffix[1].trim(), period: tag };
  return heading && rest !== value
    ? { name: rest, period: heading[1] }
    : { name: rest };
}

const voiceOnly =
  /旁白|解说|画外|电话|听筒|来电|广播|独白|心声|仅声音|未入镜|不可见|\b(?:O\.?S|V\.?O)\b/iu;
const speakerName = (raw: string) =>
  raw
    .normalize("NFKC")
    .replace(/\([^)]*\)/gu, "")
    .replace(/说$/u, "")
    .trim();

export function visibleSpeakerName(raw: string) {
  return voiceOnly.test(raw) ? "" : speakerName(raw);
}

const quoted =
  /「[^」\n]*」|『[^』\n]*』|“[^”\n]*”|"[^"\n]*"|‘[^’\n]*’|《[^》\n]*》/gu;
const remoteBefore =
  /(?:(?:电话|听筒|手机|免提|通话)(?:里|中|那边|那头|另一头|另一端|那端|对面)(?:传来)?的?|(?:拨通|拨打|致电|打电话给|打给|拨给|连线|回拨|拨)(?:了)?|(?:收款人|付款人|户名|姓名|来电显示|屏幕显示|手机显示|提起|提到|提及|谈起|说起|念出|叫出|听见|画外音?)(?:了|的)?[: ]*)\s*$/u;
const remoteAfter =
  /^\s*(?:只|仅)?(?:的?(?:名字|姓名|声音|嗓音|来电|电话|号码|语音|字样)|在(?:电话|通话|画外|听筒)(?:那头|另一头|另一端|里|中)?|从(?:电话|听筒)里|打来的电话|\((?:电话|画外|免提|仅声音)|(?:已|已经)(?:离开|离场|出门)|不入镜|未入镜|不在场|未出镜|不可见)/u;

// 去掉姓名字幕和台词内容，保留动作、机位和关注对象。对白中的人名不证明本人出镜。
function visualText(text: string) {
  return normalized(text)
    .replace(quoted, " ")
    .replace(
      /^(?:场次(?:人物|道具|空间|开场)|对白|台词|旁白|画外音?|字幕|音效|屏显|原文动作):.*$/gmu,
      ""
    )
    .replace(
      /(?:画面|动作|镜头|构图|焦点|场景|机位|特写)\s*:/gu,
      (token) => token.slice(0, -1) + " "
    )
    .replace(/:[^\n]*/gu, " ");
}

function focused(before: string, after: string) {
  const left = before.trimEnd();
  const right = after.trimStart();
  return (
    (/(?:特写|大近景|聚焦|定格|对准|局部放大|镜头推近)(?:在|到|于)?$/u.test(
      left
    ) &&
      /^(?:$|全貌|全景|空间|外观|布局|陈设|正面|的(?:全貌|全景|空间|外观|布局|陈设|正面))/u.test(
        right
      )) ||
    /^(?:的)?(?:全貌|全景|空间|外观|布局|陈设|正面)?\s*(?:大?特写|大近景|清晰可见)$/u.test(
      right
    )
  );
}

function mentions(text: string, name: string) {
  if (!name) return [];
  return text.split(/[,。;!?\n]/u).flatMap((clause) => {
    const hits: { before: string; after: string }[] = [];
    let start = 0;
    for (;;) {
      const index = clause.indexOf(name, start);
      if (index < 0) break;
      start = index + name.length;
      hits.push({ before: clause.slice(0, index), after: clause.slice(start) });
    }
    return hits;
  });
}

export function characterShotEvidence(raw: string, shot: SubjectShot) {
  const name = normalized(raw);
  const manual = !!shot.manualCharacters?.some(
    (item) => normalized(item) === name
  );
  const speaker = shot.speaker ?? "";
  const speaking = normalized(visibleSpeakerName(speaker)) === name;
  const cast = shot.characters?.some((item) => normalized(item) === name);
  const absent = {
    visible: false,
    speaking: false,
    focus: false,
    manual: false,
  };
  if (!name || (!manual && (cast === false || voiceOnly.test(name))))
    return absent;
  const hits = mentions(visualText(shot.text), name).filter(
    ({ before, after }) =>
      !remoteBefore.test(before) &&
      !remoteAfter.test(after) &&
      !(
        /(?:给|向|与|和)\s*$/u.test(before) &&
        /^\s*(?:打(?:了|个|了个|了一通)?电话|通话|连线|联系)/u.test(after)
      ) &&
      !/背景|远处|一闪而过|虚化|未入镜|不入镜|不可见/u.test(before + after)
  );
  // 已绑定的出镜名单可能使用真名，正文中却只写职业或简称。出现明确的仅声音证据时除外。
  const mentionedOnly = normalized(shot.text).includes(name) && !hits.length;
  const offscreen = !speaking && normalized(speakerName(speaker)) === name;
  const visible =
    manual ||
    (!offscreen &&
      (hits.length > 0 || (!mentionedOnly && !!(cast || speaking))));
  return {
    visible,
    speaking: visible && speaking,
    focus: hits.some((hit) => focused(hit.before, hit.after)),
    manual,
  };
}

export function locationShotEvidence(raw: string, shot: SubjectShot) {
  const name = normalized(locationIdentity(raw).name);
  const place = locationIdentity(shot.location ?? "");
  if (!name || (place.name && normalized(place.name) !== name))
    return { visible: false, focus: false };
  const hits = mentions(visualText(shot.text), name).filter(
    ({ after }) => !/^(?:门外|门内|门口|外侧|内侧|楼上|楼下)/u.test(after)
  );
  return {
    visible: !!place.name || hits.length > 0,
    focus: hits.some(({ before, after }) => focused(before, after)),
  };
}
