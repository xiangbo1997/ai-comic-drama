import { afterAll, expect, it, vi } from "vitest";
import { randomUUID } from "node:crypto";
import { NextRequest } from "next/server";
import { prisma } from "@/lib/prisma";
import { defaultWritingSettings } from "@/lib/screenplay/contracts";
import { GET, POST } from "@/app/api/timed-storyboard/route";
import { directorV2Fixture } from "../fixtures/timed-director-v2";
import {
  storyboardRevisionHref,
  projectStoryboardShots,
} from "@/lib/video-storyboard";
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
vi.mock("@/services/ai", () => ({ chatCompletion: stub.complete }));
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

it("用已保存分镜细化，刷新恢复回执，交接幂等并能从制作回到采用版", async () => {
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

  const handoff = {
    action: "handoff",
    expectedVersion: 1,
    episodeId: base.episodeId,
    confirmed: true,
  };
  const made = await Promise.all([post(handoff), post(handoff)]);
  const [created, duplicate] = await Promise.all(
    made.map((response) => response.json())
  );
  expect(made.map(({ status }) => status)).toEqual([200, 200]);
  expect(duplicate.id).toBe(created.id);
  expect((await (await get("&version=1")).json()).handoffs).toEqual({
    "1": created.id,
  });
  const draft = await prisma.project.findUniqueOrThrow({
    where: { id: created.id },
  });
  expect(draft.style).toBe("anime");
  const params = draft.generationParams as {
    timedStoryboardSource: Parameters<typeof storyboardRevisionHref>[0];
    videoStoryboard: {
      shots: { startMs: number; endMs: number; segmentId: string }[];
    };
  };
  expect(storyboardRevisionHref(params.timedStoryboardSource)).toBe(
    "/storyboards?board=workspace-acceptance&version=1&episodeId=1"
  );
  expect(params.videoStoryboard.shots[0]).toMatchObject({
    startMs: 0,
    endMs: base.scenes[0].segments[0].shots[0].endMs,
    segmentId: "1-1/G1",
  });
});

it.each(["standard", "motion_comic"] as const)(
  "剧本的真人写实画风传给选用 %s 分镜 Skill 的制作项目",
  async (skill) => {
    stub.owner = (
      await prisma.user.create({
        data: { email: `storyboard-${skill}-${randomUUID()}@test.invalid` },
      })
    ).id;
    const workspace = await prisma.writingWorkspace.create({
      data: {
        userId: stub.owner,
        operationId: `style-inheritance-${skill}`,
        title: "真人剧",
        settings: {
          ...defaultWritingSettings(),
          style: "realistic",
          ...(skill === "motion_comic" && {
            technique: "motion_comic",
            specification: {
              medium: "short_drama",
              episodeCount: 12,
              targetEpisodeSeconds: 60,
            },
          }),
        },
      },
    });
    await prisma.writingUnit.create({
      data: {
        workspaceId: workspace.id,
        key: "e1",
        order: 1,
        title: "老店",
        unitType: "episode",
        summary: "秀兰拿起钥匙",
      },
    });
    const artifact = await prisma.writingArtifact.create({
      data: { workspaceId: workspace.id, kind: "script", unitKey: "e1" },
    });
    const revision = await prisma.writingRevision.create({
      data: {
        artifactId: artifact.id,
        number: 1,
        text: "1-1 内 日 老店\n△秀兰拿起钥匙。\n秀兰：来。",
        content: {},
        contentHash: `style-inheritance-${skill}`,
        dependenciesHash: "fixture",
        inputManifest: {},
        source: "fixture",
      },
    });
    await prisma.writingArtifact.update({
      where: { id: artifact.id },
      data: { currentRevisionId: revision.id },
    });
    const endpoint = `http://localhost/api/timed-storyboard?writing=${workspace.id}`;
    const opened = await GET(new NextRequest(endpoint));
    const { source, document } = await opened.json();
    expect(opened.status).toBe(200);
    expect(source).toContain(revision.text);
    expect(document.options.skill).toBe(skill);
    if (skill === "motion_comic")
      expect(document.options).toMatchObject({
        aspect: "9:16",
        minSec: 54,
        maxSec: 66,
      });
    const options = document.options;
    const board = buildTimedEpisode(
      parseTraditionalScript(source).episodes[0],
      options
    );
    const saved = await post(
      {
        action: "save",
        expectedVersion: 0,
        document: { ...emptyTimedDocument, source, options, boards: [board] },
      },
      endpoint
    );
    expect(saved.status, await saved.text()).toBe(200);
    const response = await post(
      {
        action: "handoff",
        expectedVersion: 1,
        episodeId: "1",
        confirmed: true,
      },
      endpoint
    );
    const result = await response.json();
    expect(response.status, JSON.stringify(result)).toBe(200);
    const project = await prisma.project.findUniqueOrThrow({
      where: { id: result.id },
    });
    expect(project.style).toBe("realistic");
  }
);

