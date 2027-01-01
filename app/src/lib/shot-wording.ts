/**
 * 出片前的写法提醒。只读最终提示词，不改字、不拦提交、不调用模型。
 *
 * 检查项参考 Emily2040/seedance-2.0（MIT，Copyright (c) 2026 Iamemily2050）的
 * direct-for-the-model 和 moderation-prescreen。词表按中文短剧重写。
 * 隔桌、手机浮层、距离三条参考 zenstory-ai/drama-skills（MIT，Copyright (c) 2026
 * drama-skills contributors）的试拍记录，长段漏镜参考 svenkatreddy/universal-video-skills
 * （MIT，Copyright (c) 2026 Smarty）。
 * 依据是少量真实试拍和拒收记录，所以只作提醒。规则见 docs/modules/06-video-board.md。
 */
const WORDING: { pattern: RegExp; text: (hits: string) => string }[] = [
  {
    pattern:
      /脸色?(?:一沉|一变|一黑|沉了?下来|阴沉|铁青|煞白|难看)|(?:目光|眼神)(?:如|像)[刀炬剑冰]|(?:眼里|眼中)(?:喷火|冒火)|(?:心里|心头|心中)一[紧震沉酸]|心如刀绞|五雷轰顶|如遭雷击|(?:空气|气氛|时间)(?:仿佛|好像|像是)?(?:凝固|冻结|静止)(?:了|住)?|仿佛|宛如|宛若|犹如|恍若|好似/gu,
    text: (hits) =>
      `“${hits}”可能被照字面拍出来。改成情绪加一个看得见的动作，例如“恼怒，眉头压低，盯着对方”。`,
  },
  {
    pattern:
      /(?:所有人|众人|全桌|全场|全家|旁人|宾客|客人们?|围观的?人?|其他人|其余人|大家)[^，。；、\n]{0,6}(?:不动|静止|定住|僵住)|(?:没有人|没人|无人)(?:再)?动(?![手静用])/gu,
    text: (hits) =>
      `“${hits}”容易让人像假人一样定住。给他们一件小事做，例如“低声交谈，不时看向门口”。`,
  },
  {
    pattern:
      /失手|不小心|不慎|无意[中间]|意外(?:地)?(?:滑|摔|打|碰|掉|撞)\S?|滑倒|绊倒/gu,
    text: (hits) =>
      `“${hits}”这类意外容易演成故意的。拆成起因和结果两镜，或只拍结果。`,
  },
  {
    pattern:
      /隔着?[^，。；、\n]{0,6}[桌台柜][^，。；、\n]{0,4}(?:相对|对坐|对视|对峙|面对面)/gu,
    text: (hits) =>
      `“${hits}”容易把两人拍到同一侧。写成前后景，例如“李梅在前景，背对镜头，王强在桌子另一边”。`,
  },
  {
    pattern:
      /手机(?!屏幕)[^，。；、\n屏]{0,8}(?:弹出|跳出|收到|亮起|显示)[^，。；、\n屏]{0,8}(?:消息|通知|来电|提示|微信|短信)/gu,
    text: (hits) =>
      `“${hits}”可能被画成飘在画面上的气泡。写明只亮在手机屏幕上，画面上没有浮层。`,
  },
  {
    pattern:
      /[移推伸抬退挪靠落倾][^，。；、\n]{0,5}?(?:\d+(?:\.\d+)?|[一二两三四五六七八九十半几]+)(?:厘米|公分|毫米)/gu,
    text: (hits) => `“${hits}”这类距离模型不会照做。改写碰到哪里停住。`,
  },
];

/** 刀、血这类词单独出现就提醒，其余要三类以上同时出现。先去掉常见的无关词。 */
const HARMLESS =
  /[如像][刀剑]|血[压糖缘脉型管亲汗泪色]|心血|热血|混血|一刀两断|刀削面|剪刀差|剑桥|唇枪舌剑|击剑|杀青|杀价|杀菌|剑眉|赌气|打赌|孩子(?:他|她)?[爸妈爹娘]/gu;
const STRONG =
  /菜刀|尖刀|匕首|手枪|步枪|子弹|[刀剑枪]|流血|鲜血|血迹|血|伤口|淤青|尸体|绑架|人质|抢劫|入室|闯入|杀/gu;
const WEAK = [
  /孩子|小孩|儿童|婴儿|少女|少年|女孩|男孩|学生/gu,
  /离婚|律师|法院|警察|审讯|医院|病床|手术|监狱|合同|制服|警服/gu,
  /香烟|抽烟|喝醉|醉酒|赌/gu,
  /恶鬼|鬼魂|闹鬼|附身|僵尸/gu,
];

const list = (words: string[]) => [...new Set(words)].slice(0, 4).join("”“");
const quoted = /“[^”]*”|「[^」]*」|"[^"\n]*"/gu;

/** prompt 是实际提交的正文。shots 只用来核对镜头是否太挤。 */
export function shotWordingNotes(
  prompt: string,
  clip?: { shots: number; seconds: number; spoken: boolean }
): string[] {
  const visual = prompt.replace(quoted, "");
  const notes = WORDING.flatMap(({ pattern, text }) => {
    const hits = visual.match(pattern);
    return hits ? [text(list(hits))] : [];
  });

  // 平台读整段提示词，台词也算在内。
  const cues = (text: string) => {
    const clean = text.replace(HARMLESS, "");
    const weak = WEAK.map((pattern) => clean.match(pattern) ?? []).filter(
      (hits) => hits.length
    );
    return [
      ...(clean.match(STRONG) ?? []),
      ...(weak.length >= 3 ? weak.flat() : []),
    ];
  };
  const hits = cues(prompt);
  if (hits.length) {
    const spoken = (prompt.match(quoted) ?? []).join("\n");
    notes.push(
      `“${list(hits)}”可能让平台拒收。可以把它移出画面，或只拍后果。` +
        (hits.some((word) => spoken.includes(word))
          ? "台词不用改，可改画面描述。"
          : "")
    );
  }

  if (clip?.spoken && clip.shots > 1 && clip.seconds / clip.shots < 2)
    notes.push(
      `${clip.seconds} 秒里有 ${clip.shots} 镜还有台词，容易漏镜头或念错词。合并镜头，或拆成两段。`
    );
  if (clip && clip.seconds > 20 && clip.shots >= 6)
    notes.push(
      `${clip.seconds} 秒里有 ${clip.shots} 镜，后面的镜头容易丢。拆成约 10 秒一段。`
    );
  return notes;
}
