import { describe, expect, it } from "vitest";
import { shotWordingNotes } from "@/lib/shot-wording";

const notes = (text: string) => shotWordingNotes(text).join("\n");

describe("出片前的写法提醒", () => {
  it("比喻、定住和意外各提醒一条，同类合并", () => {
    const result = shotWordingNotes(
      "儿子脸沉下来，目光如刀。众人不动。老太太失手打翻碗。"
    );
    expect(result).toHaveLength(3);
    expect(result[0]).toContain("“脸沉下来”“目光如刀”");
    expect(result[1]).toContain("众人不动");
    expect(result[2]).toContain("失手");
  });

  it("台词里的比喻不提醒", () => {
    expect(notes("王秀兰用普通话说：“你仿佛变了个人，众人不动。”")).toBe("");
    expect(notes("王秀兰口型同步「空气凝固」")).toBe("");
  });

  it.each([
    "王秀兰低头看血压计，剪刀差",
    "剑眉青年打赌，没人动手",
    "固定机位，镜头不动，所有出镜人物闭口，无对白或旁白",
    "剩余时间停在最后一镜的状态。",
    "老太太坐在医院走廊，孩子靠着她",
    "惊慌，盯着门口，喉结动了一下",
  ])("正常写法不提醒：%s", (text) => {
    expect(notes(text)).toBe("");
  });

  it("刀和血单独提醒，普通题材词三类同时出现才提醒", () => {
    expect(notes("女人握着菜刀")).toContain("“菜刀”可能让平台拒收");
    expect(notes("孩子在医院里，父亲喝醉")).toContain("孩子");
  });

  it("词在台词里时说明台词不用改", () => {
    expect(notes("王建国说：“放下刀！”")).toContain("台词不用改");
    expect(notes("桌上有刀，王建国说：“走。”")).not.toContain("台词不用改");
  });

  it.each([
    ["两人隔着饭桌相对而坐", "桌子另一边"],
    ["王强的手机弹出一条新消息", "没有浮层"],
    ["她把手伸出二十厘米", "碰到哪里停住"],
  ])("试拍里不起作用的写法：%s", (text, tip) => {
    expect(notes(text)).toContain(tip);
  });

  it.each([
    "隔着桌子，李梅把碗推给王强",
    "手机屏幕亮起，显示一条新消息",
    "王强拿起手机放在桌上，转头看着李梅",
    "墙上挂着一幅三十厘米宽的照片",
  ])("相近的正常写法不提醒：%s", (text) => {
    expect(notes(text)).toBe("");
  });

  it("超过 20 秒且 6 镜以上才提醒后面的镜头会丢", () => {
    const clip = { shots: 6, seconds: 24, spoken: false };
    expect(shotWordingNotes("近景", clip)[0]).toContain("24 秒里有 6 镜");
    expect(shotWordingNotes("近景", { ...clip, shots: 5 })).toEqual([]);
    expect(shotWordingNotes("近景", { ...clip, seconds: 20 })).toEqual([]);
  });

  it("有台词且平均每镜不到 2 秒才提醒镜头太挤", () => {
    const clip = { shots: 4, seconds: 6, spoken: true };
    expect(shotWordingNotes("近景", clip)[0]).toContain("6 秒里有 4 镜");
    expect(shotWordingNotes("近景", { ...clip, spoken: false })).toEqual([]);
    expect(shotWordingNotes("近景", { ...clip, seconds: 8 })).toEqual([]);
  });
});
