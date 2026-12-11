import { z } from "zod";
import { NEW_MECHANISM_MODES } from "./mechanism-modes";

const line = (max: number) => z.string().trim().min(1).max(max);
const DiagramFieldsZ = z
  .object({
    kind: z.enum([
      "object",
      "layers",
      "compare",
      "flow",
      "notes",
      "particles",
      "wave",
      "cycle",
      "wetting",
      "condensation",
      "pressure",
      "electrostatic",
      "convection",
      "noiseCancellation",
      "polarization",
      "induction",
      "moire",
      "thinFilm",
      "bimetal",
      "inductionCooktop",
      "evaporation",
      "leverArm",
      "iceSurface",
      "snowChain",
      "nightStack",
      "heatRecovery",
      "floorStorage",
      "magneticHysteresis",
      "soundMasking",
      "crtScan",
      "plasmaCell",
      "rubberHysteresis",
      "dcMotor",
      "foilBuoyancy",
      "dualMic",
      "lcdColor",
      "openBoiling",
      "lcdPixel",
      "earIsolation",
      "massBalance",
    ]),
    object: z.enum([
      "cup",
      "microwave",
      "block",
      "pipe",
      "bottle",
      "window",
      "bulb",
      "pan",
      "generic",
      "pressureCooker",
      "balloonCan",
      "headphones",
      "screen",
      "toothbrush",
      "bubble",
      "kettle",
    ]),
    leftLabel: line(14).default("原理示意"),
    rightLabel: line(14).default("原理示意"),
    message: line(28),
    direction: z.enum(["left-to-right", "right-to-left", "outward", "inward"]),
    densityLeft: z.number().int().min(0).max(24).default(0),
    densityRight: z.number().int().min(0).max(24).default(0),
    cards: z.array(line(18)).length(3).optional(),
    mode: z
      .enum([
        "cold-warm",
        "humid-dry",
        "open-sealed",
        "charges",
        "far-near",
        "heat-start",
        "guess-rise",
        "density-change",
        "warm-rise",
        "cool-sink",
        "water-loop",
        "free-water",
        "heat-transfer",
        "headphones",
        "guess-noise",
        "noise-sample",
        "anti-phase",
        "pressure-sum",
        "noise-limits",
        "noise-recap",
        "screen",
        "guess-angle",
        "light-axis",
        "projection",
        "rotate-filter",
        "polar-limits",
        "polar-recap",
        "toothbrush",
        "guess-shell",
        "two-coils",
        "changing-field",
        "induced-current",
        "charge-limits",
        "charge-recap",
        ...NEW_MECHANISM_MODES.iceSurface,
        ...NEW_MECHANISM_MODES.snowChain,
        ...NEW_MECHANISM_MODES.nightStack,
        ...NEW_MECHANISM_MODES.heatRecovery,
        ...NEW_MECHANISM_MODES.floorStorage,
        ...NEW_MECHANISM_MODES.magneticHysteresis,
        ...NEW_MECHANISM_MODES.moire,
        ...NEW_MECHANISM_MODES.thinFilm,
        ...NEW_MECHANISM_MODES.bimetal,
        ...NEW_MECHANISM_MODES.inductionCooktop,
        ...NEW_MECHANISM_MODES.evaporation,
        ...NEW_MECHANISM_MODES.leverArm,
        ...NEW_MECHANISM_MODES.soundMasking,
        ...NEW_MECHANISM_MODES.crtScan,
        ...NEW_MECHANISM_MODES.plasmaCell,
        ...NEW_MECHANISM_MODES.rubberHysteresis,
        ...NEW_MECHANISM_MODES.dcMotor,
        ...NEW_MECHANISM_MODES.foilBuoyancy,
        ...NEW_MECHANISM_MODES.dualMic,
        ...NEW_MECHANISM_MODES.lcdColor,
        ...NEW_MECHANISM_MODES.openBoiling,
        ...NEW_MECHANISM_MODES.lcdPixel,
        ...NEW_MECHANISM_MODES.earIsolation,
        ...NEW_MECHANISM_MODES.massBalance,
      ])
      .optional(),
    passLeft: z.boolean().default(false),
    passRight: z.boolean().default(true),
  })
  .superRefine((d, ctx) => {
    if (d.kind === "notes" && !d.cards)
      ctx.addIssue({ code: "custom", message: "并列说明须提供三个完整卡片" });
    const modes: Record<string, readonly string[]> = {
      ...NEW_MECHANISM_MODES,
      condensation: ["cold-warm", "humid-dry"],
      pressure: ["open-sealed"],
      electrostatic: ["charges", "far-near"],
      noiseCancellation: [
        "headphones",
        "guess-noise",
        "noise-sample",
        "anti-phase",
        "pressure-sum",
        "noise-limits",
        "noise-recap",
      ],
      polarization: [
        "screen",
        "guess-angle",
        "light-axis",
        "projection",
        "rotate-filter",
        "polar-limits",
        "polar-recap",
      ],
      induction: [
        "toothbrush",
        "guess-shell",
        "two-coils",
        "changing-field",
        "induced-current",
        "charge-limits",
        "charge-recap",
      ],
      convection: [
        "heat-start",
        "guess-rise",
        "density-change",
        "warm-rise",
        "cool-sink",
        "water-loop",
        "free-water",
        "heat-transfer",
      ],
    };
    if (modes[d.kind] && !modes[d.kind].includes(d.mode || ""))
      ctx.addIssue({ code: "custom", message: "专用机制图须指定匹配模式" });
    if (
      ["flow", "cycle"].includes(d.kind) &&
      !["left-to-right", "right-to-left"].includes(d.direction)
    )
      ctx.addIssue({ code: "custom", message: "流程卡片只支持左右方向" });
  });
