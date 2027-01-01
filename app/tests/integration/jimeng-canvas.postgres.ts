import { randomUUID } from "node:crypto";
import {
  afterAll,
  afterEach,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest";
import { prisma } from "@/lib/prisma";
import { emptyVideoBoardDocument } from "@/lib/video-board";
import type { JimengCanvasCheck } from "@/lib/jimeng-canvas-plan";
import { JimengCliError } from "@/services/ai/providers/jimeng-cli-command";
import { importFromConversation } from "@/services/jimeng-canvas/agent";
import {
  pauseJimengImport,
  readJimengCanvas,
  startJimengImport,
  stepJimengImport,
} from "@/services/jimeng-canvas/import";
import {
  readVideoBoardWorkspace,
  saveVideoBoardWorkspace,
} from "@/services/video-board-store";

/** 内存里的即梦画布。命令格式按官方 1.0.27 帮助模拟，不连接即梦。 */
const canvas = vi.hoisted(() => ({
  nodes: new Map<string, { type: string; prompt?: string; args: string[] }>(),
  boards: new Map<string, string[]>(),
  projects: 0,
  calls: [] as string[][],
  fail: undefined as undefined | ((args: string[]) => Error | undefined),
}));
vi.mock("@/lib/auth", () => ({ auth: vi.fn() }));
vi.mock("@/services/assets/private-media", async (original) => ({
  ...(await original<object>()),
  readPrivateAssetImage: vi.fn(async () => Buffer.from("image")),
}));
vi.mock("@/services/ai/providers/jimeng-cli-command", async (original) => {
  const real =
    await original<
      typeof import("@/services/ai/providers/jimeng-cli-command")
    >();
  const ok = (data: Record<string, unknown>) => ({ status: "success", data });
  return {
    ...real,
    runJimengCommand: vi.fn(async (args: string[]) => {
      canvas.calls.push(args);
      const failure = canvas.fail?.(args);
      if (failure) throw failure;
      const [group, action] = args;
      const all = (name: string) =>
        args.flatMap((arg, i) => (arg === name ? [args[i + 1]] : []));
      const key = all("--key")[0];
      const missing = new real.JimengCliError("CLI_FAILED", "TARGET_NOT_FOUND");
      if (group === "init") {
        canvas.projects++;
        return ok({
          projectId: `jm-${canvas.projects}`,
          url: `https://jimeng.jianying.com/novel/${canvas.projects}`,
        });
      }
      if (group === "node" && action === "create") {
        for (const ref of all("--ref"))
          if (!canvas.nodes.has(ref.split("=node:")[1])) throw missing;
        canvas.nodes.set(key, {
          type: all("--type")[0],
          prompt: all("--prompt")[0],
          args,
        });
        return ok({ nodeId: key });
      }
      const view = (name: string) => ({
        key: name,
        config: { generation: { prompt: canvas.nodes.get(name)!.prompt } },
      });
      if (group === "node" && action === "get") {
        if (!canvas.nodes.has(key)) throw missing;
        return ok(view(key));
      }
      if (group === "node" && action === "list")
        return ok({
          items: [...canvas.nodes.keys()]
            .filter((name) => name.startsWith(key))
            .map(view),
        });
      if (group === "storyboard") {
        if (action === "get") {
          if (!canvas.boards.has(key)) throw missing;
          return ok({ videoNodePippitAssetIDs: canvas.boards.get(key) });
        }
        canvas.boards.set(key, all("--video"));
        return ok({});
      }
      throw new Error(`未模拟的命令 ${args.join(" ")}`);
    }),
  };
});

let userId: string;
let projectId: string;
const progress = (check: JimengCanvasCheck) =>
  check.available ? check.progress : undefined;
async function finish() {
  for (let i = 0; i < 30; i++) {
    const current = progress(await stepJimengImport(userId, projectId));
    if (current?.status !== "running") return current;
  }
  throw new Error("导入没有结束");
}
const clip = (key: string) => canvas.nodes.get(key)!;

async function edit(change: (prompt: string, index: number) => string) {
  const board = await readVideoBoardWorkspace(userId, projectId);
  await saveVideoBoardWorkspace(userId, projectId, {
    operationId: randomUUID(),
    expectedVersion: board.version,
    document: {
      ...board.document,
      cards: board.document.cards.map((card, i) => ({
        ...card,
        prompt: change(card.prompt, i),
      })),
    },
  });
}

beforeEach(async () => {
  canvas.nodes.clear();
  canvas.boards.clear();
  canvas.projects = 0;
  canvas.calls = [];
  canvas.fail = undefined;
  userId = (
    await prisma.user.create({
      data: { email: `jimeng-canvas-${randomUUID()}@test.invalid` },
    })
  ).id;
  vi.stubEnv("JIMENG_CLI_OWNER_USER_ID", userId);
  projectId = (
    await prisma.project.create({ data: { userId, title: "米缸里的红袋" } })
  ).id;
  const references = [];
  for (const [name, kind] of [
    ["周建国", "character"],
    ["病房", "location"],
  ] as const) {
    const upload = randomUUID();
    await prisma.$executeRaw`INSERT INTO "VideoBoardUpload" (id,"userId","projectId",name,"objectKey","contentHash","mimeType") VALUES (${upload},${userId},${projectId},${name},'fixture-only',${name},'image/png')`;
    references.push({
      id: name,
      type: "image" as const,
      alias: `@${name}-1`,
      name,
      kind,
      mediaId: `upload:${upload}`,
      contentHash: name,
      manual: true,
    });
  }
  const card = {
    title: "片段",
    prompt: "@周建国-1走进@病房-1。",
    references,
    duration: 6,
    aspectRatio: "9:16" as const,
    sourceSceneIds: [],
  };
  await saveVideoBoardWorkspace(userId, projectId, {
    operationId: randomUUID(),
    expectedVersion: 0,
    document: {
      ...emptyVideoBoardDocument(),
      cards: [
        { ...card, id: "a" },
        { ...card, id: "b" },
      ],
    },
  });
});
afterEach(async () => {
  vi.unstubAllEnvs();
  await prisma.jimengCanvasLink.deleteMany({ where: { userId } });
  await prisma.$executeRaw`DELETE FROM "VideoBoardUpload" WHERE "projectId"=${projectId}`;
  await prisma.$executeRaw`DELETE FROM "VideoBoardOperation" WHERE "boardId"=${projectId}`;
  await prisma.$executeRaw`DELETE FROM "VideoBoardRevision" WHERE "boardId"=${projectId}`;
  await prisma.$executeRaw`DELETE FROM "VideoBoard" WHERE "projectId"=${projectId}`;
  await prisma.project.deleteMany({ where: { userId } });
  await prisma.user.delete({ where: { id: userId } });
});
afterAll(() => prisma.$disconnect());

describe("一键导入即梦画布，即梦命令完全模拟", () => {
  it("逐步写入资产、分镜和顺序，全程不提交生成", async () => {
    await startJimengImport(userId, projectId);
    const result = await finish();
    expect(result).toMatchObject({
      status: "done",
      url: "https://jimeng.jianying.com/novel/1",
      notes: [],
    });
    expect(result!.done).toBe(result!.total);
    expect([...canvas.nodes.values()].map((node) => node.type)).toEqual([
      "role",
      "scene",
      "video",
      "video",
    ]);
    expect(clip("E01/S01").prompt).toContain("{{周建国}}走进{{病房}}");
    expect(clip("E01/S01").args).toEqual(
      expect.arrayContaining(["duration=6", "ratio=9:16"])
    );
    expect(canvas.boards.get("board/E01")).toEqual([
      "node:E01/S01",
      "node:E01/S02",
    ]);
    expect(
      canvas.calls.filter(([, action]) =>
        ["run", "design", "extract"].includes(action)
      )
    ).toEqual([]);
  });

  it("重复导入不重建，只同步改过的片段", async () => {
    await startJimengImport(userId, projectId);
    await finish();
    canvas.calls = [];
    await startJimengImport(userId, projectId);
    expect(await finish()).toMatchObject({ status: "done" });
    expect(canvas.calls).toEqual([]);

    await edit((prompt, i) => (i ? prompt + "他坐下。" : prompt));
    expect(progress(await readJimengCanvas(userId, projectId))).toMatchObject({
      status: "paused",
      next: "分镜 E01/S02",
    });
    await startJimengImport(userId, projectId);
    await finish();
    expect(canvas.projects).toBe(1);
    expect(
      canvas.calls
        .filter(([, action]) => action === "create")
        .map((args) => args[args.indexOf("--key") + 1])
    ).toEqual(["E01/S02"]);
    expect(clip("E01/S02").prompt).toContain("他坐下。");
  });

  it("中途登录失效，授权后从停下的一步继续", async () => {
    await startJimengImport(userId, projectId);
    await stepJimengImport(userId, projectId);
    await stepJimengImport(userId, projectId);
    canvas.fail = () => new JimengCliError("AUTH_REQUIRED", "not_logged_in");
    const stopped = progress(await stepJimengImport(userId, projectId));
    expect(stopped).toMatchObject({
      status: "needs_login",
      next: "资产图 病房",
    });
    canvas.fail = undefined;
    canvas.calls = [];
    await startJimengImport(userId, projectId);
    expect(await finish()).toMatchObject({ status: "done" });
    expect(canvas.projects).toBe(1);
    expect(canvas.calls[0]).toContain("病房");
  });

  it("新建项目结果不明时不自动重建，由作者决定", async () => {
    canvas.fail = ([name]) =>
      name === "init" ? new JimengCliError("CLI_TIMEOUT") : undefined;
    await startJimengImport(userId, projectId);
    const stopped = progress(await stepJimengImport(userId, projectId));
    expect(stopped?.status).toBe("creating_unknown");
    canvas.fail = undefined;
    await startJimengImport(userId, projectId);
    await stepJimengImport(userId, projectId);
    expect(canvas.projects).toBe(0);
    await startJimengImport(userId, projectId, true);
    expect(await finish()).toMatchObject({ status: "done" });
    expect(canvas.projects).toBe(1);
  });

  it("作者在网页上改过的片段不覆盖，并写明是哪一段", async () => {
    await startJimengImport(userId, projectId);
    await finish();
    clip("E01/S01").prompt += "作者在网页上补的动作";
    await edit((prompt) => prompt + "他坐下。");
    await startJimengImport(userId, projectId);
    const result = await finish();
    expect(result).toMatchObject({ status: "done" });
    expect(result!.notes).toEqual([
      expect.stringContaining("E01/S01 在即梦画布上被改过"),
    ]);
    expect(clip("E01/S01").prompt).toContain("作者在网页上补的动作");
    expect(clip("E01/S02").prompt).toContain("他坐下。");
  });

  it("两个页面同时推进时，同一步只写一次", async () => {
    await startJimengImport(userId, projectId);
    await Promise.all([
      stepJimengImport(userId, projectId),
      stepJimengImport(userId, projectId),
    ]);
    expect(canvas.projects).toBe(1);
  });

  it("暂停后不再写入，没通过核对时不能开始", async () => {
    await startJimengImport(userId, projectId);
    await pauseJimengImport(userId, projectId);
    await stepJimengImport(userId, projectId);
    expect(canvas.calls).toEqual([]);
    await edit(() => "场景：\n人走进来。");
    await expect(startJimengImport(userId, projectId)).rejects.toMatchObject({
      status: 422,
    });
  });

  it("其他账号看不到，也不能开始", async () => {
    vi.stubEnv("JIMENG_CLI_OWNER_USER_ID", "someone-else");
    expect(await readJimengCanvas(userId, projectId)).toEqual({
      available: false,
    });
    await expect(startJimengImport(userId, projectId)).rejects.toMatchObject({
      status: 403,
    });
  });

  it("对话里导入和画板是同一份进度", async () => {
    const workspaceId = randomUUID();
    await expect(
      importFromConversation(userId, { workspaceId, total: 3 })
    ).resolves.toMatchObject({ text: expect.stringContaining("第几集") });
    const missing = await importFromConversation(userId, {
      workspaceId,
      total: 1,
    });
    expect(missing.text).toContain("还没有视频画板");
    expect(missing.jimengImport).toBeUndefined();

    const receipt = JSON.stringify({ evidence: { workspaceId, episode: 2 } });
    await prisma.$executeRaw`INSERT INTO "VideoBoardOperation" ("boardId","userId","action","operationId","requestHash","receipt") VALUES (${projectId},${userId},'timed-import',${randomUUID()},'fixture',${receipt}::jsonb)`;
    const started = await importFromConversation(
      userId,
      { workspaceId, total: 3 },
      2
    );
    expect(started.jimengImport).toEqual({ projectId, episode: 2 });
    expect(progress(await readJimengCanvas(userId, projectId))?.status).toBe(
      "running"
    );
  });
});
