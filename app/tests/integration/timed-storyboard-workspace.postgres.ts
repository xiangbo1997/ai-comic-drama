import { afterAll, expect, it, vi } from "vitest";
import { randomUUID } from "node:crypto";
import { NextRequest } from "next/server";
import { prisma } from "@/lib/prisma";
import { GET, POST } from "@/app/api/timed-storyboard/route";
import { directorV2Fixture } from "../fixtures/timed-director-v2";
import { readTimedStoryboardFile } from "@/lib/timed-storyboard-file";
import {
  buildTimedEpisode,
  emptyTimedDocument,
  parseTraditionalScript,
} from "@/lib/timed-storyboard";

const stub = vi.hoisted(() => ({ owner: "", complete: vi.fn() }));
vi.mock("@/lib/auth", () => ({
  auth: async () => ({ user: { id: stub.owner } }),
}));
vi.mock("@/lib/ai-config", () => ({
  getUserLLMConfig: async () => ({
    model: "test-director",
    protocol: "openai",
  }),
}));
vi.mock("@/services/ai", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/services/ai")>()),
  chatCompletion: stub.complete,
}));
afterAll(() => prisma.$disconnect());

const path = "http://localhost/api/timed-storyboard?board=workspace-acceptance";
const post = (body: object, endpoint = path) =>
  POST(
    new NextRequest(endpoint, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
    })
  );
const get = (query = "") => GET(new NextRequest(path + query));

it("用已保存分镜细化并恢复回执，再通过 ZIP 恢复独立副本", async () => {
  stub.owner = (
    await prisma.user.create({
      data: { email: `storyboard-workspace-${randomUUID()}@test.invalid` },
    })
  ).id;
  const source = "第1集\n1-1 老店\n△她拿起钥匙。\n秀兰：来。";
  const options = {
    ...emptyTimedDocument.options,
    clipSec: 30 as const,
    aspect: "16:9" as const,
  };
  const base = buildTimedEpisode(
    parseTraditionalScript(source).episodes[0],
    options
  );
  base.scenes[0].segments[0].shots[0].locked = true;
  const document = { ...emptyTimedDocument, source, options, boards: [base] };
  const saves = await Promise.all([
    post({ action: "save", expectedVersion: 0, document }),
    post({ action: "save", expectedVersion: 0, document }),
  ]);
  expect(saves.map(({ status }) => status).sort()).toEqual([200, 409]);

  stub.complete.mockResolvedValue(
    JSON.stringify({
      scenes: base.scenes.map((scene) => ({
        id: scene.id,
        anchor: "门边矮柜",
        opening: "秀兰在门边",
        shots: scene.segments.flatMap(({ shots }) =>
          shots.map((shot) => ({
            id: shot.id,
            visual: "秀兰盯着门外",
            shotSize: "近景",
            camera: "跟拍",
            lighting: "转为侧光",
            sound: "同期声",
            continuity: "保持房门开启",
          }))
        ),
      })),
    })
  );
  const request = {
    action: "direct",
    expectedVersion: 1,
    episodeId: base.episodeId,
    configId: "config",
    modelId: "",
    settings: {
      ...options,
      camera: false,
      lighting: false,
      custom: "保留门外空间",
    },
  };
  const refined = await post(request);
  const result = await refined.json();
  expect(refined.status, JSON.stringify(result)).toBe(200);
  expect(result.board.options).toEqual(options);
  expect(result.board.directorOptions).toMatchObject({
    camera: false,
    lighting: false,
  });
  expect(result.board.scenes[0].segments[0].shots[0]).toEqual(
    base.scenes[0].segments[0].shots[0]
  );
  expect(result.board.scenes[0].segments[0].shots[1]).toMatchObject({
    camera: "static",
    lighting: "沿用场景基础光",
    dialogue: "来。",
  });
  const receiptResponse = await get("&directorEpisode=1");
  const receipt = await receiptResponse.json();
  expect(receiptResponse.status, JSON.stringify(receipt)).toBe(200);
  expect(receipt).toMatchObject({
    receipt: {
      id: result.id,
      model: "test-director",
      status: "ready",
      version: 1,
    },
  });
  expect((await (await get()).json()).document.boards[0]).toEqual(base);
  expect((await (await post(request)).json()).id).toBe(result.id);
  expect(stub.complete).toHaveBeenCalledTimes(1);

  const zip = await post({ action: "zip", document });
  expect(zip.status).toBe(200);
  const imported = await readTimedStoryboardFile(
    new File([await zip.arrayBuffer()], "分镜.zip")
  );
  expect(imported).toEqual(document);
  const copy = `${path}-copy`;
  expect(
    (
      await post(
        { action: "save", expectedVersion: 0, document: imported },
        copy
      )
    ).status
  ).toBe(200);
  expect((await (await GET(new NextRequest(copy))).json()).document).toEqual(
    document
  );
  const workspaces = await GET(new NextRequest(path + "&list=1"));
  expect((await workspaces.json()).items).toEqual(
    expect.arrayContaining([
      expect.objectContaining({
        href: "/storyboards?board=workspace-acceptance",
        version: 1,
      }),
      expect.objectContaining({
        href: "/storyboards?board=workspace-acceptance-copy",
        version: 1,
      }),
    ])
  );
  expect(
    (
      await post({
        action: "handoff",
        expectedVersion: 1,
        episodeId: base.episodeId,
        confirmed: true,
      })
    ).status
  ).toBe(400);
  expect(await prisma.project.count({ where: { userId: stub.owner } })).toBe(0);
});

