// 只从同一场的动作和发声标记推断出镜。台词、引号内的名字不能作为出镜依据。
type Role = { name: string; aliases: string[] };
type Shot = {
  actions: string[];
  lines: { name: string; offscreen: boolean }[];
};
type Sign = { place: string; caption: string; removed: boolean };

const quoted = /[「『“"《]([^」』”"》\n]+)[」』”"》]/gu;
const remoteBefore =
  /(?:(?:电话|听筒|手机|免提|通话|视频)(?:里|中|那边|那头|另一头|另一端|那端|对面)(?:传来)?的?|(?:拨通|拨打|致电|打电话给|打给|拨给|连线|拨)|(?:收款人|付款人|户名|姓名|来电显示|屏幕显示|手机显示|提起|提到|念出|叫出)[：:]?)\s*$/u;
const remoteAfter =
  /^\s*(?:的?(?:名字|姓名|声音|嗓音|来电|电话|号码|语音)|在电话(?:那头|另一头|另一端|里)|从(?:电话|听筒)里|[（(](?:电话|画外|免提))/u;
const exit =
  /^(?:转身|随后|径直|快步|慢慢|已经|已)*(?:离场|退场|出画|离开(?:房|屋|现场|这里|[。，；\s]|$)|(?:跨|走|跑|迈|退)出(?:门|房|屋|画|现场)|出门|走了)/u;

function castPattern(cast: Role[]) {
  // 长名字优先，避免全名命中后又把其中的简称匹配到另一个角色。
  const aliases = new Map(
    cast.flatMap((c) =>
      c.aliases.filter((a) => a.length >= 2).map((a) => [a, c.name] as const)
    )
  );
  const tokens = [...aliases.keys()]
    .sort((a, b) => b.length - a.length)
    .map((a) => a.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"));
  return {
    aliases,
    pattern: tokens.length ? new RegExp(tokens.join("|"), "gu") : null,
  };
}

function shotCast(
  { aliases, pattern }: ReturnType<typeof castPattern>,
  present: Set<string>,
  action: string,
  lines: Shot["lines"]
) {
  const speakers = lines.filter((l) => !l.offscreen).map((l) => l.name);
  const voices = new Set(lines.filter((l) => l.offscreen).map((l) => l.name));
  const visible = new Set(speakers);
  for (const speaker of speakers) present.add(speaker);
  const stage = action.replace(quoted, " ");
  for (const match of pattern ? stage.matchAll(pattern) : []) {
    const name = aliases.get(match[0])!;
    const before = stage.slice(Math.max(0, match.index - 16), match.index);
    const after = stage.slice(match.index + match[0].length).trimStart();
    if (
      voices.has(name) ||
      remoteBefore.test(before) ||
      remoteAfter.test(after)
    )
      continue;
    // 记录离场动作本身，但不能把“已离开”的角色带进镜头或下一次反打。
    if (exit.test(after)) {
      present.delete(name);
      if (!after.startsWith("已")) visible.add(name);
    } else {
      visible.add(name);
      present.add(name);
    }
  }
  // 纯声轨和响铃等没有动作主体的反应镜，接前镜留在场内的听者。
  if (
    voices.size &&
    !visible.size &&
    !/空镜|无人|不入镜|只拍|只见|特写/u.test(action)
  ) {
    for (const name of present) if (!voices.has(name)) visible.add(name);
  }
  return [...visible];
}

// 固定位置的实物字样按事件在同场延续。收据等一次性可读内容只约束本镜。
// 后续镜头只提示原位留空，不重复已撕下的字样，以免生图模型误复原。
function textConstraints(signs: Map<string, Sign>, action: string) {
  const notes = new Map<string, string>();
  const evidence: string[] = [];
  let previousEnd = -1;
  for (const match of action.matchAll(quoted)) {
    const key = match[1].trim();
    const before = action
      .slice(Math.max(0, match.index - 32), match.index)
      .split(/[。，；！？\n]/u)
      .at(-1)!
      .trim();
    const after = action.slice(match.index + match[0].length);
    const placing = before.match(
      /([^\s]{1,12}?)(?:重新|仍然|已|还|仍)?(?:粘贴|贴|悬挂|挂)(?:上|着|有|了)?[^「『“"《]{0,8}$/u
    );
    const removal = /(?:撕|揭|取|摘|撤|扯)(?:下|掉|走|去|除)(?:了)?$/u;
    const removed =
      removal.test(before) ||
      /^(?:字样?|贴纸|标识|标签|牌子)?(?:被)?(?:撕|揭|取|摘|撤|扯)(?:下|掉|走|去|除)/u.test(
        after
      );
    if (removed) {
      const place = signs.get(key)?.place ?? "原张贴处";
      signs.set(key, { place, caption: "", removed: true });
      notes.set(
        key,
        `首帧${place}保留「${key}」，按动作移除，镜末原处留空白。`
      );
    } else if (placing) {
      const caption = before + match[0] + (after.match(/^字样?/u)?.[0] ?? "");
      signs.set(key, { place: placing[1], caption, removed: false });
    } else if (
      /(?:可辨|可读|只露|写着|写有|显示|印着|标注|字样|内容为)[：:]?$/u.test(
        before
      ) ||
      (previousEnd !== -1 && !action.slice(previousEnd, match.index).trim())
    ) {
      evidence.push(match[0]);
      previousEnd = match.index + match[0].length;
    }
  }
  for (const [key, sign] of signs) {
    if (!notes.has(key))
      notes.set(
        key,
        sign.removed
          ? `${sign.place}贴字已移除，原处保持空白，不得复原。`
          : `若原处入镜，保持${sign.caption}。`
      );
  }
  if (evidence.length)
    notes.set("", `仅实物上可辨${evidence.join("、")}，姓名不代表本人出镜。`);
  return [...notes.values()].join("");
}

export function planSeriesVisuals(cast: Role[], groups: Shot[]) {
  const index = castPattern(cast);
  const present = new Set<string>();
  const signs = new Map<string, Sign>();
  return groups.map(({ actions, lines }) => {
    const action = actions.join(" ");
    const visible = shotCast(index, present, action, lines);
    const constraints = textConstraints(signs, action);
    return { visible, constraints };
  });
}
