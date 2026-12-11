import { describe, expect, it, vi } from "vitest";
import {
  assertProductionReadiness,
  ProductionReadinessError,
} from "../../scripts/science-daily/production-readiness";
import { prepareWithCorrections } from "../../scripts/science-daily/recovery";
import {
  writingPrompt,
  reviewPrompt,
} from "../../scripts/science-daily/prompts";

const topics = [
  {
    conceptKey: "moire-pattern-overlap",
    title: "两层纱窗怎么出现条纹",
    answer: "两层网格重叠产生摩尔纹",
  },
  {
    conceptKey: "soap-film-interference",
    title: "肥皂泡为什么有颜色",
    answer: "薄膜两表面反射光相互叠加",
  },
  {
    conceptKey: "electric-kettle-bimetal-shutoff",
    title: "电水壶怎么自动断电",
    answer: "双金属片膨胀差使其弯曲",
  },
];
const modes = [
  ["moire", "mesh-close", "mesh-shift"],
  ["thinFilm", "film-rays", "film-thickness"],
  ["bimetal", "steam-path", "strip-bend"],
] as const;
const ready = topics.map((t, i) => ({
  ...t,
  scenes: [
    { stage: "explain", diagram: { kind: modes[i][0], mode: modes[i][1] } },
    { stage: "compare", diagram: { kind: modes[i][0], mode: modes[i][2] } },
  ],
}));
const pending = {
  topics: [],
  productionBlockers: [
    {
      conceptKey: "motor-rotation",
      title: "电机为什么转动",
      reason: "尚未实现转子磁场与连续转动",
    },
  ],
};
describe("真实制作能力与模式误用分开", () => {
  it("三种实际实现的核心专用模式允许进入其余审核", () => {
    expect(() => assertProductionReadiness({ topics: ready })).not.toThrow();
  });
  it("旧通用模板、只写kind、虚构mode均不得过关；现在属于可修稿错误", () => {
    for (let i = 0; i < 3; i++)
      for (const diagram of [
        { kind: "compare" },
        { kind: modes[i][0] },
        { kind: modes[i][0], mode: "invented" },
      ]) {
        const check = () =>
          assertProductionReadiness({
            topics: [
              {
                ...topics[i],
                sourceIds: ["real-source"],
                scenes: [
                  { stage: "explain", diagram },
                  { stage: "compare", diagram },
                ],
              },
            ],
          });
        expect(check).toThrow(/专用/);
        expect(check).not.toThrow(ProductionReadinessError);
      }
  });
  it("换conceptKey也不能用标签冒充对应机制", () => {
    for (const t of topics)
      expect(() =>
        assertProductionReadiness({
          topics: [{ ...t, conceptKey: "renamed-topic" }],
        })
      ).toThrow(/专用/);
  });
  it("已具备renderer后，模板误用可以使用原修稿额度修复", async () => {
    const repair = vi.fn(async () => ({ topics: ready }));
    const result = await prepareWithCorrections(
      { topics },
      {
        parse: (draft) => {
          assertProductionReadiness(draft);
          return draft;
        },
        repair,
      }
    );
    expect(result.attempts).toBe(1);
    expect(repair).toHaveBeenCalledOnce();
  });
  it("真正待开发的机制仍保存具体阻塞并停止付费修稿", async () => {
    const repair = vi.fn();
    await expect(
      prepareWithCorrections(pending, {
        parse: (draft) => {
          assertProductionReadiness(draft);
          return draft;
        },
        repair,
      })
    ).rejects.toThrow(ProductionReadinessError);
    expect(repair).not.toHaveBeenCalled();
    try {
      assertProductionReadiness(pending);
    } catch (error) {
      expect((error as ProductionReadinessError).blockers[0]).toMatchObject({
        conceptKey: "motor-rotation",
        status: "NEEDS_RENDERER",
      });
    }
  });
  it("格式修正后发现真正能力缺口即停止后续请求", async () => {
    const repair = vi.fn(async () => pending);
    await expect(
      prepareWithCorrections("bad-json", {
        parse: (draft) => {
          if (typeof draft === "string") throw Error("invalid schema");
          assertProductionReadiness(draft);
          return draft;
        },
        repair,
      })
    ).rejects.toThrow(ProductionReadinessError);
    expect(repair).toHaveBeenCalledOnce();
  });
  it("未知领域不伪称穷尽识别能力，普通schema仍交原校验", () => {
    for (const draft of [
      null,
      {},
      { topics: [] },
      {
        topics: [
          {
            conceptKey: "active-noise-cancellation",
            title: "降噪耳机为何有用",
          },
        ],
      },
    ])
      expect(() => assertProductionReadiness(draft)).not.toThrow();
    expect(() =>
      assertProductionReadiness({
        topics: [],
        productionBlockers: [
          { conceptKey: "invalid/key", title: "bad", reason: "bad" },
        ],
      })
    ).toThrow(/格式/);
  });
  it("写稿和审稿同步新实际能力及待开发结构", () => {
    const prompt = writingPrompt([], []);
    expect(prompt).toContain("productionBlockers");
    expect(prompt).toContain("NEEDS_RENDERER");
    for (const name of [
      "moire",
      "thinFilm",
      "bimetal",
      "摩尔纹",
      "薄膜干涉",
      "双金属",
    ])
      expect(prompt).toContain(name);
    expect(reviewPrompt({}, [], [])).toContain("薄膜干涉");
  });
});
