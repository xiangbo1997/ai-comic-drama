import { describe, expect, it } from "vitest";
import { resolveCreationIntent } from "@/lib/creation-conversation";

describe("创作对话指令", () => {
  it.each([
    "按照整个流程生成全部都10集视频",
    "10集都做成片",
    "把第1到10集全部做成片",
    "第1到10集",
    "生成第 1 集至第 10 集的 MP4",
    "从第一集到第十集生成视频",
    "以修表师追查一封失踪的信为故事，创作十集短剧，从故事创作到全剧视频",
    "全流程生成１０集视频",
    "制作10集视频",
  ])("全剧只生成计划，集数不是单集序号 %s", (text) => {
    expect(resolveCreationIntent(text)).toEqual({
      command: "series",
      seriesAction: "plan",
      seriesCount: 10,
    });
  });

  it("全剧计划保留数量、预算和单集边界", () => {
    expect(resolveCreationIntent("规划全剧成片")).toEqual({
      command: "series",
      seriesAction: "plan",
    });
    expect(
      resolveCreationIntent("按照全流程生成八集视频，预算 900 积分")
    ).toEqual({
      command: "series",
      seriesAction: "plan",
      seriesCount: 8,
      budget: 900,
    });
    expect(resolveCreationIntent("生成第10集视频")).toMatchObject({
      command: "video",
      episode: 10,
    });
    expect(resolveCreationIntent("把第十集做成片")).toMatchObject({
      command: "export",
      episode: 10,
    });
    expect(resolveCreationIntent("第3到10集生成视频")).toBeUndefined();
    expect(resolveCreationIntent("第1集和第10集生成视频")).toBeUndefined();
    expect(resolveCreationIntent("第10集全部片段")).toMatchObject({
      command: "status",
      episode: 10,
    });
    expect(resolveCreationIntent("全流程")).toEqual({
      command: "series",
      seriesAction: "plan",
    });
    expect(resolveCreationIntent("规划全剧成片，每集一个 MP4。")).toEqual({
      command: "series",
      seriesAction: "plan",
    });
  });

  it("确认仅绑定服务端当前整剧计划，积分声明、否定、询问和新计划不授权", () => {
    const pending = {
      command: "series",
      seriesAction: "plan",
      seriesId: "plan-id",
      seriesCount: 10,
      budget: 800,
    } as const;
    const parse = (text: string) =>
      resolveCreationIntent(text, undefined, pending);
    expect(parse("确认全剧制作")).toEqual({
      ...pending,
      seriesAction: "confirm",
    });
    expect(parse("确认")).toBeUndefined();
    expect(
      resolveCreationIntent("确认全剧制作", undefined, {
        command: "series",
        seriesId: "no-budget",
      })
    ).toEqual({
      command: "series",
      seriesId: "no-budget",
      seriesAction: "confirm",
    });
    expect(parse("确认全剧制作 600 积分")).toEqual({
      ...pending,
      seriesAction: "confirm",
      budget: 600,
    });
    for (const text of [
      "继续",
      "可以",
      "预算 500 积分",
      "600积分",
      "10集",
      "不确认全剧制作",
      "确认全剧制作吗？",
      "确认 1.5 积分",
      "确认全剧制作 9 积分再加 1 积分",
    ]) {
      expect(parse(text)?.seriesAction).not.toBe("confirm");
    }
    expect(
      resolveCreationIntent("确认全剧制作", pending)?.seriesAction
    ).not.toBe("confirm");
    expect(
      resolveCreationIntent("确认全剧制作", undefined, {
        ...pending,
        seriesId: "",
      })?.seriesAction
    ).not.toBe("confirm");
    expect(parse("10集都做成片")).toEqual({
      command: "series",
      seriesAction: "plan",
      seriesCount: 10,
    });
    expect(parse("生成第10集视频")).toMatchObject({
      command: "video",
      episode: 10,
    });
  });

  it("查询和控制整剧不会误触单集或授权新计划", () => {
    for (const text of [
      "查看全剧制作进度",
      "10集视频都生成了吗",
      "全流程做成片要多少积分？",
      "全剧视频还剩几集",
      "能不能把10集都做成片",
    ]) {
      expect(resolveCreationIntent(text)).toMatchObject({
        command: "series",
        seriesAction: "status",
      });
    }
    for (const text of [
      "不要把10集做成片",
      "别生成全剧视频",
      "暂不继续全剧制作",
      "不要停止全剧制作",
    ]) {
      expect(resolveCreationIntent(text)).toBeUndefined();
    }
    expect(resolveCreationIntent("继续全剧制作")).toEqual({
      command: "series",
      seriesAction: "resume",
    });
    expect(resolveCreationIntent("停止全剧制作")).toEqual({
      command: "series",
      seriesAction: "stop",
    });
    expect(resolveCreationIntent("继续制作")).toEqual({ command: "retry" });
    expect(resolveCreationIntent("取消制作全剧视频")).toBeUndefined();
  });

  it("承接上一轮分镜动作，并在缺少集号时等待回答", () => {
    const first = resolveCreationIntent("第9集分镜");
    expect(first).toMatchObject({ command: "storyboard", episode: 9 });
    expect(resolveCreationIntent("10集", first)).toMatchObject({
      command: "storyboard",
      episode: 10,
    });
    expect(
      resolveCreationIntent("第5集", undefined, { command: "export" })
    ).toMatchObject({ command: "export", episode: 5 });
  });

  it("仅将当前待确认的预算用于该集，并保留用户更低的明确上限", () => {
    const pending = { command: "video", episode: 5, budget: 68 } as const;
    expect(resolveCreationIntent("确认", undefined, pending)).toEqual(pending);
    expect(resolveCreationIntent("预算 35 积分", undefined, pending)).toEqual({
      ...pending,
      budget: 35,
    });
    expect(
      resolveCreationIntent("确认", undefined, { command: "video" })
    ).toBeUndefined();
    expect(resolveCreationIntent("先别生成第5集视频")).toBeUndefined();
    expect(resolveCreationIntent("生成第5集、第6集视频")).toBeUndefined();
  });

  it("识别多位中文集号，将片段、剩余和粗剪查询保留为只读操作", () => {
    const clips = resolveCreationIntent("第十二集片段");
    expect(clips).toEqual({ command: "status", episode: 12, view: "segments" });
    expect(resolveCreationIntent("第十二集生成的片段")).toEqual(clips);
    expect(resolveCreationIntent("有没有生成第十二集视频")).toMatchObject({
      command: "status",
      episode: 12,
    });
    expect(resolveCreationIntent("还有什么没完成", clips)).toEqual({
      command: "status",
      episode: 12,
      view: "remaining",
    });
    expect(resolveCreationIntent("看看第十一集已经生成的剩余片段")).toEqual({
      command: "status",
      episode: 11,
      view: "remaining",
    });
    expect(resolveCreationIntent("第十一集粗剪")).toEqual({
      command: "status",
      episode: 11,
      view: "rough-cut",
    });
    expect(resolveCreationIntent("生成第十二集剩余视频")).toMatchObject({
      command: "video",
      episode: 12,
    });
  });
});