export const DiagramZ = z.preprocess((raw) => {
  if (!raw || typeof raw !== "object") return raw;
  const d = raw as Record<string, unknown>;
  // 三卡片不绘制物件；仅补固定显示值，不猜测或改写科学内容。
  if (
    ["flow", "cycle", "notes"].includes(String(d.kind)) &&
    Array.isArray(d.cards) &&
    d.cards.length === 3
  )
    return {
      ...d,
      object: d.object === undefined ? "generic" : d.object,
      message:
        d.message === undefined
          ? d.kind === "notes"
            ? "并列条件与说明"
            : "原理流程示意"
          : d.message,
    };
  const messages: Record<string, string> = {
    "cold-warm": "同样空气：冷瓶与常温瓶",
    "humid-dry": "同样冷瓶：潮湿与干燥空气",
    "open-sealed": "压力不同，沸腾温度也不同",
    charges: "电子向远侧移动，总电荷不变",
    "far-near": "距离不同，电荷分布变化不同",
    "heat-start": "水还没开，热量已随流动被带走",
    "guess-rise": "受热的一小团水会往哪里走？",
    "density-change": "同样多的水，受热膨胀后密度变小",
    "warm-rise": "较热的水因密度较小而上移",
    "cool-sink": "较冷的水下沉补位",
    "water-loop": "水循环流动，也搬运能量",
    "free-water": "常温以上、可自由流动、从下方加热",
    "heat-transfer": "不必等沸腾，对流也不保证处处同温",
  };
  // 专用图的布局固定，只补缺省显示字段；物理模式仍由schema严格检查。
  if (
    ![
      "condensation",
      "pressure",
      "electrostatic",
      "convection",
      "noiseCancellation",
      "polarization",
      "induction",
      "moire",
      "thinFilm",
      "bimetal",
      "inductionCooktop",
      "evaporation",
      "leverArm",
      "iceSurface",
      "snowChain",
      "nightStack",
      "heatRecovery",
      "floorStorage",
      "magneticHysteresis",
      "soundMasking",
      "crtScan",
      "plasmaCell",
      "rubberHysteresis",
      "dcMotor",
      "foilBuoyancy",
      "dualMic",
      "lcdColor",
      "openBoiling",
      "lcdPixel",
      "earIsolation",
      "massBalance",
    ].includes(String(d.kind))
  )
    return raw;
  return {
    ...d,
    message: d.message === undefined ? messages[String(d.mode)] : d.message,
    direction: d.direction === undefined ? "left-to-right" : d.direction,
  };
}, DiagramFieldsZ);
export const TopicZ = z
  .object({
    conceptKey: z.string().regex(/^[a-z][a-z0-9-]{1,79}$/),
    title: line(38),
    coverHeadline: line(18),
    object: line(30),
    domain: z.enum(["HOME_OBJECTS", "DAILY_PHYSICS"]),
    answer: line(100),
    sourceIds: z.array(line(60)).min(1).max(5),
    claims: z
      .array(
        z.object({
          text: line(200),
          sourceId: line(60),
          quote: line(500).min(12),
        })
      )
      .min(1)
      .max(4),
    scenes: z
      .array(
        z.object({
          key: z.string().regex(/^s[1-8]$/),
          stage: z.enum([
            "hook",
            "predict",
            "explain",
            "compare",
            "boundary",
            "transfer",
            "recap",
          ]),
          title: line(18),
          narration: line(40),
          diagram: DiagramZ,
        })
      )
      .min(6)
      .max(8),
    caption: line(500),
    hashtags: z.array(line(20)).min(1).max(4),
  })
  .superRefine((topic, ctx) => {
    const fail = (message: string) => ctx.addIssue({ code: "custom", message });
    if (
      topic.scenes[0].stage !== "hook" ||
      topic.scenes.at(-1)?.stage !== "recap"
    )
      fail("开头提出生活问题，末段回顾答案");
    for (const stage of ["predict", "explain", "compare", "boundary"])
      if (!topic.scenes.some((s) => s.stage === stage))
        fail("须包含预测、解释、动态对比和适用边界");
    if (topic.scenes.some((s, i) => s.key !== `s${i + 1}`))
      fail("镜号须连续唯一");
    const length = topic.scenes.reduce((n, s) => n + s.narration.length, 0);
    if (length < 100 || length > 215)
      fail("口播总长须100—215字，避免日更变成流水念稿");
  });
