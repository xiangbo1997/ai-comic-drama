import { z } from "zod";
import { NEW_MECHANISM_MODES } from "./mechanism-modes";

const BlockerZ = z.object({
  conceptKey: z.string().regex(/^[a-z][a-z0-9-]{1,79}$/),
  title: z.string().trim().min(1).max(100),
  reason: z.string().trim().min(1).max(300),
});
export type ProductionBlocker = z.infer<typeof BlockerZ> & {
  status: "NEEDS_RENDERER";
};

export class ProductionReadinessError extends Error {
  readonly code = "VISUAL_CAPABILITY_UNAVAILABLE";
  constructor(readonly blockers: ProductionBlocker[]) {
    super(
      `图解能力待开发：${blockers.map((b) => `${b.title}（${b.reason}）`).join("；")}`
    );
    this.name = "ProductionReadinessError";
  }
}

// 已开发机制必须实际选用合法专用模式；改标题、写标签或只填kind均不能放行。
const gaps = [
  {
    kind: "iceSurface",
    match: /ice-surface-premelting|冰面.*(?:打滑|零度)|准液态层/i,
    reason: "须画出内部晶格与表面重排、接触剪切",
  },
  {
    kind: "snowChain",
    match: /snow-chain-mechanical|防滑链/i,
    reason: "须画出突出链节与冰雪机械咬合的接触对照",
  },
  {
    kind: "nightStack",
    match: /night-mode-multiframe|手机.*夜景|夜景.*(?:多帧|合成)/i,
    reason: "须画出多次采光、对齐合并和随机噪声变化",
  },
  {
    kind: "heatRecovery",
    match: /ventilation-heat-recovery|新风.*(?:热|换气)/i,
    reason: "须画出分隔气流与壁面传热",
  },
  {
    kind: "floorStorage",
    match: /underfloor-heating|地暖|地板.*(?:停热|余温)/i,
    reason: "须画出储热与停热后的释热",
  },
  {
    kind: "magneticHysteresis",
    match: /magnetic-hysteresis|磁滞|反复磁化/i,
    reason: "须画出磁化历史与回线损耗",
  },
  {
    kind: "soundMasking",
    match: /auditory-noise-masking|听觉掩蔽|白噪声.*(?:谈话|掩蔽)/i,
    reason: "核心镜头须使用同一谈话的频带对照",
  },
  {
    kind: "crtScan",
    match: /crt-electron-beam|显像管|电子束.*扫描/i,
    reason: "核心镜头须使用电子束落点和逐行扫描图解",
  },
  {
    kind: "plasmaCell",
    match: /plasma-display-gas-discharge|等离子.*(?:电视|显示|放电)/i,
    reason: "核心镜头须使用放电、紫外线与荧光粉示意",
  },
  {
    kind: "rubberHysteresis",
    match: /elastic-hysteresis|橡皮筋.*(?:发热|滞后|升温)/i,
    reason: "核心镜头须使用rubberHysteresis拉伸回缩与循环耗散对照",
  },
  {
    kind: "dcMotor",
    match:
      /electric-motor-magnetic|brushed-dc-motor|(?:电机|电动机|马达).*(?:通电|转动|转子|换向)/i,
    reason: "核心镜头须使用dcMotor的电流受力、转矩与半转换向",
  },
  {
    kind: "foilBuoyancy",
    match: /foil-(?:boat|buoyancy)|铝箔.*(?:沉|浮|排水)/i,
    reason: "核心镜头须使用foilBuoyancy的同质量异形状排水与浮力对照",
  },
  {
    kind: "dualMic",
    match: /dual-microphone|双(?:麦克风|麦).*差分/i,
    reason: "核心镜头须使用dualMic拾音路径与波形相减对照",
  },
  {
    kind: "lcdColor",
    match:
      /lcd-subpixel-color|(?:液晶|背光).*(?:红绿蓝|滤色)|子像素.*(?:滤光|混色)/i,
    reason: "核心镜头须使用lcdColor白背光滤色与RGB混色图解",
  },
  {
    kind: "openBoiling",
    match:
      /boiling-temperature-plateau|恒压沸腾|沸腾.*(?:火力|水温).*(?:不变|相同|更高)/i,
    reason: "核心镜头须使用openBoiling同压的加热功率与汽化速率对照",
  },
  {
    kind: "lcdPixel",
    match: /lcd-.*pixel|液晶.*像素.*(?:明暗|亮|暗)|扭曲向列/i,
    reason: "核心镜头须使用lcdPixel交叉透光轴和液晶电压对照模式",
  },
  {
    kind: "earIsolation",
    match:
      /earbud.*(?:passive|isolation)|入耳.*(?:被动|没开.*降噪|密合)|耳塞.*(?:贴合|缝隙|密合)/i,
    reason: "核心镜头须使用earIsolation耳道密合与有缝对照模式",
  },
  {
    kind: "massBalance",
    match: /center-of-mass|尺子.*支点|重心.*平衡/i,
    reason: "核心镜头须使用massBalance质量分布和移动支点对照模式",
  },
  {
    kind: "inductionCooktop",
    match: /induction-cooktop|电磁炉|锅底.*涡流/i,
    reason:
      "核心镜头须使用inductionCooktop交变磁场与锅内涡流模式，牙刷充电图不适用",
  },
  {
    kind: "evaporation",
    match: /evaporat|蒸发.*(?:降温|带走|热)|水面.*逸出/i,
    reason: "核心镜头须使用evaporation表面逸出与能量变化模式",
  },
  {
    kind: "leverArm",
    match: /lever-arm|door-handle|门把手|力臂|力矩/i,
    reason: "核心镜头须使用leverArm门轴、力方向与垂直力臂模式",
  },
  {
    kind: "moire",
    match: /moire|moiré|摩尔|纱窗|网格叠/i,
    reason: "核心镜头须使用已实现的moire专用网格遮挡/相对移动模式",
  },
  {
    kind: "thinFilm",
    match: /soap-film|thin-film|薄膜干涉|肥皂泡|泡膜/i,
    reason: "核心镜头须使用已实现的thinFilm双表面反射/膜厚模式",
  },
  {
    kind: "bimetal",
    match: /bimetal|双金属|kettle.*(?:shut|switch)|电水壶.*(?:断电|跳闸|温控)/i,
    reason: "核心镜头须使用已实现的bimetal蒸汽/形变/触点模式",
  },
] as const;

