import { expect, it } from "vitest";
import { DiagramZ } from "../../scripts/science-daily/contracts";
import { assertProductionReadiness } from "../../scripts/science-daily/production-readiness";
const rows = [
  [
    "lcd-liquid-crystal-pixel-switching",
    "液晶像素怎么变暗",
    "lcdPixel",
    "pixel-twist",
    "pixel-compare",
    "screen",
  ],
  [
    "earbud-passive-noise-isolation",
    "耳塞为什么能隔音",
    "earIsolation",
    "earbud-seal",
    "earbud-compare",
    "headphones",
  ],
  [
    "center-of-mass-balancing",
    "尺子支点往哪移",
    "massBalance",
    "ruler-torque",
    "ruler-compare",
    "generic",
  ],
  [
    "induction-cooktop-eddy-current-heating",
    "电磁炉锅底发热",
    "inductionCooktop",
    "cooktop-field",
    "cooktop-compare",
    "pan",
  ],
  [
    "evaporative-cooling",
    "蒸发降温",
    "evaporation",
    "surface-escape",
    "evap-energy",
    "cup",
  ],
  [
    "door-handle-lever-arm",
    "门把手力臂",
    "leverArm",
    "door-arm",
    "door-force",
    "generic",
  ],
];
it.each(rows)(
  "专用能力与合法模式 %s",
  (conceptKey, title, kind, a, b, object) => {
    for (const mode of [a, b])
      expect(
        DiagramZ.safeParse({ kind, object, mode, message: "实际物理演示" })
          .success
      ).toBe(true);
    expect(() =>
      assertProductionReadiness({
        topics: [
          {
            conceptKey,
            title,
            scenes: [
              { stage: "explain", diagram: { kind, mode: a } },
              { stage: "compare", diagram: { kind, mode: b } },
            ],
          },
        ],
      })
    ).not.toThrow();
    for (const mode of ["toothbrush", "invented", undefined]) {
      expect(
        DiagramZ.safeParse({ kind, object, mode, message: "错误模式" }).success
      ).toBe(false);
      expect(() =>
        assertProductionReadiness({
          topics: [
            {
              conceptKey,
              title,
              scenes: [
                { stage: "explain", diagram: { kind, mode } },
                { stage: "compare", diagram: { kind, mode } },
              ],
            },
          ],
        })
      ).toThrow(/专用/);
    }
  }
);
