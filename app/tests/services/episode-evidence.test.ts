import { expect, it } from "vitest";
import {
  decideAssets,
  assetMessages,
  scriptShots,
} from "@/services/assets/episode-evidence";
const item = (
  name: string,
  method: string,
  quote: string,
  shot = "1/1",
  reason = "展示内容改变了判断"
) => ({ name, kind: "prop", method, reason, appearances: [{ shot, quote }] });
function decide(text: string, items: unknown[]) {
  const shots = scriptShots(1, text);
  expect(JSON.stringify(assetMessages({ text, shots }))).toContain(
    text.split("\n")[0]
  );
  return decideAssets(JSON.stringify({ items }), shots);
}
it("相同物件按剧情给不同处理，屏显不等于出图", () => {
  const incidental = "△他拿着手机走过。",
    key = "△她亮出手机，屏幕上写着转账失败。";
  expect(
    decide(incidental, [item("手机", "describe", incidental)])[0]
  ).toMatchObject({ method: "describe", selected: false });
  expect(decide(key, [item("手机", "overlay", key)])[0]).toMatchObject({
    method: "overlay",
    selected: true,
  });
});
it("旧伞两条因果原句至少待核，伪造或错镜、对白提及不能出图", () => {
  const text = "△他撑着旧伞。\n△她凭旧伞认出母亲。\n他：还有行李呢。";
  const result = decide(text, [
    {
      ...item("旧伞", "check", "他撑着旧伞"),
      appearances: [
        { shot: "1/1", quote: "他撑着旧伞" },
        { shot: "1/2", quote: "凭旧伞认出母亲" },
      ],
    },
    item("行李", "image", "还有行李", "1/3"),
    item("旧伞", "image", "认出母亲", "1/1"),
    item("金表", "image", "金表消失了"),
  ]);
  expect(result.filter((i) => i.method === "image")).toHaveLength(0);
  expect(result.find((i) => i.name === "旧伞")).toMatchObject({
    method: "check",
    shots: ["1/1", "1/2"],
  });
});
