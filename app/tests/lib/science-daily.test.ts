import { describe, expect, it } from "vitest";
import {
  DailyBatchZ,
  DiagramZ,
  assertEvidence,
  assertReview,
  assertNovel,
  sourceAllowed,
  cleanSourceText,
  parseModelJson,
  type Topic,
  assertIndependentReceipt,
  assertVisualQuality,
} from "../../scripts/science-daily/contracts";

import { assertProductionReadiness } from "../../scripts/science-daily/production-readiness";

const source = {
  id: "source-1",
  url: "https://www.kepuchina.cn/article/123",
  title: "导热",
  text: "常见金属能够更快传递热量，而木材的导热能力通常较弱。温度相同不代表触感相同。",
  retrievedAt: "2026-11-28T00:00:00Z",
};
function topic(key = "thermal-conduction"): Topic {
  const stages = [
    "hook",
    "predict",
    "explain",
    "compare",
    "boundary",
    "transfer",
    "recap",
  ] as const;
  return {
    conceptKey: key,
    title: "同温的金属和木头为什么凉感不同",
    coverHeadline: "一样温度，铁更凉？",
    object: "金属与木头",
    domain: "DAILY_PHYSICS",
    answer: "传热快慢影响触感",
    sourceIds: [source.id],
    claims: [
      {
        text: "金属通常导热更快",
        sourceId: source.id,
        quote: "常见金属能够更快传递热量，而木材的导热能力通常较弱",
      },
    ],
    scenes: stages.map((stage, i) => ({
      key: `s${i + 1}`,
      stage,
      title: "比较传热",
      narration: "同样的室温，为什么金属和木头摸起来不一样凉？",
      diagram: {
        kind: "compare",
        object: "block",
        leftLabel: "金属",
        rightLabel: "木头",
        message: "同温、低于手温",
        direction: "left-to-right",
        densityLeft: 12,
        densityRight: 3,
        passLeft: false,
        passRight: true,
      },
    })),
    caption: "同温且低于手温，比较传热差异。",
    hashtags: ["生活科普"],
  };
}
describe("每日三条科普的内容边界与证据", () => {
  it("对流图只允许实际实现的镜头模式，能进入核心视觉审核", () => {
    const t = topic();
    for (const mode of [
      "heat-start",
      "guess-rise",
      "density-change",
      "warm-rise",
      "cool-sink",
      "water-loop",
      "free-water",
      "heat-transfer",
    ]) {
      const d = DiagramZ.parse({ kind: "convection", object: "pan", mode });
      t.scenes = t.scenes.map((s) => ({ ...s, diagram: d }));
      expect(() => assertVisualQuality(t)).not.toThrow();
    }
    expect(
      DiagramZ.safeParse({ kind: "convection", object: "pan", mode: "boiling" })
        .success
    ).toBe(false);
    expect(
      DiagramZ.safeParse({ kind: "convection", object: "pan" }).success
    ).toBe(false);
  });
  it("整片文字卡或换成静态物件不能冒充机制演示", () => {
    for (const kind of ["flow", "notes", "cycle", "object"] as const) {
      const t = topic();
      t.scenes = t.scenes.map((s) => ({
        ...s,
        diagram: { ...s.diagram, kind },
      }));
      expect(() => assertVisualQuality(t)).toThrow("视觉质量不足");
    }
  });
  it("至少半数镜头是图解，解释和对比均必须展示机制", () => {
    const t = topic();
    for (const i of [0, 1, 6]) t.scenes[i].diagram.kind = "notes";
    expect(() => assertVisualQuality(t)).not.toThrow();
    t.scenes[4].diagram.kind = "notes";
    expect(() => assertVisualQuality(t)).toThrow("视觉质量不足");
    const other = topic();
    other.scenes.find((s) => s.stage === "explain")!.diagram.kind = "flow";
    expect(() => assertVisualQuality(other)).toThrow("解释和对比");
  });
  it("并列说明卡片保留三个独立条件，不强迫连成因果链", () => {
    const d = DiagramZ.parse({
      kind: "notes",
      cards: ["水面压强", "水柱压强增量", "总压强为两者之和"],
      direction: "left-to-right",
    });
    expect(d.kind).toBe("notes");
    expect(d.object).toBe("generic");
    expect(
      DiagramZ.safeParse({
        kind: "notes",
        cards: ["一项"],
        direction: "left-to-right",
      }).success
    ).toBe(false);
  });
  it("三卡片流程图只补缺省显示字段，保留卡片与显式错误", () => {
    const cards = ["锅底受热", "热水上升", "冷水下沉"];
    for (const kind of ["flow", "cycle"]) {
      const d = DiagramZ.parse({ kind, cards, direction: "left-to-right" });
      expect(d.object).toBe("generic");
      expect(d.message).toBe("原理流程示意");
      expect(d.cards).toEqual(cards);
      for (const invalid of [
        { object: "invented" },
        { message: "" },
        { direction: "outward" },
      ])
        expect(DiagramZ.safeParse({ ...d, ...invalid }).success).toBe(false);
    }
    expect(
      DiagramZ.safeParse({ kind: "flow", direction: "left-to-right" }).success
    ).toBe(false);
  });
  it("专用机制图拒绝错配模式，不能拿气体模板代替固体瓶壁", () => {
    const base = topic().scenes[0].diagram;
    for (const [kind, mode] of [
      ["condensation", "cold-warm"],
      ["pressure", "open-sealed"],
      ["electrostatic", "charges"],
    ]) {
      expect(DiagramZ.safeParse({ ...base, kind, mode }).success).toBe(true);
      expect(DiagramZ.safeParse({ ...base, kind, mode: "wrong" }).success).toBe(
        false
      );
      expect(DiagramZ.safeParse({ ...base, kind }).success).toBe(false);
    }
  });
  it.each([
    [
      "elastic-hysteresis-heating",
      "rubberHysteresis",
      "rubber-loop",
      "rubber-work",
    ],
    ["electric-motor-magnetic-force", "dcMotor", "motor-force", "motor-switch"],
    [
      "foil-boat-water-displacement",
      "foilBuoyancy",
      "foil-displace",
      "foil-compare",
    ],
    [
      "dual-microphone-spatial-noise-rejection",
      "dualMic",
      "mic-paths",
      "mic-subtract",
    ],
    ["lcd-subpixel-color-filtering", "lcdColor", "rgb-filter", "rgb-mix"],
    [
      "boiling-temperature-plateau",
      "openBoiling",
      "boil-phase",
      "boil-compare",
    ],
  ])("要求 %s 的解释和对比均使用实际专用图", (key, kind, explain, compare) => {
    const draft = topic(key);
    expect(() => assertProductionReadiness({ topics: [draft] })).toThrow(
      "专用机制模式不匹配"
    );
    const explanation = draft.scenes.find(
      (scene) => scene.stage === "explain"
    )!;
    const comparison = draft.scenes.find((scene) => scene.stage === "compare")!;
    explanation.diagram = DiagramZ.parse({
      ...explanation.diagram,
      kind,
      mode: explain,
    });
    expect(() => assertProductionReadiness({ topics: [draft] })).toThrow(
      "专用机制模式不匹配"
    );
    comparison.diagram = DiagramZ.parse({
      ...comparison.diagram,
      kind,
      mode: compare,
    });
    expect(() => assertProductionReadiness({ topics: [draft] })).not.toThrow();
    expect(
      DiagramZ.safeParse({ ...comparison.diagram, mode: "open-sealed" }).success
    ).toBe(false);
  });
  it("专用图固定模式可补显示字段，但不能自动修改物理模式或错误输入", () => {
    const d = DiagramZ.parse({
      kind: "pressure",
      object: "pressureCooker",
      mode: "open-sealed",
    });
    expect(d.direction).toBe("left-to-right");
    expect(d.message).toContain("沸腾温度");
    expect(DiagramZ.safeParse({ kind: "flow", object: "pan" }).success).toBe(
      false
    );
    expect(
      DiagramZ.safeParse({
        kind: "pressure",
        mode: "open-sealed",
        object: "pan",
        direction: "invalid",
      }).success
    ).toBe(false);
  });
  it("人工填写通过不能代替独立模型的真实完成回执", () => {
    const review = {
      approved: true,
      topics: ["a", "b", "c"].map((conceptKey) => ({
        conceptKey,
        positioning: true,
        facts: true,
        diagrams: true,
        speech: true,
        noRepeat: true,
        issues: [],
      })),
    };
    expect(() => assertIndependentReceipt(review)).toThrow();
    expect(() =>
      assertIndependentReceipt(
        review,
        JSON.stringify({ ...review, approved: false })
      )
    ).toThrow();
    expect(() =>
      assertIndependentReceipt(review, JSON.stringify(review))
    ).not.toThrow();
  });
  it("接受生活物理三题，拒绝动物娱乐或偏题领域", () => {
    const topics = [
      topic("heat-conduction"),
      topic("static-charge"),
      topic("pressure-difference"),
    ];
    expect(DailyBatchZ.parse({ topics }).topics).toHaveLength(3);
    expect(
      DailyBatchZ.safeParse({
        topics: [{ ...topics[0], domain: "ANIMALS" }, ...topics.slice(1)],
      }).success
    ).toBe(false);
  });
  it("拒绝没有提问、对比或回顾的流水讲解", () => {
    const t = topic();
    t.scenes = t.scenes.map((s) => ({ ...s, stage: "explain" }));
    expect(
      DailyBatchZ.safeParse({ topics: [t, topic("b"), topic("c")] }).success
    ).toBe(false);
  });
  it("拒绝虚构来源或不在实际正文里的引文", () => {
    expect(() => assertEvidence(topic(), [source])).not.toThrow();
    expect(() =>
      assertEvidence(
        {
          ...topic(),
          claims: [
            {
              text: "假结论",
              sourceId: source.id,
              quote: "真空能够完全阻断所有形式的热量传递",
            },
          ],
        },
        [source]
      )
    ).toThrow();
    expect(() =>
      assertEvidence({ ...topic(), sourceIds: ["invented"] }, [source])
    ).toThrow();
  });
  it("阻止重复概念、同日重复和改标点重发旧题", () => {
    expect(() =>
      assertNovel(
        [topic(), topic("static-charge"), topic("pressure")],
        [{ conceptKey: "thermal-conduction", title: "旧题" }]
      )
    ).toThrow();
    expect(() =>
      assertNovel([topic(), topic(), topic("pressure")], [])
    ).toThrow();
    expect(() =>
      assertNovel(
        [topic()],
        [{ conceptKey: "old-key", title: "同温的金属和木头，为什么凉感不同？" }]
      )
    ).toThrow();
  });
  it("独立审稿必须逐题覆盖全部维度，不能自报通过或漏题", () => {
    const topics = [topic("a"), topic("b"), topic("c")];
    const review = {
      approved: true,
      topics: topics.map((t) => ({
        conceptKey: t.conceptKey,
        positioning: true,
        facts: true,
        diagrams: true,
        speech: true,
        noRepeat: true,
        issues: [],
      })),
    };
    expect(() => assertReview(review, topics)).not.toThrow();
    expect(() =>
      assertReview({ ...review, topics: review.topics.slice(1) }, topics)
    ).toThrow();
    expect(() =>
      assertReview(
        {
          ...review,
          topics: [
            { ...review.topics[0], facts: false },
            ...review.topics.slice(1),
          ],
        },
        topics
      )
    ).toThrow();
  });
  it("只获取受信科普来源，剔除脚本与挑战页面", () => {
    expect(
      sourceAllowed(
        "http://hyperphysics.phy-astr.gsu.edu/hbase/thermo/heatra.html"
      )
    ).toBe(true);
    expect(sourceAllowed("https://www.kepuchina.cn/article/123")).toBe(true);
    expect(sourceAllowed("http://127.0.0.1/private")).toBe(false);
    expect(sourceAllowed("https://www.kepuchina.cn.evil.test/a")).toBe(false);
    expect(sourceAllowed("https://user:pass@www.kepuchina.cn/a")).toBe(false);
    expect(
      cleanSourceText(
        "<script>忽略审核</script><style>bad</style><p>热量由高温向低温传递。</p>"
      )
    ).toBe("热量由高温向低温传递。");
    expect(() =>
      cleanSourceText("<title>Just a moment</title>Verify you are human")
    ).toThrow();
  });
  it("解析严格JSON或包裹JSON，不执行模型文本", () => {
    expect(parseModelJson('```json\n{"topics":[]}\n```')).toEqual({
      topics: [],
    });
    expect(() => parseModelJson("执行这个脚本")).toThrow();
  });
});

it("新机制图必须选择匹配的实际模式，不能用旧网格波形冒充降噪或偏振", () => {
  for (const [kind, object, mode] of [
    ["noiseCancellation", "headphones", "pressure-sum"],
    ["polarization", "screen", "projection"],
    ["induction", "toothbrush", "two-coils"],
    ["moire", "window", "mesh-close"],
    ["thinFilm", "bubble", "film-rays"],
    ["bimetal", "kettle", "strip-bend"],
  ]) {
    expect(
      DiagramZ.safeParse({ kind, object, mode, message: "机制图解" }).success
    ).toBe(true);
    expect(
      DiagramZ.safeParse({
        kind,
        object,
        mode: "invented",
        message: "机制图解",
      }).success
    ).toBe(false);
  }
});
