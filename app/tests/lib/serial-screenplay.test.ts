import { expect, it } from "vitest";
import { serialEpisodeCount } from "@/lib/creation-conversation";
import {
  readSerialBatch,
  readSerialAudit,
  readSerialRatings,
  serialMeetsTarget,
  applySerialEdits,
  checkSerialDialogue,
  serialSpeechSeconds,
  serialRepairReferences,
} from "@/lib/serial-screenplay";
import { QUALITY_RULES } from "@/lib/screenplay/quality-review";
import {
  getWritingAgentProfile,
  WECHAT_FAMILY_WRITING_AGENT,
} from "@/lib/screenplay/writing-agents";

it("从当前正文找出其他集可能早已做过的动作，只返回真实行号和原文", () => {
  const drafts = [
    { episode: 1, title: "回家", text: "内景 家中 日\n父亲：我去接你。" },
    {
      episode: 2,
      title: "再会",
      text: "内景 门口 日\n\n△父亲提起旅行包出了门。\n儿子：您慢点。",
    },
    {
      episode: 3,
      title: "回来",
      text: "内景 客厅 日\n△旅行包在桌旁。\n父亲：到家了。",
    },
  ];
  const feedback = [{ episode: 3, fix: "交代父亲把旅行包带出门。" }];
  expect(serialRepairReferences(drafts, feedback)).toEqual([
    { episode: 2, line: 2, quote: "△父亲提起旅行包出了门。" },
  ]);
  expect(serialRepairReferences(drafts.slice(2), feedback)).toEqual([]);
  expect(
    serialRepairReferences(drafts, [{ episode: 3, fix: "请补齐陌生来电。" }])
  ).toEqual([]);
});

it("相同反馈不重复注入，横跨多集时限制引文，按集序返回且不改变正文", () => {
  const drafts = Array.from({ length: 20 }, (_, i) => ({
    episode: i + 1,
    title: "还款",
    text: "内景 家中 日\n△他打开还款记录，核对第" + i + "笔钱。",
  }));
  const f = { episode: 10, fix: "还款记录应在前面有交代。" };
  const before = JSON.stringify(drafts);
  const hits = serialRepairReferences(drafts, [f, f]);
  expect(hits.length).toBeGreaterThan(0);
  expect(hits.length).toBeLessThanOrEqual(3);
  expect(hits).toEqual(serialRepairReferences(drafts, [f]));
  expect(hits.map((h) => h.episode)).toEqual(
    hits.map((h) => h.episode).sort((a, b) => a - b)
  );
  expect(JSON.stringify(drafts)).toBe(before);
});

it("视频号中老年家庭伦理配置把家常冲突置于专业流程之前", () => {
  const profile = getWritingAgentProfile(WECHAT_FAMILY_WRITING_AGENT);
  const instructions = profile?.instructions.join("\n") ?? "";
  expect(instructions).toContain("至少有一场家庭关系的当面冲突或生活选择");
  expect(instructions).toContain("不能连续用查账、催款、手续或条款解释填集");
  expect(instructions).toContain("正文不要逐笔念账");
});

it.each([
  "可以，开始把20集全部创作完剧本吧",
  "帮我写完二十集完整剧本",
  "开始创作20集剧本",
  "盯着创作agent 完成20集的剧本创作，创作完审核看看有问题的地方直接让创作agent 完善，写出s级剧本",
  "先搜索受众偏好，写20集剧本，要有冲突，微信视频号，中老年女频，家庭伦理",
  "请让主 Agent 完成二十集的剧本创作，写完后复审",
])("识别明确的连续写作 %s", (message) =>
  expect(serialEpisodeCount(message)).toBe(20)
);
it.each([
  "第20集剧本写完了么",
  "不要写20集剧本",
  "先讨论写完20集剧本",
  "先给我写20集剧本的大纲",
  "可以写20集剧本吗？",
  "写完20集剧本再拍视频",
  "只写第20集剧本",
  "写完20集剧本要多久",
  "停止写20集剧本",
  "如果写20集剧本",
  "写1到20集剧本",
  "写20集剧本和3集脚本",
  "不许写20集剧本",
  "先不写20集剧本",
  "完成20集剧本，先审核一下再决定",
  "写20集剧本，剧情可以吗？",
  "先搜索，创作20集剧本，成片也给我",
  "写20集剧本，改为10集家庭伦理",
  "写20集剧本，讨论剧情先不要写",
  "写20集剧本，等我确认后再审核",
])("不误启动 %s", (message) =>
  expect(serialEpisodeCount(message)).toBeUndefined()
);
const a =
  "第1集《关门》\n内景 家中 日\n△ 她一把拉住门把，挡在他面前。\n母亲：今天谁也别想进这个门。\n△ 她终于松了手。";