it("旧地址只读取自己的分镜快照，保留原稿并移除项目引用", async () => {
  const owner = await prisma.user.create({
    data: { email: `storyboard-archive-${randomUUID()}@test.invalid` },
  });
  const outsider = await prisma.user.create({
    data: { email: `storyboard-archive-outsider-${randomUUID()}@test.invalid` },
  });
  stub.owner = owner.id;
  const project = await prisma.project.create({
    data: {
      userId: owner.id,
      title: "水彩老店",
      style: "watercolor",
      inputText: "项目中后来补写的正文。",
    },
  });
  const endpoint = `http://localhost/api/timed-storyboard?project=${project.id}`;
  const opened = await GET(new NextRequest(endpoint));
  expect(opened.status).toBe(404);
  expect(await opened.text()).not.toContain("项目中后来补写");
  const source = "第1集\n1-1 老店\n△秀兰拿起钥匙。\n秀兰：来。";
  const board = buildTimedEpisode(
    parseTraditionalScript(source).episodes[0],
    emptyTimedDocument.options
  );
  expect(
    (
      await post(
        {
          action: "save",
          expectedVersion: 0,
          document: { ...emptyTimedDocument, source, boards: [board] },
        },
        endpoint
      )
    ).status
  ).toBe(404);

  const assetSet = { id: "archived-assets", name: "旧套装" };
  const archive = {
    ...emptyTimedDocument,
    filename: "已保存的老店.txt",
    source,
    sourceBasis: "a".repeat(64),
    assetSet,
    boards: [
      {
        ...board,
        assetSet,
        scenes: board.scenes.map((scene) => ({
          ...scene,
          assetIds: ["archived-character"],
        })),
      },
    ],
  };
  await prisma.timedStoryboardRevision.createMany({
    data: [
      {
        userId: owner.id,
        scope: `project:${project.id}`,
        version: 1,
        document: archive,
      },
      {
        userId: owner.id,
        scope: "writing:archived-screenplay:episode-1",
        version: 1,
        document: archive,
      },
    ],
  });

  stub.owner = outsider.id;
  expect((await GET(new NextRequest(endpoint))).status).toBe(404);
  expect(
    (await (await GET(new NextRequest(path + "&list=1"))).json()).items
  ).toEqual([]);
  stub.owner = owner.id;
  const archived = await GET(new NextRequest(endpoint));
  const saved = await archived.json();
  expect(archived.status).toBe(200);
  expect(saved.document).toEqual({
    ...emptyTimedDocument,
    filename: archive.filename,
    source,
    boards: [board],
  });
  const writing = await GET(
    new NextRequest(
      "http://localhost/api/timed-storyboard?writing=archived-screenplay&unitKey=episode-1"
    )
  );
  expect(await writing.json()).toEqual(saved);
  const workspaces = await GET(new NextRequest(path + "&list=1"));
  expect((await workspaces.json()).items).toHaveLength(2);
  expect(await prisma.project.count({ where: { userId: owner.id } })).toBe(1);
});

