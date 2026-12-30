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

it("部分镜头引文错误时统计丢弃的引用，只保留可核实的原句", () => {
  const rejected: string[] = [];
  const row = item("旧伞", "image", "她撑着旧伞");
  row.appearances.push({ shot: "1/2", quote: "旧伞飞了" });
  const decisions = decideAssets(
    JSON.stringify({ items: [row] }),
    scriptShots(1, "△她撑着旧伞。\n△雨停了。"),
    rejected
  );
  expect(decisions[0].shots).toEqual(["1/1"]);
  expect(rejected).toHaveLength(1);
});

it("B-10 人物表识别别名和电话对白，换场后的屏幕、字幕和场记不误判为台词", () => {
  const shots = scriptShots(
    1,
    [
      "人物：母亲（别名：阿梅）、儿子",
      "阿梅（电话）：今天别回来。",
      "手机屏幕：转账失败",
      "字幕：三年后",
      "## 第二场：楼下",
      "预计时长：15秒",
      "主要道具：钥匙",
      "顾客：还有没有人？",
    ].join("\n")
  );
  expect(shots.filter((s) => s.speaker).map((s) => s.speaker)).toEqual([
    "阿梅",
    "顾客",
  ]);
  expect(shots[2].visible).toBe("手机屏幕：转账失败");
  expect(shots[3].visible).toBe("字幕：三年后");
});
