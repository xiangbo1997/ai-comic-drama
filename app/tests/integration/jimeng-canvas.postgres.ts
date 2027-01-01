import { execFileSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { copyFile, mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  afterAll,
  afterEach,
  beforeAll,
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
import { collectJimengVideo } from "@/services/jimeng-canvas/collect";
import {
  pauseJimengImport,
  readJimengCanvas,
  startJimengImport,
  stepJimengImport,
} from "@/services/jimeng-canvas/import";
import { adoptVideoBoardResult } from "@/services/video-board-adoption";
import {
  listVideoBoardGenerations,
  readVideoBoardResult,
} from "@/services/video-board-generation";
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
  states: new Map<string, { status: string; selectedAssetId?: string }>(),
  video: "",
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
        state: canvas.states.get(name) ?? { status: "ready" },
        config: { generation: { prompt: canvas.nodes.get(name)!.prompt } },
      });
      if (group === "node" && action === "get") {
        if (!canvas.nodes.has(key)) throw missing;
        return ok(view(key));
      }
      if (group === "node" && action === "download") {
        await copyFile(canvas.video, all("--out")[0]);
        return ok({
          assetId: canvas.states.get(key)!.selectedAssetId,
          localPath: all("--out")[0],
        });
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

let directory: string;
beforeAll(async () => {
  directory = await mkdtemp(join(tmpdir(), "jimeng-test-"));
  canvas.video = join(directory, "clip.mp4");
  const source = "testsrc=size=90x160:rate=10:duration=6";
  execFileSync("ffmpeg", [
    ...["-v", "error", "-f", "lavfi", "-i", source],
    ...["-pix_fmt", "yuv420p", canvas.video],
  ]);
});
beforeEach(async () => {
  vi.stubEnv("ASSET_PRIVATE_DERIVED_DIR", join(directory, "derived"));
  canvas.nodes.clear();
  canvas.states.clear();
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
  await prisma.$executeRaw`DELETE FROM "VideoBoardCandidate" WHERE "groupId" IN (SELECT id FROM "VideoBoardGeneration" WHERE "userId"=${userId})`;
  await prisma.$executeRaw`DELETE FROM "VideoBoardGeneration" WHERE "userId"=${userId}`;
  await prisma.$executeRaw`DELETE FROM "VideoBoardUpload" WHERE "projectId"=${projectId}`;
  await prisma.$executeRaw`DELETE FROM "VideoBoardOperation" WHERE "boardId"=${projectId}`;
  await prisma.$executeRaw`DELETE FROM "VideoBoardRevision" WHERE "boardId"=${projectId}`;
  await prisma.$executeRaw`DELETE FROM "VideoBoard" WHERE "projectId"=${projectId}`;
  await prisma.project.deleteMany({ where: { userId } });
  await prisma.user.delete({ where: { id: userId } });
});
afterAll(async () => {
  await rm(directory, { recursive: true, force: true });
  await prisma.$disconnect();
});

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

describe("从即梦取回视频", () => {
  const collect = (cardId: string) =>
    collectJimengVideo(userId, projectId, cardId);
  const videoOf = async (cardId: string) => {
    const check = await collect(cardId);
    if (!check.available) throw new Error("不可用");
    return {
      video: check.clips.find((clip) => clip.cardId === cardId)!.video,
      issue: check.collectIssue,
    };
  };
  const groups = async () =>
    (await listVideoBoardGenerations(userId, projectId)).groups;
  const importAll = async () => {
    await startJimengImport(userId, projectId);
    await finish();
  };
  const select = (key: string, selectedAssetId: string, status = "success") =>
    canvas.states.set(key, { status, selectedAssetId });

  it("完成一条取一条，不扣积分，同一条不重复", async () => {
    await importAll();
    select("E01/S01", "v1");
    canvas.states.set("E01/S02", { status: "running" });
    canvas.calls = [];
    expect(await videoOf("a")).toEqual({ video: "done" });
    expect(await videoOf("b")).toEqual({ video: "generating" });
    expect(await videoOf("a")).toEqual({ video: "done" });
    expect(canvas.calls.map(([, action]) => action)).toEqual([
      "get",
      "download",
      "get",
      "get",
    ]);
    const [group, ...others] = await groups();
    expect(others).toEqual([]);
    expect(group).toMatchObject({
      cardId: "a",
      status: "COMPLETED",
      model: "seedance2.0_fast_vision",
      results: [{ duration: 6, cost: 0, status: "COMPLETED" }],
    });
    const result = await readVideoBoardResult(userId, group.results[0].id);
    expect(result).toMatchObject({ charged: false, upstreamTaskId: "v1" });
    // 和本站生成的候选一样，没有审核不能直接采用。
    await expect(
      adoptVideoBoardResult(userId, projectId, {
        operationId: randomUUID(),
        resultId: result.id,
        expectedTimelineVersion: 0,
      })
    ).rejects.toMatchObject({ status: 409 });
  });

  it("作者换选另一条时再存一个候选", async () => {
    await importAll();
    select("E01/S01", "v1");
    await collect("a");
    select("E01/S01", "v2");
    await collect("a");
    expect(await groups()).toHaveLength(2);
  });

  it("分镜改过后，旧视频不当成新分镜的成片", async () => {
    await importAll();
    select("E01/S01", "old");
    await edit((prompt) => prompt + "他坐下。");
    await importAll();
    expect((await videoOf("a")).video).toBe("outdated");
    expect(await groups()).toEqual([]);
    select("E01/S01", "new");
    expect((await videoOf("a")).video).toBe("done");
    expect((await groups())[0].sourcePrompt).toContain("他坐下。");
  });

  it("导入后画板又改过，视频归到导入时的版本", async () => {
    await importAll();
    await edit((prompt) => prompt + "他坐下。");
    select("E01/S01", "v1");
    expect((await videoOf("a")).video).toBe("done");
    expect((await groups())[0].sourcePrompt).not.toContain("他坐下。");
  });

  it("首版导入没有记录画板版本，分镜没改过时照样能取回", async () => {
    await importAll();
    await prisma.$executeRaw`UPDATE "JimengCanvasLink" SET steps=steps-'sources'-'videos' WHERE "userId"=${userId}`;
    select("E01/S01", "v1");
    expect((await videoOf("a")).video).toBe("done");
    expect(await groups()).toHaveLength(1);
  });

  it("没点生成、失败和登录失效分开说明，不影响导入状态", async () => {
    await importAll();
    expect((await videoOf("a")).video).toBe("idle");
    canvas.states.set("E01/S01", { status: "failed" });
    expect((await videoOf("a")).video).toBe("failed");
    canvas.fail = () => new JimengCliError("AUTH_REQUIRED", "not_logged_in");
    expect((await videoOf("a")).issue).toMatchObject({ login: true });
    canvas.fail = undefined;
    expect(progress(await readJimengCanvas(userId, projectId))?.status).toBe(
      "done"
    );
  });

  it("下载不完整时不入库，可以再取", async () => {
    await importAll();
    select("E01/S01", "v1");
    const good = canvas.video;
    canvas.video = __filename;
    expect((await videoOf("a")).issue?.message).toContain("不完整");
    expect(await groups()).toEqual([]);
    canvas.video = good;
    expect((await videoOf("a")).video).toBe("done");
  });

  it("没导入过、正在导入和其他账号都不能取回", async () => {
    await expect(collect("a")).rejects.toMatchObject({ status: 409 });
    await importAll();
    await edit((prompt) => prompt + "他坐下。");
    await startJimengImport(userId, projectId);
    await expect(collect("a")).rejects.toMatchObject({ status: 409 });
    vi.stubEnv("JIMENG_CLI_OWNER_USER_ID", "someone-else");
    await expect(collect("a")).rejects.toMatchObject({ status: 403 });
  });
});
