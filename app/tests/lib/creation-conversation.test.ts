import { describe, expect, it } from "vitest";
import {
  isAssetExtractionPlanRequest,
  isAssetImageGenerationRequest,
  isScreenplayWorkspaceRequest,
  screenplayStageRequest,
  resolveCreationIntent,
} from "@/lib/creation-conversation";

describe("创作对话指令", () => {
  it("剧本入口交给正式剧本工作区，视频目标仍走制作解析", () => {
    expect(isScreenplayWorkspaceRequest("只写第一集剧本")).toBe(true);
    expect(resolveCreationIntent("只写第一集剧本")).toEqual({
      command: "screenplay",
    });
    expect(isScreenplayWorkspaceRequest("完整剧本")).toBe(true);
    expect(isScreenplayWorkspaceRequest("把第一集做成视频")).toBe(false);
  });

  it("剧本阶段导航只定位正式工作区，不重新创建作品", () => {
    expect(screenplayStageRequest("打开骨架与人物")).toBe("skeleton");
    expect(resolveCreationIntent("打开骨架与人物")).toEqual({
      command: "screenplay",
      screenplayStage: "skeleton",
    });
    expect(resolveCreationIntent("审阅与下载")).toEqual({
      command: "screenplay",
      screenplayStage: "review",
    });
  });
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

  it("识别重新创作剧本，并把询问保持为只读状态查询", () => {
    expect(resolveCreationIntent("重新创作剧本")).toEqual({
      command: "rewrite_script",
    });
    expect(resolveCreationIntent("重新生成一下剧本吧")).toEqual({
      command: "rewrite_script",
    });
    expect(resolveCreationIntent("第3集重新创作剧本")).toEqual({
      command: "rewrite_script",
      episode: 3,
    });
    expect(resolveCreationIntent("剧本在重新生成吗")).toEqual({
      command: "status",
    });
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

describe("主创作 Agent 接单与追问", () => {
  it.each([
    "制作一部两集悬疑漫剧，修表师发现失踪的信，每集一分钟",
    "制作一部两集漫剧，讲述修表师创业失败后的生活",
    "从创意到交付都由你负责，主角是一名修表师，共两集",
    "让主 Agent 自主完成整个漫剧制作，故事讲修表师找信，共2集",
    "帮我把修表师找信的故事做成两集漫剧",
    "请全程自动制作两集，最后给我 MP4",
    "把修表师的故事做成短剧，一共２集，最终交付成片",
  ])("识别自然语言整剧任务，先核价 %s", (message) => {
    expect(resolveCreationIntent(message)).toEqual({
      command: "series",
      seriesAction: "plan",
      seriesCount: 2,
    });
  });

  it.each([
    "生成第2集视频失败了，怎么回事",
    "导出第2集要多久",
    "第2集分镜为什么没通过",
    "帮我看看第2集分镜",
    "生成第2集视频需要多少积分",
    "第2集视频生成出错了",
    "怎么解决第2集导出卡住的问题",
  ])("进度和排障只读取相应项目 %s", (message) => {
    expect(resolveCreationIntent(message)).toMatchObject({
      command: "status",
      episode: 2,
    });
  });

  it.each([
    "我想讨论一下做一部三集漫剧的方案",
    "我不想生成第1集视频",
    "先不要导出第一集",
    "别制作第2集视频了",
    "暂时不用生成资产主图",
    "先别制作一部漫剧",
    "先不要做全剧成片",
    "确认全剧制作 8 积分吗",
    "第2集分镜第1镜的画面改成清晨可以吗？",
  ])("不因提及动作误发制作指令 %s", (message) => {
    const intent = resolveCreationIntent(message);
    expect(
      !intent || intent.command === "status" || intent.seriesAction === "status"
    ).toBe(true);
  });

  it("询问单集制作进度可承接上一轮，但更换集号不能沿用先前集的积分授权", () => {
    const last = { command: "video" as const, episode: 2, budget: 32 };
    expect(resolveCreationIntent("为什么卡住了", last)).toEqual({
      command: "status",
      episode: 2,
    });
    expect(resolveCreationIntent("第3集", last, last)).toEqual({
      command: "video",
      episode: 3,
    });
    expect(resolveCreationIntent("第2集", last, last)?.budget).toBeUndefined();
    expect(resolveCreationIntent("确认", last, last)).toEqual(last);
    for (const amount of ["1.5积分", "1,500积分", "5积分或15积分", "-15积分"])
      expect(
        resolveCreationIntent("生成第2集视频，预算" + amount)?.budget
      ).toBeUndefined();
  });

  it("区分只读资产提取方案和收费生图动作", () => {
    expect(isAssetExtractionPlanRequest("资产提取 Agent 分析一下")).toBe(true);
    expect(isAssetExtractionPlanRequest("哪些资产值得提取？")).toBe(true);
    expect(isAssetExtractionPlanRequest("先提取关键资产")).toBe(true);
    expect(isAssetExtractionPlanRequest("生成角色主图")).toBe(false);
    expect(isAssetImageGenerationRequest("生成已选资产图")).toBe(true);
    expect(resolveCreationIntent("资产出图")).toEqual({
      command: "assets",
    });
  });
});