it("持久化 15 秒导演候选与独立文字图层并通过分镜文件保留证据", async () => {
  stub.owner = (
    await prisma.user.create({
      data: { email: `director-v2-${randomUUID()}@test.invalid` },
    })
  ).id;
  const { options, board, candidate, document } = directorV2Fixture();
  const endpoint =
    "http://localhost/api/timed-storyboard?board=director-v2-acceptance";
  expect(
    (await post({ action: "save", expectedVersion: 0, document }, endpoint))
      .status
  ).toBe(200);
  stub.complete.mockResolvedValue(JSON.stringify(candidate));
  const response = await post(
    {
      action: "direct",
      expectedVersion: 1,
      episodeId: board.episodeId,
      configId: "config",
      modelId: "",
      settings: { ...options, presentation: "realistic" },
    },
    endpoint
  );
  const result = await response.json();
  expect(response.status, JSON.stringify(result)).toBe(200);
  const open = await GET(new NextRequest(endpoint + "&directorEpisode=1"));
  expect((await open.json()).receipt).toMatchObject({
    status: "ready",
    board: result.board,
  });
  expect(
    (
      await post(
        {
          action: "save",
          expectedVersion: 1,
          document: { ...document, boards: [result.board] },
        },
        endpoint
      )
    ).status
  ).toBe(200);
  const zip = await post(
    { action: "zip", document: { ...document, boards: [result.board] } },
    endpoint
  );
  expect(zip.status).toBe(200);
  const imported = await readTimedStoryboardFile(
    new File([await zip.arrayBuffer()], "分镜.zip")
  );
  const shots = imported.boards[0].scenes[0].segments[0].shots;
  expect(shots[0].visual).not.toContain("余款三万");
  expect(shots[0]).toMatchObject({
    direction: {
      characters: [expect.objectContaining({ name: "林昭" })],
      props: ["协议"],
    },
    evidenceLayers: [{ text: "余款三万", startMs: 1600, endMs: 3600 }],
  });
  expect(shots[1]).toMatchObject({ speaker: "林昭" });
});

it("关闭创作 Agent 后分镜页和对话共用按场协议，中断只补第二场，再手工修改且不产生媒体任务", async () => {
  vi.stubEnv("CREATION_AGENT_ENABLED", "0");
  try {
    stub.owner = (
      await prisma.user.create({
        data: { email: randomUUID() + "@example.invalid" },
      })
    ).id;
    const ep =
      "http://localhost/api/timed-storyboard?board=shared-" + randomUUID();
    const source = "第1集 回信\n1-1 站台\n△她抬头。\n1-2 老店\n△她取出信封。";
    const document = { ...emptyTimedDocument, source };
    expect(
      (await post({ action: "save", document, expectedVersion: 0 }, ep)).status
    ).toBe(200);
    const input = {
      action: "direct",
      episodeId: "1",
      expectedVersion: 1,
      settings: document.options,
      configId: "default",
      modelId: "",
    };
    const calls: string[] = [];
    let fail = true;
    stub.complete.mockImplementation(async (messages) => {
      const { scenes, part } = JSON.parse(messages[1].content);
      calls.push(part);
      if (fail && calls.length > 1) throw new Error("模拟中断");
      return JSON.stringify({
        scenes: scenes.map((s: { id: string; units: { id: string }[] }) => ({
          id: s.id,
          anchor: "柜台",
          axis: "沿门框",
          purpose: {
            understand: "等信",
            visibleAction: "拆信封",
            change: "她不再犹豫",
          },
          shots: s.units.map(({ id }) => ({
            units: [id],
            visual: "她看向信封",
            shotSize: "中景",
            camera: "固定",
            lighting: "日光",
            sound: "风声",
            continuity: "手持信封",
            direction: {
              intent: "发现线索",
              focus: "信封",
              framingReason: "保留反应",
              cameraPosition: "左侧",
              axisSide: "A",
              performance: "抬头",
              cut: "回头时",
              role: "reaction",
              characters: [],
              props: [],
              performanceMs: 1500,
              pauseMs: 100,
            },
          })),
        })),
      });
    });
    expect((await post(input, ep)).status).toBe(409);
    expect(
      (await (await GET(new NextRequest(ep))).json()).document.boards
    ).toHaveLength(0);
    fail = false;
    const res = await post(input, ep);
    const data = await res.json();
    expect(res.status, JSON.stringify(data)).toBe(200);
    expect(calls.filter((s) => s.includes("第 1/2 场"))).toHaveLength(1);
    expect(calls.at(-1)).toContain("第 2/2 场");
    expect(data.board.scenes).toHaveLength(2);
    expect(data.board.directionSkills.length).toBeGreaterThan(0);
    data.board.scenes[1].segments[0].shots[0].visual = "手部特写，手指压住信封";
    const accepted = await post(
      {
        action: "save",
        expectedVersion: 1,
        document: { ...document, boards: [data.board] },
      },
      ep
    );
    expect(accepted.status, await accepted.text()).toBe(200);
    expect(
      await prisma.generationTask.count({
        where: {
          input: { path: ["userId"], equals: stub.owner },
          type: { not: "SCRIPT_PARSE" },
        },
      })
    ).toBe(0);
  } finally {
    vi.unstubAllEnvs();
  }
});