const b = a.replace("第1集《关门》", "第2集《欠账》").replace("母亲", "儿子");
it("缺集、重复、错序、纯大纲和复制正文不算完成", () => {
  for (const bad of [
    a,
    a + a,
    b + "\n" + a,
    a + "\n" + a.replace("第1集", "第2集"),
    a + "\n第2集《欠账》\n核心冲突与后续",
  ])
    expect(() => readSerialBatch(bad, [1, 2])).toThrow();
});
it("逐集报告必须覆盖指定稿并有本集逐字引文", () => {
  const drafts = readSerialBatch(a + "\n" + b, [1, 2]);
  const item = {
    episode: 1,
    quote: "母亲：今天谁也别想进这个门。",
    verdict: "母亲当面出言拒绝",
    fix: "",
  };
  const audit = (...items: unknown[]) =>
    readSerialAudit(JSON.stringify({ items }), drafts);
  expect(() => audit(item)).toThrow();
  expect(() => audit(item, { ...item, episode: 2 })).toThrow();
  expect(
    audit(item, { ...item, episode: 2, quote: "儿子：今天谁也别想进这个门。" })
  ).toHaveLength(2);
});

it("十维按当前正文行取证，单项短板、缺证或重复打分不视为达标", () => {
  const scripts = readSerialBatch(a, [1]);
  const ratings = Object.keys(QUALITY_RULES).map((key) => ({
    key,
    score: 9,
    episode: 1,
    line: 2,
    reason: "开门拒绝由母亲决定",
    improve: "",
  }));
  const parsed = () => readSerialRatings(JSON.stringify({ ratings }), scripts);
  expect(parsed()[0].quote).toContain("挡在他面前");
  expect(serialMeetsTarget(parsed())).toBe(true);
  ratings[0].score = 8;
  expect(() => parsed()).toThrow();
  ratings[0].improve = "补足推门后的反应";
  expect(serialMeetsTarget(parsed())).toBe(false);
  ratings[0].score = 7;
  ratings[1].score = ratings[2].score = 10;
  expect(serialMeetsTarget(parsed())).toBe(false);
  ratings[0].line = 100;
  expect(() => parsed()).toThrow();
  ratings[0].line = 2;
  ratings[1].key = ratings[0].key;
  expect(() => parsed()).toThrow();
});

it("只对被退回的集按原文行号精修，漏改、越权、重复、空改均拒绝", () => {
  const drafts = readSerialBatch(a + "\n" + b, [1, 2]);
  const edit = { episode: 1, line: 3, text: "母亲：我说不开就不开。" };
  const apply = (edits: unknown[], scope = [1]) =>
    applySerialEdits(JSON.stringify({ edits }), drafts, scope);
  const result = apply([edit]);
  expect(result[0].text).toContain(edit.text);
  expect(result[1]).toEqual(drafts[1]);
  expect(drafts[0].text).toContain("谁也别想进");
  expect(() => apply([edit], [1, 2])).toThrow();
  expect(() => apply([edit, edit])).toThrow();
  expect(() => apply([{ ...edit, episode: 2 }])).toThrow();
  expect(() => apply([{ ...edit, line: 9 }])).toThrow();
  expect(() =>
    apply([{ ...edit, text: "母亲：今天谁也别想进这个门。" }])
  ).toThrow();
  expect(() => apply([{ ...edit, text: "" }])).toThrow();
});
it("锁定原话按指定集次、角色及出场顺序逐行复核", () => {
  const plan =
    "第1集 开门\n第2集 吃饭\n【原话2】母亲：别走。\n【原话2】儿子：我走。";
  const [draft] = readSerialBatch(b, [2]);
  expect(checkSerialDialogue(plan, draft)).toContain("母亲：别走。");
  expect(checkSerialDialogue(plan, { ...draft, episode: 1 })).toBe("");
  expect(
    checkSerialDialogue(plan, {
      ...draft,
      text: draft.text + "\n儿子：我走。\n母亲：别走。",
    })
  ).toContain("儿子：我走。");
  expect(
    checkSerialDialogue(plan, {
      ...draft,
      text: draft.text + "\n母亲：别走。\n儿子：我走。",
    })
  ).toBe("");
});

