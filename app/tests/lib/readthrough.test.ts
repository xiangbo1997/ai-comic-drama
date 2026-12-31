import { it, expect } from "vitest";
import { readthrough, readthroughChecks } from "@/lib/screenplay/readthrough";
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

it("独立审读去除括号动作、混排对白和附录，默剧不创建声音请求", () => {
  const mixed = [
    "1-1 内 日 厨房",
    "△她护着母亲。",
    "△她说：“先等一下。”",
    "阿青（把手缩回）：还给我！（转过脸）",
    "音效：摔门声。",
    "【分镜提示词】",
    "△附录动作",
    "旁白：附录声音",
  ].join("\n");
  const [visual, audio] = readthroughChecks(mixed, false);
  expect(visual.material).toContain("她护着母亲");
  expect(visual.material).not.toMatch(/先等一下|还给我|摔门声|附录/u);
  expect(audio.material).toContain("还给我");
  expect(audio.material).toContain("摔门声");
  expect(audio.material).not.toMatch(/护着母亲|把手缩回|转过脸|附录/u);
  expect(readthroughChecks(mixed, true)).toEqual([visual]);
});

it("长时间大哭特写提示换为可执行反应，真实对白、制作说明和短反应不误判", () => {
  const read = (line: string) =>
    readthrough("1-1 内 日 店铺\n" + line, 120).notes.join("");
  expect(read("△她大哭，特写持续15秒。")).toContain("克制");
  expect(read("△15秒的大哭特写。")).toContain("克制");
  expect(read("△她抱住母亲，只哭了2秒。")).not.toContain("克制");
  expect(read("小周：还得大哭特写15秒吗？")).not.toContain("克制");
  expect(read("制作注：15秒大哭特写")).not.toContain("克制");
});
it("口播独立计算动作和实际停顿，不把计划停顿重复计入", () => {
  const notes = readthrough(
    "1-1 内 日 老店\n△她停顿。\n阿春：你把门打开。",
    4,
    false,
    2.5
  ).notes;
  expect(notes.join("")).toContain("超时");
});
