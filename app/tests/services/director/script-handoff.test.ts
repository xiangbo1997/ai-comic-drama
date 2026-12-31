import { beforeEach, expect, it, vi } from "vitest";
import { defaultWritingSettings } from "@/lib/screenplay/contracts";
import type {
  WritingArtifactSnapshot,
  WritingSnapshot,
} from "@/lib/screenplay/types";
import { readHandoffReport } from "@/services/director/script-handoff";
import {
  deliverWritingReport,
  readFinishedScript,
} from "@/services/director/writing-report";

const mocks = vi.hoisted(() => ({
  query: vi.fn(),
  claim: vi.fn(),
  save: vi.fn(),
  generate: vi.fn(),
  draft: vi.fn(),
}));
vi.mock("@/lib/prisma", () => ({
  prisma: {
    $queryRaw: mocks.query,
    writingWorkspace: { findFirst: async () => ({ id: "workspace" }) },
    $transaction: (operate: (db: unknown) => unknown) =>
      operate({
        $queryRaw: mocks.claim,
        $executeRaw: async () => 1,
        generationTask: { create: mocks.save },
      }),
  },
}));
vi.mock("@/services/screenplay/store", () => ({
  readWritingWorkspace: mocks.draft,
}));
vi.mock("@/services/ai", () => ({ chatCompletion: mocks.generate }));
vi.mock("@/lib/ai-config", () => ({
  getUserLLMConfig: async () => ({ model: "test" }),
}));
vi.mock("@/lib/creation-agent-toggle", () => ({
  creationAgentEnabled: () => true,
}));

function artifact(
  kind: "plan" | "script",
  unitKey: string,
  text: string
): WritingArtifactSnapshot {
  const contentHash = "hash-" + unitKey;
  return {
    id: unitKey,
    kind,
    unitKey,
    text,
    version: 1,
    revisionId: "revision-" + unitKey,
    contentHash,
    dependenciesHash: "dep",
    content: {},
    projectionStatus: "current",
    confirmed: false,
    locked: false,
    stale: false,
    review: {
      id: "review-" + unitKey,
      status: "pass",
      contentHash,
      dependenciesHash: "dep",
      readManifest: [],
      createdAt: "",
      model: "test",
      summary: "通过",
      dimensions: [],
      issues: [],
    },
  };
}
const first = "她递出手表。";
const second = "我一直等着你。";
const note = {
  highlights: [{ scene: 1, quote: first, reason: "用交接开场。" }],
  weak: {
    scene: 2,
    quote: second,
    problem: "表态太快。",
    fix: "开口前先停半拍。",
  },
};
const label = "最该读第1集第1场，「她递出手表。」。用交接开场。";
const text =
  "全剧 2 集已写完并通过终审。\n" +
  label +
  "\n最弱的一处在第2集第1场，「我一直等着你。」。表态太快。 建议开口前先停半拍。";
function snapshot(): WritingSnapshot {
  const plan = artifact("plan", "global", "钟表店");
  const scripts = [
    artifact("script", "e1", "1-1 内 日 店堂\n△" + first),
    artifact("script", "episode-2", "2-1 内 日 门前\n妹妹：" + second),
  ];
  return {
    id: "workspace",
    title: "旧表",
    version: 7,
    status: "completed",
    budgetLimit: 15,
    budgetUsed: 10,
    activeJob: null,
    settings: {
      ...defaultWritingSettings(),
      specification: {
        medium: "short_drama",
        episodeCount: 2,
        targetEpisodeSeconds: 90,
      },
    },
    runMode: "auto",
    error: null,
    jobs: [],
    references: [],
    updatedAt: "",
    units: scripts.map((a, i) => ({
      id: a.id,
      key: a.unitKey,
      title: "",
      summary: "",
      order: i + 1,
      unitType: "episode",
      parentKey: null,
    })),
    artifacts: [plan, ...scripts],
    finalReview: {
      ...plan.review!,
      id: "final",
      action: "final_review",
      readManifest: scripts.map((a) => ({
        id: a.revisionId,
        hash: a.contentHash,
        scope: "full",
      })),
    },
  };
}
const eventId = "b8e15000-ec67-41b2-bf18-d568b09a79fd";
const requestId = "director-wake:" + eventId;
const row = { eventId, requestId, text, handoff: null, deliveredRequest: null };
const read = (draft = snapshot()) =>
  readHandoffReport("author", "run", "thread", "session", draft);
beforeEach(() => vi.resetAllMocks());