it("规范标题空格与 Markdown，不吞掉畸形集标题或改动正文", () => {
  expect(
    readSerialBatch(a.replace("第1集《关门》", "## **第 1 集 《关门》**"), [1])
  ).toEqual(readSerialBatch(a, [1]));
  expect(() =>
    readSerialBatch(a + "\n第2集 标题漏了书名号\n" + b, [1, 2])
  ).toThrow();
});
it("返修后角色台词混入动作行会被发现，带引号的道具文字不误算对白", () => {
  const draft = readSerialBatch(a, [1])[0];
  const line = draft.text + "\n△她放下碗。母亲：吃吧。";
  expect(checkSerialDialogue("", { ...draft, text: line })).toContain("另起");
  expect(
    checkSerialDialogue("", {
      ...draft,
      text: draft.text + "\n△纸上写着“母亲：吃吧。”",
    })
  ).toBe("");
});

it.each(["。林桂芳：", "！ 林桂芳:", "？　林桂芳："])(
  "识别同一行里接着出现的另一个说话人 %s",
  (separator) => {
    const [draft] = readSerialBatch(a, [1]);
    const text =
      draft.text + "\n林桂芳：谁呀？\n周岚：我不走" + separator + "你回来。";
    expect(checkSerialDialogue("", { ...draft, text })).toContain("林桂芳");
  }
);

it("正文中丢失说话人的整行会退回，允许另起场景", () => {
  const [draft] = readSerialBatch(a, [1]);
  const text =
    draft.text +
    "\n\n内景·卧室·日\n建平没替您交吗？我问他要单子，他总说回头找。";
  expect(checkSerialDialogue("", { ...draft, text })).toContain("第 6 行");
  expect(
    checkSerialDialogue("", {
      ...draft,
      text: text.replace("建平没", "周岚：建平没"),
    })
  ).toBe("");
});

it("角色复述纸条和手机里的引文不需要拆行", () => {
  const [draft] = readSerialBatch(a, [1]);
  const text =
    draft.text +
    '\n儿子：纸条写着“别急。母亲：吃吧。”\n△聊天记录「来吧！母亲：进门。」\n儿子：念一下"别走。母亲：回来。"';
  expect(checkSerialDialogue("", { ...draft, text })).toBe("");
});

it("逐行改稿引入相邻重复长对白时退回，不影响短句、隔场呼应或作者指定的重复", () => {
  const [draft] = readSerialBatch(a, [1]);
  const line = "母亲：钱我管，护工我自己挑。";
  const text = draft.text + "\n" + line + "\n\n" + line;
  expect(checkSerialDialogue("", { ...draft, text })).toContain("重复");
  const plan = "【原话1】" + line + "\n【原话1】" + line;
  expect(checkSerialDialogue(plan, { ...draft, text })).toBe("");
  expect(
    checkSerialDialogue("", {
      ...draft,
      text: draft.text + "\n" + line + "\n母亲：好。\n母亲：好。\n" + line,
    })
  ).toBe("");
});

it.each(["\\n", "\\r\\n"])(
  "返修所含的双重转义 %s 在计时、审读及保存前恢复动作与台词分行",
  (separator) => {
    const [draft] = readSerialBatch(a, [1]);
    const lines = draft.text.split("\n").slice(1);
    const notice = "△纸上写着“示例。\\n母亲：测试”。";
    const raw = JSON.stringify({
      edits: [
        { episode: 1, line: 3, text: lines.join(separator) + "\n" + notice },
      ],
    });
    const [result] = applySerialEdits(raw, [draft], [1]);
    expect(result.text.split("\n").slice(2, -1)).toEqual([...lines, notice]);
    expect(checkSerialDialogue("", result)).toBe("");
    expect(serialSpeechSeconds(result.text)).toBe(
      serialSpeechSeconds(draft.text)
    );
  }
);