export type Topic = z.infer<typeof TopicZ>;
export function assertVisualQuality(topic: Topic) {
  // 类型比例只拦截纯卡片退化；具体图解是否兑现口播仍须独立审核。
  const mechanism = (scene: Topic["scenes"][number]) =>
    !["flow", "notes", "cycle", "object"].includes(scene.diagram.kind);
  if (
    topic.scenes.filter(mechanism).length < Math.ceil(topic.scenes.length / 2)
  )
    throw Error(
      "视觉质量不足：至少半数镜头须展示物件机制，不能用文字卡或静态物件凑数"
    );
  for (const stage of ["explain", "compare"])
    if (
      !topic.scenes.some((scene) => scene.stage === stage && mechanism(scene))
    )
      throw Error("视觉质量不足：解释和对比镜头必须用实际机制图兑现口播");
}
export const DailyBatchZ = z.object({ topics: z.array(TopicZ).length(3) });
export type Source = {
  id: string;
  url: string;
  title: string;
  text: string;
  retrievedAt: string;
};
export type Used = { conceptKey: string; title: string };
export const ReviewZ = z.object({
  approved: z.boolean(),
  topics: z
    .array(
      z.object({
        conceptKey: line(80),
        positioning: z.boolean(),
        facts: z.boolean(),
        diagrams: z.boolean(),
        speech: z.boolean(),
        noRepeat: z.boolean(),
        issues: z.array(line(400)).max(10),
      })
    )
    .length(3),
});

