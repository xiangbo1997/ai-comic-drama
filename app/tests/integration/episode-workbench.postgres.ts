import { randomUUID } from "node:crypto";
import { NextRequest } from "next/server";
import { afterAll, expect, it, vi } from "vitest";
import { POST } from "@/app/api/timed-storyboard/route";
import { prisma } from "@/lib/prisma";
import {
  buildTimedEpisode,
  emptyTimedDocument,
  parseBoardTable,
  parseTraditionalScript,
  type TimedDocument,
} from "@/lib/timed-storyboard";
import { defaultWritingSettings } from "@/lib/screenplay/contracts";
import { COMEDY_WRITING_AGENT } from "@/lib/screenplay/writing-agents";
import { workAgentGuidance } from "@/services/screenplay/skill-selection";
import { openEpisodeWorkbench } from "@/services/episode-workbench";
import * as boardStore from "@/services/video-board-store";

const stub = vi.hoisted(() => ({ owner: "", complete: vi.fn() }));
vi.mock("@/lib/auth", () => ({
  auth: async () => ({ user: { id: stub.owner } }),
}));
vi.mock("@/services/ai", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/services/ai")>()),
  chatCompletion: stub.complete,
}));
afterAll(() => prisma.$disconnect());

async function createOwner() {
  return (
    await prisma.user.create({
      data: { email: `episode-${randomUUID()}@test.invalid` },
    })
  ).id;
}

function localDraft() {
  const source =
    "第1集\n1-1 内 日 客厅\n△茶杯落地。\n第2集\n2-1 内 夜 车库\n△林昭打开车门。\n林昭：坐稳了。\n2-2 外 夜 巷口\n△车灯亮起。";
  const options = { ...emptyTimedDocument.options, aspect: "16:9" as const };
  return {
    ...emptyTimedDocument,
    options,
    source,
    boards: parseTraditionalScript(source).episodes.map((episode) =>
      buildTimedEpisode(episode, options)
    ),
  };
}
async function archive(
  userId: string,
  scope: string,
  document: TimedDocument,
  version = 1
) {
  return prisma.timedStoryboardRevision.create({
    data: {
      userId,
      scope,
      version,
      document: JSON.parse(JSON.stringify(document)),
    },
  });
}
const request = { expectedVersion: 1, episodeId: "2" };

it("从当前分镜进入制作无需调用模型，拒绝历史版和客户端指定项目", async () => {
  stub.owner = await createOwner();
  const post = (body: object, query = "") =>
    POST(
      new NextRequest(
        "http://localhost/api/timed-storyboard?board=production" + query,
        {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify(body),
        }
      )
    );
  const saved = await post({
    action: "save",
    expectedVersion: 0,
    document: localDraft(),
  });
  expect(saved.status).toBe(200);
  const prepare = { action: "prepare-video-board", ...request };
  expect((await post(prepare, "&version=1")).status).toBe(409);
  expect((await post({ ...prepare, projectId: "other" })).status).toBe(400);
  expect(await prisma.project.count({ where: { userId: stub.owner } })).toBe(0);
  const response = await post(prepare);
  const data = await response.json();
  expect(response.status, JSON.stringify(data)).toBe(200);
  expect(data).toMatchObject({
    projectId: expect.stringMatching(/^video-generation-episode-/),
    href: `/video-generation/${data.projectId}`,
    reused: false,
  });
  expect(stub.complete).not.toHaveBeenCalled();
});

