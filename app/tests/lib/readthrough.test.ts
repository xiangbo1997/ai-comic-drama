import { it, expect } from "vitest";
import { readthrough } from "@/lib/screenplay/readthrough";
const text =
  "1-1 内 日 厨房\n人物：李青\n△她护住钥匙。\n李青：你等等。\n李青：那是我的。\n李青：先把门打开。\n李青：钥匙给我！\n音效：门响";
it("画面与声音各自保留原句，不把道具和人物表计入口播", () => {
  const review = readthrough(text, 3);
  expect(review.pictures).toContain("护住钥匙");
  expect(review.pictures).not.toContain("你等等");
  expect(review.sound).toContain("门响");
  expect(review.sound).not.toContain("护住钥匙");
  expect(review.sound).not.toContain("人物：");
  expect(review.notes.join("")).toMatch(/连续说了四句.*超时/u);
  expect(readthrough(text, 3, true)).toMatchObject({ sound: "", count: 0 });
});