it("项目来源交接保留水彩画风，其他用户不能读取或交接", async () => {
  const owner = await prisma.user.create({
    data: { email: `storyboard-project-style-${randomUUID()}@test.invalid` },
  });
  const outsider = await prisma.user.create({
    data: {
      email: `storyboard-project-style-outsider-${randomUUID()}@test.invalid`,
    },
  });
  stub.owner = owner.id;
  const source = "第1集\n1-1 老店\n△秀兰拿起钥匙。\n秀兰：来。";
  const project = await prisma.project.create({
    data: {
      userId: owner.id,
      title: "水彩老店",
      style: "watercolor",
      inputText: source,
      generationParams: {
        writingSource: { revisionId: "project-style-source-fixture" },
      },
    },
  });
  const endpoint = `http://localhost/api/timed-storyboard?project=${project.id}`;
  const opened = await GET(new NextRequest(endpoint));
  const loaded = await opened.json();
  expect(opened.status, JSON.stringify(loaded)).toBe(200);
  expect(loaded.source).toBe(source);
  const options = { ...emptyTimedDocument.options, skill: "standard" as const };
  const board = buildTimedEpisode(
    parseTraditionalScript(loaded.source).episodes[0],
    options
  );
  const saved = await post(
    {
      action: "save",
      expectedVersion: 0,
      document: { ...emptyTimedDocument, source, options, boards: [board] },
    },
    endpoint
  );
  expect(saved.status, await saved.text()).toBe(200);
  const handoff = {
    action: "handoff",
    expectedVersion: 1,
    episodeId: board.episodeId,
    confirmed: true,
  };

  stub.owner = outsider.id;
  const refusedRead = await GET(new NextRequest(endpoint));
  expect(refusedRead.status).toBe(404);
  expect(await refusedRead.text()).not.toContain(source);
  const refusedHandoff = await post(handoff, endpoint);
  expect(refusedHandoff.status).toBe(404);
  expect(await refusedHandoff.text()).not.toContain(source);
  expect(await prisma.project.count({ where: { userId: outsider.id } })).toBe(
    0
  );
  expect(await prisma.project.count({ where: { userId: owner.id } })).toBe(1);

  stub.owner = owner.id;
  const response = await post(handoff, endpoint);
  const result = await response.json();
  expect(response.status, JSON.stringify(result)).toBe(200);
  const draft = await prisma.project.findUniqueOrThrow({
    where: { id: result.id },
  });
  expect(draft).toMatchObject({ userId: owner.id, style: "watercolor" });
  expect(draft.id).not.toBe(project.id);
});

it("持久化 15 秒导演候选与独立文字图层，制作镜读取逐镜资产", async () => {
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
  const handoff = await post(
    {
      action: "handoff",
      expectedVersion: 2,
      episodeId: board.episodeId,
      confirmed: true,
    },
    endpoint
  );
  const production = await handoff.json();
  expect(handoff.status, JSON.stringify(production)).toBe(200);
  const project = await prisma.project.findUniqueOrThrow({
    where: { id: production.projectId ?? production.id },
    include: { scenes: { orderBy: { order: "asc" } } },
  });
  expect(project.style).toBe("realistic");
  expect(project.scenes[0].description).toContain("保留无字底板");
  expect(project.scenes[0].description).not.toContain("余款三万");
  expect(project.scenes[0].actionBeat).not.toContain("余款三万");
  expect(projectStoryboardShots(project.generationParams)[0]).toMatchObject({
    characters: ["林昭"],
    props: ["协议"],
    evidenceLayers: [{ text: "余款三万", startMs: 1600, endMs: 3600 }],
  });
  expect(projectStoryboardShots(project.generationParams)[1]).toMatchObject({
    characters: ["周砚"],
    props: [],
    speaker: "林昭",
  });
});