export function parseModelJson(raw: string): unknown {
  return JSON.parse(
    raw
      .trim()
      .replace(/^```(?:json)?\s*/i, "")
      .replace(/\s*```$/, "")
  );
}
const normalized = (value: string) =>
  value
    .normalize("NFKC")
    .replace(/[\s\p{P}]/gu, "")
    .toLocaleLowerCase();
export function assertNovel(topics: Topic[], used: Used[]) {
  const keys = new Set(used.map((t) => t.conceptKey));
  const titles = new Set(used.map((t) => normalized(t.title)));
  for (const topic of topics) {
    if (keys.has(topic.conceptKey) || titles.has(normalized(topic.title)))
      throw Error("重复概念或选题，不能换标题重发");
    keys.add(topic.conceptKey);
    titles.add(normalized(topic.title));
  }
}
export function assertEvidence(
  topic: Pick<Topic, "sourceIds" | "claims">,
  sources: Source[]
) {
  const sourceMap = new Map(sources.map((s) => [s.id, s]));
  if (topic.sourceIds.some((id) => !sourceMap.has(id)))
    throw Error("引用了未实际读取的来源");
  for (const claim of topic.claims) {
    const source = sourceMap.get(claim.sourceId);
    if (
      !topic.sourceIds.includes(claim.sourceId) ||
      !source ||
      !normalized(source.text).includes(normalized(claim.quote))
    )
      throw Error("科学主张的引文不在实际来源正文里");
  }
}
export function assertReview(raw: unknown, topics: Topic[]) {
  const review = ReviewZ.parse(raw);
  if (
    !review.approved ||
    new Set(review.topics.map((t) => t.conceptKey)).size !== 3
  )
    throw Error("独立审稿未通过或重复");
  for (const topic of topics) {
    const result = review.topics.find((t) => t.conceptKey === topic.conceptKey);
    if (
      !result ||
      !result.positioning ||
      !result.facts ||
      !result.diagrams ||
      !result.speech ||
      !result.noRepeat ||
      result.issues.length
    )
      throw Error("事实、定位、图解或口播审核未通过");
  }
  return review;
}
export function assertIndependentReceipt(
  review: unknown,
  actualResult?: string
) {
  if (!actualResult) throw Error("缺少真实独立审核模型回执");
  const actual = ReviewZ.parse(parseModelJson(actualResult));
  if (JSON.stringify(ReviewZ.parse(review)) !== JSON.stringify(actual))
    throw Error("审核记录与真实模型结果不一致");
}
const TRUSTED = [
  "kepuchina.cn",
  "thermos.jp",
  "si.edu",
  "exploratorium.edu",
  "nasa.gov",
  "cas.cn",
  "sciencelearn.org.nz",
  "rsc.org",
  "fda.gov",
  "physicsclassroom.com",
  "sciencefocus.com",
  "explainthatstuff.com",
  "panasonic.com",
];
export function sourceAllowed(raw: string) {
  try {
    const u = new URL(raw);
    if (
      !["https:", "http:"].includes(u.protocol) ||
      u.username ||
      u.password ||
      (u.port && !["80", "443"].includes(u.port))
    )
      return false;
    return (
      u.hostname.endsWith(".edu") ||
      TRUSTED.some(
        (host) => u.hostname === host || u.hostname.endsWith("." + host)
      )
    );
  } catch {
    return false;
  }
}
export function cleanSourceText(html: string) {
  if (
    /just a moment|verify you are human|incapsula incident|enable javascript and cookies/i.test(
      html.slice(0, 6000)
    )
  )
    throw Error("来源返回挑战页，不能充当正文");
  return html
    .replace(/<(script|style|nav|footer)\b[^>]*>[\s\S]*?<\/\1>/gi, " ")
    .replace(/<[^>]*>/g, " ")
    .replace(/&nbsp;|&#160;/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/\s+/g, " ")
    .trim();
}
