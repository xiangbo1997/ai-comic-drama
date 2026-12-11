import { describe, expect, it } from "vitest";
import { DiagramZ } from "../../scripts/science-daily/contracts";
import { NEW_MECHANISM_MODES } from "../../scripts/science-daily/mechanism-modes";
import { assertProductionReadiness } from "../../scripts/science-daily/production-readiness";
const cases = [
  ["heatRecovery", "ventilation-heat-recovery", "新风回收热量"],
  ["floorStorage", "underfloor-heating-thermal-inertia", "地暖停热后的余温"],
  ["magneticHysteresis", "magnetic-hysteresis-heating", "电磁炉反复磁化发热"],
] as const;
describe("今日专用机制不能退化为旧卡片", () => {
  for (const [kind, conceptKey, title] of cases) {
    it(kind + "全部实际模式可解析，跨机制模式被拒", () => {
      for (const mode of NEW_MECHANISM_MODES[kind])
        expect(
          DiagramZ.safeParse({
            kind,
            object: "generic",
            mode,
            message: "定性原理",
          }).success
        ).toBe(true);
      expect(
        DiagramZ.safeParse({
          kind,
          object: "generic",
          mode: "mask-band",
          message: "定性原理",
        }).success
      ).toBe(false);
      const make = (diagram: object, key = conceptKey) => ({
        topics: [
          {
            conceptKey: key,
            title,
            scenes: [
              { stage: "explain", diagram },
              { stage: "compare", diagram },
            ],
          },
        ],
      });
      expect(() =>
        assertProductionReadiness(
          make({ kind, mode: NEW_MECHANISM_MODES[kind][2] })
        )
      ).not.toThrow();
      for (const diagram of [
        { kind: "compare" },
        { kind },
        { kind, mode: "invented" },
      ])
        expect(() => assertProductionReadiness(make(diagram))).toThrow(/专用/);
      expect(() =>
        assertProductionReadiness(
          make({ kind: "layers" }, "renamed-topic" as typeof conceptKey)
        )
      ).toThrow(/专用/);
    });
  }
});
