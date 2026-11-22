import { describe, expect, it } from "vitest";
import { IMPACT_KEYFRAMES_CSS } from "@/components/preview-impact-css";

describe("image pan crop bounds", () => {
  it("moves picture content opposite to the FFmpeg crop window for each camera direction", () => {
    for (const [name, startSign, endSign] of [
      ["kenBurnsPanLeft", -1, 1],
      ["kenBurnsPanRight", 1, -1],
    ] as const) {
      const keyframes = IMPACT_KEYFRAMES_CSS.split(
        `@keyframes ${name} {`
      )[1].split("@keyframes")[0];
      const positions = [
        ...keyframes.matchAll(/translateX\((-?[\d.]+)%\)/g),
      ].map((match) => Number(match[1]));
      expect(positions).toHaveLength(2);
      expect(Math.sign(positions[0])).toBe(startSign);
      expect(Math.sign(positions[1])).toBe(endSign);
    }
  });
  it("keeps both pan endpoints within the enlarged image margins", () => {
    const expressions = [
      ...IMPACT_KEYFRAMES_CSS.matchAll(
        /scale\(([\d.]+)\) translateX\((-?[\d.]+)%\)/g
      ),
    ];
    expect(expressions).toHaveLength(4);
    for (const [, scaleValue, translateValue] of expressions) {
      const scale = Number(scaleValue);
      const translation = Math.abs((Number(translateValue) / 100) * scale);
      expect(translation).toBeLessThanOrEqual((scale - 1) / 2 + 1e-10);
    }
  });
});
