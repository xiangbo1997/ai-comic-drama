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

it.each([
  "△公告占满屏幕：“明天停诊”。她指着屏上的“停诊”两字，把号牌收回口袋。",
  "△旧申请单在桌上摊开，姓名栏下方露出「张晓」两个字。",
  '△他把门牌翻到"休息"一面，拉上卷帘门。',
  "画面：摊开字条，纸上写着『月底结清』。她收回了钥匙。",
  "△屏幕显示：“妈妈说：明天来。”她按灭手机。",
  "△画面切到新闻频道：“今晚大雨”。",
])("画面逐字保留道具文字及后续动作，默剧也保留 %s", (line) => {
  const body = "1-1 内 日 店铺\n" + line;
  for (const silent of [false, true]) {
    const tracks = readthrough(body, 90, silent);
    expect(tracks.pictures).toContain(line);
    expect(tracks.sound).toBe("");
    expect(tracks.count).toBe(0);
  }
});
it("混排行保留屏显和后续动作，隔离引号中的对白", () => {
  const body =
    '1-1 内 日 店铺\n△屏幕显示“请取号”。她低声说：“不要走。”随后收起手机。\n△他喊道：「站住！」\n△她问"还要等吗？"';
  const [pictures, sound] = readthroughChecks(body, false);
  expect(pictures.material).toContain("屏幕显示“请取号”。");
  expect(pictures.material).toContain("随后收起手机。");
  expect(pictures.material).not.toMatch(/不要走|站住|还要等吗/);
  expect(sound.material).not.toMatch(/请取号|收起手机/);
});

it("发声提示和省略了说话动词的冒号对白都不混进画面", () => {
  const line =
    "1-1 内 日 车站\n△她喊了一声“等等！”手里的包掉在地上。\n△他转向司机：“能停下吗？”\n△她说：别动。";
  const { pictures } = readthrough(line, 90);
  expect(pictures).toContain("手里的包掉在地上。");
  expect(pictures).not.toMatch(/等等|能停下吗|别动/u);
});
