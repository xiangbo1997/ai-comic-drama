import { describe, expect, it } from "vitest";
import { referenceQueryAt } from "@/lib/storyboard-reference-query";

describe("storyboard inline references", () => {
  it("finds the active mention at the caret in Chinese script", () => {
    const script = "林秀兰拿起@股权，然后离开。";
    expect(referenceQueryAt(script, script.indexOf("，"))).toEqual({
      start: 5,
      query: "股权",
    });
  });

  it("accepts a full-width mention and closes past punctuation", () => {
    expect(referenceQueryAt("场景＠酒店", 5)?.query).toBe("酒店");
    expect(referenceQueryAt("场景＠酒店。", 6)).toBeNull();
  });

  it("supports an empty lookup and leaves other text intact", () => {
    expect(referenceQueryAt("@台词", 1)).toEqual({ start: 0, query: "" });
    expect(referenceQueryAt("台词", 2)).toBeNull();
  });
});