it("旧回执按真实集号定位，查询绑定账号、会话、作品、审查事件与版本，读取不调用模型", async () => {
  mocks.query.mockResolvedValue([row]);
  expect(await read()).toEqual({
    requestId,
    text,
    highlights: [label],
    advice: { ...note.weak, scene: 1, episode: 2 },
  });
  const [sql, ...values] = mocks.query.mock.calls[0];
  const query = sql.join("?");
  for (const field of [
    "DirectorEvent",
    "DirectorRun",
    "WritingJob",
    "writing_result",
    "sessionId",
    "thread",
    "requestId",
    "runId",
    "workspaceId",
    "version",
  ])
    expect(query).toContain(field);
  expect(values).toEqual(
    expect.arrayContaining([
      "author",
      "run",
      "thread",
      "session",
      "workspace",
      "7",
      "creation_director_report",
    ])
  );
  expect(mocks.generate).not.toHaveBeenCalled();
});

it("过时、未通过、错误场次、原句不实、普通消息、投递不一致或待重试都不能恢复", async () => {
  for (const change of [
    { requestId: "turn" },
    { requestId: requestId + ":pending" },
    { deliveredRequest: "different" },
    { text: text.replace("第2集", "第1集") },
    { text: text.replace(second, "你回来了。") },
    { text: text.replace(" 建议", "") },
    { text: "请按这条意见修改。" + text },
    { text: text.replace("2 集", "1 集") },
    { handoff: { version: 5 } },
  ]) {
    mocks.query.mockResolvedValueOnce([{ ...row, ...change }]);
    expect(await read()).toBeUndefined();
  }
  const stale = snapshot();
  stale.artifacts[1].stale = true;
  expect(await read(stale)).toBeUndefined();
  const unreviewed = snapshot();
  unreviewed.finalReview!.status = "unknown";
  expect(await read(unreviewed)).toBeUndefined();
  const noEvent = snapshot();
  mocks.query.mockResolvedValueOnce([]);
  expect(await read(noEvent)).toBeUndefined();
  expect(mocks.generate).not.toHaveBeenCalled();
});

it("旧会话重读只认事件自带的完整请求号，拒绝歧义引文和混入制作注的定位", async () => {
  const cycle = "a501c999-ea73-4b10-8f4c-494c58d92a7d";
  mocks.query.mockResolvedValue([{ ...row, requestId: requestId + cycle }]);
  const draft = snapshot();
  expect(
    await readHandoffReport("author", "run", "thread", undefined, draft)
  ).toMatchObject({
    requestId: requestId + cycle,
    advice: { episode: 2, scene: 1 },
  });
  const script = draft.artifacts[2];
  script.text += "\n姐姐：" + second;
  expect(await read(draft)).toBeUndefined();
  script.text = "2-1 内 日 门前\n制作注：" + second;
  expect(await read(draft)).toBeUndefined();
  script.text = "2-1 内 日 门前\n妹妹：" + second;
  draft.units[1].order = 1;
  expect(await read(draft)).toBeUndefined();
  expect(mocks.generate).not.toHaveBeenCalled();
});

it("新投递存结构化场次和版本，兼容原读稿导出，过期结构禁止回退到文字", async () => {
  const draft = snapshot();
  mocks.draft.mockResolvedValue(draft);
  mocks.generate.mockResolvedValue(JSON.stringify(note));
  expect(await readFinishedScript("author", draft)).toBe(text);
  mocks.claim.mockResolvedValue([
    {
      id: eventId,
      userId: "author",
      creationId: "run",
      message: "通过",
      result: {
        workspaceId: draft.id,
        version: draft.version,
        thread: "thread",
        sessionId: "session",
        status: "completed",
      },
      nextSteps: {},
    },
  ]);
  expect(await deliverWritingReport()).toBe(true);
  const { data } = mocks.save.mock.calls[0][0];
  expect(data.input.requestId).toBe(requestId);
  const { handoff, receipt } = data.output;
  expect(receipt.text).toBe(text);
  expect(handoff).toMatchObject({
    workspaceId: draft.id,
    version: draft.version,
    finalReviewId: "final",
    advice: { episode: 2, scene: 1 },
  });
  mocks.query.mockResolvedValue([
    { ...row, handoff, deliveredRequest: requestId },
  ]);
  expect((await read())?.advice).toEqual({
    ...note.weak,
    episode: 2,
    scene: 1,
  });
  draft.finalReview!.id = "new-final";
  expect(await read(draft)).toBeUndefined();
  expect(mocks.generate).toHaveBeenCalledTimes(2);
});

it("没有可靠的薄弱场次允许读稿只给亮点", async () => {
  mocks.generate.mockResolvedValue(
    JSON.stringify({ highlights: note.highlights, weak: null })
  );
  expect(await readFinishedScript("author", snapshot())).toBe(
    "全剧 2 集已写完并通过终审。\n" + label
  );
  expect(mocks.generate).toHaveBeenCalledTimes(1);
});