export const UNAVAILABLE_MECHANISM_CAPABILITIES =
  "冰表面重排、防滑链咬合、夜景多帧采光合成、分隔气流热回收、地板蓄热释热、磁滞损耗、摩尔纹、薄膜干涉、双金属温控、电磁炉涡流、蒸发降温、门把手力臂、液晶像素、耳塞被动隔音、尺子重心、双麦差分、液晶子像素滤色、恒压沸腾、橡胶弹性滞后、有刷直流电机、铝箔排水浮力、白噪声掩蔽、显像管扫描和等离子放电已具备专用图解，explain和compare必须选择相应kind及合法mode；compare同形物件、layers夹层或文字标签均不能代替。未列出的新机制仍须核对实际能力，好选题先保留待开发，不凑成片。";

/** 在尝试格式修稿前识别能力缺口；不能把写三遍稿当作开发出了新机制。 */
export function assertProductionReadiness(raw: unknown): void {
  if (!raw || typeof raw !== "object") return;
  const draft = raw as Record<string, unknown>;
  const blockers: ProductionBlocker[] = [];
  const modeErrors: string[] = [];
  if (draft.productionBlockers !== undefined) {
    const result = z
      .array(BlockerZ)
      .max(12)
      .safeParse(draft.productionBlockers);
    if (!result.success) throw Error("制作能力阻塞记录格式无效");
    blockers.push(
      ...result.data.map((b) => ({ ...b, status: "NEEDS_RENDERER" as const }))
    );
  }
  if (Array.isArray(draft.topics)) {
    for (const item of draft.topics.slice(0, 12)) {
      if (!item || typeof item !== "object") continue;
      const topic = item as Record<string, unknown>;
      const text = [topic.conceptKey, topic.title, topic.answer]
        .filter((value): value is string => typeof value === "string")
        .map((value) => value.slice(0, 1000))
        .join(" ");
      const gap = gaps.find((entry) => entry.match.test(text));
      if (!gap) continue;
      const modes: readonly string[] = NEW_MECHANISM_MODES[gap.kind];
      const scenes = Array.isArray(topic.scenes) ? topic.scenes : [];
      if (
        ["explain", "compare"].every((stage) =>
          scenes.some(
            (scene) =>
              scene?.stage === stage &&
              scene?.diagram?.kind === gap.kind &&
              modes.includes(scene?.diagram?.mode)
          )
        )
      )
        continue;
      // renderer已存在，选错模式是可修稿问题；仍使用原最多两轮额度。
      modeErrors.push(`${String(topic.title).slice(0, 100)}：${gap.reason}`);
    }
  }
  if (blockers.length) throw new ProductionReadinessError(blockers);
  if (modeErrors.length)
    throw Error(`专用机制模式不匹配：${modeErrors.join("；")}`);
}