it("同一版同一集并发进入只建一个项目，保留手动修改与来源，其他集和新版分开", async () => {
  const user = await createOwner();
  const scope = `standalone:${randomUUID()}`;
  const document = { ...localDraft(), filename: "追光.第二季.md" };
  const revision = await archive(user, scope, document);
  const opens = await Promise.all([
    openEpisodeWorkbench(user, scope, request),
    openEpisodeWorkbench(user, scope, request),
  ]);
  const { projectId } = opens[0];
  expect(projectId).toMatch(/^video-generation-episode-[0-9a-f-]{36}$/);
  expect(opens[1].projectId).toBe(projectId);
  expect(opens[1].href).toBe(`/video-generation/${projectId}`);
  expect(opens.map((entry) => entry.reused).sort()).toEqual([false, true]);
  expect(await prisma.project.count({ where: { userId: user } })).toBe(1);
  const board = await boardStore.readVideoBoardWorkspace(user, projectId);
  expect(board.version).toBe(1);
  expect(board.document.name).toBe("追光.第二季 · 第2集 · 分镜 v1");
  expect(board.document.cards).toHaveLength(2);
  expect(board.document.cards[0].aspectRatio).toBe("16:9");
  expect(board.document.cards[0].prompt).toContain("林昭：坐稳了。");
  expect(board.document.cards[0].prompt).not.toContain("茶杯");
  expect(board.document.cards[1].prompt).toContain("车灯亮起");
  expect(board.document.cards[0].sourceSceneIds).toEqual([]);
  const rows = await prisma.$queryRaw<
    Array<{ receipt: Record<string, unknown> }>
  >`
    SELECT receipt FROM "VideoBoardOperation" WHERE "boardId"=${projectId} AND "userId"=${user} AND action='timed-import'
  `;
  expect(rows).toHaveLength(1);
  expect(rows[0].receipt).toMatchObject({
    scope,
    version: 1,
    episodeId: "2",
    revisionId: revision.id,
    warnings: expect.any(Array),
    href: `/storyboards?board=${scope.split(":")[1]}&episodeId=2&version=1`,
  });
  board.document.cards[0].prompt = "人工新版本";
  await boardStore.saveVideoBoardWorkspace(user, projectId, {
    operationId: randomUUID(),
    expectedVersion: board.version,
    document: board.document,
  });
  expect((await openEpisodeWorkbench(user, scope, request)).reused).toBe(true);
  const retained = await boardStore.readVideoBoardWorkspace(user, projectId);
  expect(retained.version).toBe(2);
  expect(retained.document.cards[0].prompt).toBe("人工新版本");
  const otherEpisode = await openEpisodeWorkbench(user, scope, {
    ...request,
    episodeId: "1",
  });
  expect(otherEpisode.projectId).not.toBe(projectId);
  await archive(user, scope, document, 2);
  await expect(
    openEpisodeWorkbench(user, scope, request)
  ).rejects.toMatchObject({ status: 409 });
  const next = await openEpisodeWorkbench(user, scope, {
    ...request,
    expectedVersion: 2,
  });
  expect(next.projectId).not.toBe(projectId);
  expect(await prisma.project.count({ where: { userId: user } })).toBe(3);
});
it("从视频项目找到剧本选的类型，没有剧本或别人的作品不给", async () => {
  const user = await createOwner();
  const scope = `standalone:${randomUUID()}`;
  const document = { ...localDraft(), filename: "追光.第二季.md" };
  await archive(user, scope, document);
  const other = await createOwner();
  const { projectId } = await openEpisodeWorkbench(user, scope, request);
  const guide = (owner = user) => workAgentGuidance(owner, { projectId });
  expect(await guide()).toBe("");
  const work = await prisma.writingWorkspace.create({
    data: {
      userId: user,
      operationId: randomUUID(),
      title: "搞笑剧",
      settings: JSON.parse(
        JSON.stringify({
          ...defaultWritingSettings(),
          writingAgentId: COMEDY_WRITING_AGENT,
        })
      ),
    },
  });
  await prisma.$executeRaw`UPDATE "TimedStoryboardRevision"
    SET "document"="document"||jsonb_build_object('screenplay',jsonb_build_object('workspaceId',${work.id}::text))
    WHERE "userId"=${user} AND "scope"=${scope}`;
  expect(await guide()).toContain("误会喜剧");
  expect(await guide(other)).toBe("");
});

it("拒绝跨用户来源、缺集、失效正文和原文覆盖错误，失败不产生空画板", async () => {
  const user = await createOwner();
  const other = await createOwner();
  const scope = "standalone:default";
  const document = localDraft();
  await archive(user, scope, document);
  await expect(
    openEpisodeWorkbench(other, scope, request)
  ).rejects.toMatchObject({ status: 404 });
  await expect(
    openEpisodeWorkbench(user, scope, { ...request, episodeId: "99" })
  ).rejects.toMatchObject({ status: 404 });
  await archive(other, scope, document);
  const own = await openEpisodeWorkbench(other, scope, request);
  await expect(
    boardStore.readVideoBoardWorkspace(user, own.projectId)
  ).rejects.toMatchObject({ status: 404 });
  await archive(
    user,
    scope,
    {
      ...document,
      screenplay: {
        workspaceId: randomUUID(),
        unitKey: "e2",
        revisionId: randomUUID(),
        revisionNumber: 1,
        style: "写实",
        configId: "",
        modelId: "",
      },
    },
    2
  );
  await expect(
    openEpisodeWorkbench(user, scope, { ...request, expectedVersion: 2 })
  ).rejects.toMatchObject({ status: 404 });
  await archive(
    user,
    scope,
    { ...document, source: document.source.replace("坐稳了", "等我") },
    3
  );
  await expect(
    openEpisodeWorkbench(user, scope, { ...request, expectedVersion: 3 })
  ).rejects.toMatchObject({ status: 422 });
  expect(await prisma.project.count({ where: { userId: user } })).toBe(0);
});
it("首版保存出错会回滚项目，重试可正常进入", async () => {
  const user = await createOwner();
  const scope = "standalone:default";
  await archive(user, scope, localDraft());
  const save = vi
    .spyOn(boardStore, "saveVideoBoardWorkspace")
    .mockRejectedValueOnce(new Error("模拟保存失败"));
  try {
    await expect(openEpisodeWorkbench(user, scope, request)).rejects.toThrow(
      "模拟保存失败"
    );
    expect(await prisma.project.count({ where: { userId: user } })).toBe(0);
  } finally {
    save.mockRestore();
  }
  await expect(
    openEpisodeWorkbench(user, scope, request)
  ).resolves.toMatchObject({ reused: false });
});

it("一集超过 100 个制作段时明确告知上限，保留整集分镜且不生成残缺画板", async () => {
  const user = await createOwner();
  const scope = "standalone:default";
  const csv = [
    "集,场次,场景,开始,结束,画面",
    ...Array.from(
      { length: 101 },
      (_, index) => `2,2-1,客厅,${index * 2},${index * 2 + 2},放下茶杯`
    ),
  ].join("\n");
  await archive(user, scope, {
    ...emptyTimedDocument,
    mode: "table",
    boards: parseBoardTable(csv),
  });
  await expect(
    openEpisodeWorkbench(user, scope, request)
  ).rejects.toMatchObject({
    status: 422,
    message: expect.stringContaining("100"),
  });
  expect(await prisma.project.count({ where: { userId: user } })).toBe(0);
  expect(
    await prisma.timedStoryboardRevision.count({ where: { userId: user } })
  ).toBe(1);
});
