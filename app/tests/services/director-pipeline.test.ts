import { describe, expect, it } from "vitest";
import {
  orchestrate,
  consult,
  type DirectorFacts,
} from "@/services/director-pipeline";
import {
  createDirectorRequest,
  createDirectorSession,
  finishDirectorSession,
} from "@/lib/director";

const base: DirectorFacts = {
  scope: "project",
  scopeId: "p",
  title: "钟楼",
  message: "下一步怎么做",
  style: "水墨",
  aspect: "9:16",
};
describe("专业导演编排", () => {
  it("13 个阶段按依赖运行，缺少稿件时不虚报完成", () => {
    const report = orchestrate(base);
    expect(report.stages.map((s) => s.id)).toEqual(
      Array.from({ length: 13 }, (_, i) => "G" + i)
    );
    expect(
      report.stages.every((s, i) =>
        s.dependsOn.every((k) => report.stages.findIndex((t) => t.id === k) < i)
      )
    ).toBe(true);
    expect(report.next).toBe("G0");
    expect(report.stages.at(-1)?.state).not.toBe("ready");
  });
  it("只把带真实视频回执的镜头算作完成，沿轴线和对白估时给出镜号", () => {
    const shot = {
      order: 1,
      locationKey: "车厢",
      duration: 2,
      dialogue: "终于赶上了最后一班回家的列车。",
      screenSide: { 林: "left" },
      shotType: "特写",
      videoUrl: null,
      videoStatus: "COMPLETED",
    };
    const report = orchestrate({
      ...base,
      message: "审一下镜头轴线",
      scenes: [shot, { ...shot, order: 2, screenSide: { 林: "right" } }],
    });
    expect(report.focus).toBe("G8");
    expect(report.stages[8].detail).toContain("第2镜");
    expect(report.stages[8].detail).toContain("对白");
    expect(report.stages[11].state).not.toBe("ready");
    expect(
      consult(report, "G8").evidence.some((k) => k.scope === "scene")
    ).toBe(true);
  });
  it("同范围冲突按权威排序，用户偏好不篡改设定", () => {
    const report = orchestrate({
      ...base,
      memory: { version: 3, content: "画风：写实\n节奏：快\n节奏：慢" },
    });
    expect(report.conflicts.join(" ")).toContain("画风");
    expect(report.knowledge.find((k) => k.value === "快")?.status).toBe(
      "superseded"
    );
    expect(report.knowledge.find((k) => k.value === "慢")).toMatchObject({
      source: "user",
      revisionId: "3",
      status: "active",
    });
    expect(
      report.knowledge.some((k) => k.value === "水墨" && k.status === "active")
    ).toBe(true);
  });
  it("未知结果优先核对，不能生成或重试", () => {
    const report = orchestrate({
      ...base,
      execution: {
        id: "task",
        status: "paused",
        unknown: true,
        blocked: [],
        credits: 80,
      },
    });
    expect(report.next).toBe("G11");
    expect(report.stages[11].state).toBe("unknown");
    expect(report.stages[11].detail).toContain("核对");
    expect(report.action).toBeUndefined();
  });
  it("核对较长创作输入和失败回执不会让队列卡在处理中", () => {
    const session = createDirectorSession(
      createDirectorRequest({
        requestId: "op",
        content: "重写剧本" + "香".repeat(5900) + "预算20000积分",
        scope: { type: "project", id: "p" },
      })
    );
    expect(
      finishDirectorSession(session, { error: "重试".repeat(800) }).plan.status
    ).toBe("failed");
  });
});

it("同一部作品中系列偏好与当前集画风冲突时保留来源，限制重复证据", () => {
  const report = orchestrate({
    ...base,
    seriesId: "s",
    memory: { id: "m", version: 1, content: "画风：写实\n画风：写实" },
  });
  expect(report.conflicts).toHaveLength(1);
  expect(report.knowledge.filter((k) => k.sourceId === "m")).toMatchObject([
    { status: "superseded", scope: "series" },
  ]);
});
it("等待核对的镜头、资产和交付要使用实际专业步骤，展示引用槽位与检查回执", () => {
  const report = orchestrate({
    ...base,
    episode: 2,
    message: "第2集审片",
    series: {
      id: "series",
      status: "blocked",
      total: 2,
      completed: 1,
      credits: 200,
      episodes: [
        {
          episode: 2,
          status: "待核对",
          stage: "delivery",
          parked: true,
          checked: 1,
          sceneCount: 2,
          warnings: ["黑屏"],
          shots: [
            {
              order: 3,
              status: "failed",
              source: "references",
              references: [{ slot: 2, kind: "prop", name: "铜表" }],
            },
          ],
        },
      ],
    },
  });
  expect(report.stages[12].state).toBe("blocked");
  expect(
    consult(report, "G12").evidence.some((k) => k.value.includes("黑屏"))
  ).toBe(true);
  expect(
    consult(report, "G9").evidence.some((k) => k.value.includes("铜表"))
  ).toBe(true);
  expect(
    report.knowledge.some((k) => k.gate === "G11" && k.value.includes("失败"))
  ).toBe(true);
});
it("来源失效跨过空缺环节传播，不能把旧报价当成待确认计划", () => {
  const report = orchestrate({
    ...base,
    sourceRevision: "old",
    execution: {
      id: "e",
      status: "planned",
      blocked: [],
      unknown: false,
      credits: 30,
    },
  });
  expect(report.stages[10].state).toBe("stale");
  expect(report.next).toBe("G7");
});