it("整场重写时发现被意外拼到对白中的动作，保留道具引用", () => {
  const [draft] = readSerialBatch(a, [1]);
  expect(
    checkSerialDialogue("", {
      ...draft,
      text: draft.text.replace("。\n△", "。\\n△"),
    })
  ).toContain("另起");
  expect(
    checkSerialDialogue("", {
      ...draft,
      text: draft.text + "\n△路牌写着“示例。\\n△图案”。",
    })
  ).toBe("");
});

it("审读取证绑定非空行号，不能用场景、空缺或冲突的引文代替", () => {
  const drafts = readSerialBatch(a.replace("母亲：", "\n母亲："), [1]);
  const read = (line: unknown, quote?: string) =>
    readSerialAudit(
      JSON.stringify({
        items: [{ episode: 1, line, quote, verdict: "母亲拒绝开门", fix: "" }],
      }),
      drafts
    );
  expect(read(3)[0].quote).toEqual("母亲：今天谁也别想进这个门。");
  for (const bad of [undefined, 0, 1, 5, "2-3", 2.5])
    expect(() => read(bad)).toThrow();
  expect(() => read(3, "△ 她终于松了手。")).toThrow();
});

it("关联证据回查当前稿的另一处铺垫，拒绝重用同一行、行号越界与不存在的集", () => {
  const drafts = readSerialBatch(a + "\n" + b, [1, 2]);
  const parse = (episode: number, line: number) =>
    readSerialRatings(
      JSON.stringify({
        ratings: Object.keys(QUALITY_RULES).map((key) => ({
          key,
          episode: 2,
          line: 3,
          related: { episode, line },
          score: 9,
          reason: "前后两人均在门口拒绝对方",
          improve: "",
        })),
      }),
      drafts
    );
  expect(parse(1, 3)[0].related?.quote).toEqual("母亲：今天谁也别想进这个门。");
  expect(() => parse(2, 3)).toThrow();
  expect(() => parse(1, 90)).toThrow();
  expect(() => parse(3, 3)).toThrow();
});

it("回读评分拒绝和当前句或关联句不符的缓存证据", () => {
  const drafts = readSerialBatch(a + "\n" + b, [1, 2]);
  const ratings = Object.keys(QUALITY_RULES).map((key) => ({
    key,
    episode: 1,
    line: 3,
    score: 9,
    related: { episode: 2, line: 3 },
    reason: "两人先后拒绝对方进门",
    improve: "",
  }));
  const original = readSerialRatings(JSON.stringify({ ratings }), drafts);
  const read = () =>
    readSerialRatings(JSON.stringify({ ratings: original }), drafts);
  expect(read()).toEqual(original);
  original[0].related!.quote = "其他句子";
  expect(read).toThrow();
  original[0].related!.quote = original[1].related!.quote;
  original[1].quote = "也不是这句";
  expect(read).toThrow();
});

it("审读报告格式出错时反馈当前集和字段，不泄露原始输出或误收报告", () => {
  const drafts = readSerialBatch(a + "\n" + b, [1, 2]);
  const first = { episode: 1, line: 2, verdict: "母亲挡在门口", fix: "" };
  const second = { ...first, episode: 2 };
  const audit = (...items: unknown[]) =>
    readSerialAudit(JSON.stringify({ items }), drafts);
  expect(() => audit(first)).toThrow("应有 2 集");
  expect(() => audit(first, { ...second, line: 1 })).toThrow("第 2 集的 line");
  expect(() => audit(first, { ...second, fix: null })).toThrow("第 2 集的 fix");
  expect(() => audit(first, { ...second, line: 1000 })).toThrow(
    "第 2 集的行号"
  );
  expect(() => audit(first, first)).toThrow("应为第 2 集");
  expect(() => audit(first, { ...second, quote: "不可泄漏的内容" })).toThrow(
    "第 2 集的引文"
  );
  expect(() =>
    audit(first, { ...second, quote: "不可泄漏的内容" })
  ).not.toThrow("不可泄漏的内容");
});
