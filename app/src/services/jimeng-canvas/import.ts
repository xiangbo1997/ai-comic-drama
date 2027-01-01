import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { JimengCanvasLink, Prisma } from "@prisma/client";
import { jimengCliAccessIssue } from "@/lib/jimeng-cli-settings";
import {
  JIMENG_CANVAS_MODEL,
  planJimengCanvas,
  type JimengVideoState,
  type JimengCanvasCheck,
  type JimengCanvasClip,
  type JimengCanvasReference,
  type JimengImportProgress,
  type JimengImportStatus,
} from "@/lib/jimeng-canvas-plan";
import { createLogger } from "@/lib/logger";
import { prisma } from "@/lib/prisma";
import { stableHash } from "@/lib/stable-hash";
import type { VideoBoardReference } from "@/lib/video-board";
import {
  JimengCliError,
  runJimengCommand,
} from "@/services/ai/providers/jimeng-cli-command";
import { readEpisodeSource } from "@/services/assets/episode-source";
import { readPrivateAssetImage } from "@/services/assets/private-media";
import { WritingHttpError } from "@/services/screenplay/errors";
import { resolveVideoBoardImage } from "@/services/video-board-media";
import {
  readVideoBoardWorkspace,
  validateVideoBoardReferences,
} from "@/services/video-board-store";

const log = createLogger("services:jimeng-canvas");
export const LEASE_MS = 5 * 60_000;
const SCRIPT_KEY = "story/main";

/** 保存在 JimengCanvasLink.steps。done 记录每一步写入内容的哈希。 */
type Saved = {
  done: Record<string, string>;
  /** 卡片编号对应的画布标识。第一次导入时定下，之后调整顺序也不变。 */
  keys: Record<string, string>;
  /** 写入后读回的提示词哈希，用来发现作者在网页上的修改。 */
  written: Record<string, string>;
  notes: Record<string, string>;
  /** 画布上每段来自哪一版画板。stale 是改写分镜前就选中的旧视频，不能当成新分镜的成片。 */
  sources: Record<string, { version: number; hash: string; stale?: string }>;
  /** 各段取回情况，按卡片编号保存。 */
  videos: Record<string, JimengVideoState>;
};
type Step = {
  id: string;
  label: string;
  hash: string;
  run: (context: Context) => Promise<void>;
};
type Context = { jimengProjectId: string; saved: Saved; directory: string };

const emptySaved = (): Saved => ({
  done: {},
  keys: {},
  written: {},
  notes: {},
  sources: {},
  videos: {},
});
export const savedOf = (link?: { steps: unknown } | null): Saved => ({
  ...emptySaved(),
  ...((link?.steps as Partial<Saved>) ?? {}),
});
/** 片段来自哪一版画板。首版导入没记版本，只有当时的内容哈希，分镜没改过时照样能取回。 */
export const sourceOf = (
  saved: Saved,
  key: string
): Saved["sources"][string] | undefined =>
  saved.sources[key] ??
  (saved.done[`clip:${key}`]
    ? { version: 0, hash: saved.done[`clip:${key}`] }
    : undefined);
const asJson = (value: Saved) => value as unknown as Prisma.InputJsonValue;

export const jimengCommand = (
  args: string[],
  options: { cwd?: string; timeoutMs?: number } = {}
) => runJimengCommand([...args, "-j"], { timeoutMs: 120_000, ...options });
const notFound = (error: unknown) =>
  error instanceof JimengCliError && error.reason === "TARGET_NOT_FOUND";
export const text = (value: unknown) =>
  typeof value === "string" || typeof value === "number"
    ? String(value)
    : undefined;
export const record = (value: unknown): Record<string, unknown> =>
  typeof value === "object" && value !== null
    ? (value as Record<string, unknown>)
    : {};

/** 资产卡按图片内容区分标识。换了图就是新卡，不覆盖画布上已有的。 */
const KINDS = { character: "role", location: "scene", prop: "prop" } as const;
function cardOf(ref: JimengCanvasReference) {
  const hash = stableHash([ref.mediaId, ref.contentHash]).slice(0, 8);
  return {
    key: `cast/${ref.alias.replace(/[/\\]/gu, "-")}.${hash}`,
    type: ref.kind ? KINDS[ref.kind] : "image",
  };
}

export async function load(userId: string, projectId: string) {
  const board = await readVideoBoardWorkspace(
    userId,
    projectId,
    undefined,
    false
  );
  const link = await prisma.jimengCanvasLink.findUnique({
    where: { userId_projectId: { userId, projectId } },
  });
  const evidence = board.episodeSource?.evidence;
  const episode =
    evidence?.episode ?? (Number(board.episodeSource?.episodeId) || 1);
  const plan = planJimengCanvas(board.document, episode);
  const { keys } = savedOf(link);
  const prefix = `E${String(episode).padStart(2, "0")}`;
  let last = Math.max(0, ...Object.values(keys).map((k) => +k.split("/S")[1]));
  for (const clip of plan.clips) {
    keys[clip.cardId] ??= `${prefix}/S${String(++last).padStart(2, "0")}`;
    clip.key = keys[clip.cardId];
  }
  // 图片审核和权限由画板统一核对，导入不另设一套规则。
  for (const issue of await validateVideoBoardReferences(
    userId,
    projectId,
    board.document
  )) {
    // 没选素材和缺图已由导入核对给出更具体的说明；音色不导入。
    const reference = board.document.cards
      .find((card) => card.id === issue.cardId)
      ?.references.find((ref) => ref.id === issue.referenceId);
    if (reference?.type === "image" && reference.mediaId)
      plan.clips
        .find((clip) => clip.cardId === issue.cardId)
        ?.issues.push({ level: "block", message: issue.message });
  }
  return {
    board,
    link,
    keys,
    episode,
    prefix,
    clips: plan.clips,
    sourceKey: evidence?.workspaceId ?? projectId,
    workspaceId: evidence?.workspaceId,
    ready:
      plan.clips.length > 0 &&
      plan.clips.every((c) => c.issues.every((i) => i.level !== "block")),
  };
}
type Loaded = Awaited<ReturnType<typeof load>>;

async function steps(
  userId: string,
  projectId: string,
  loaded: Loaded
): Promise<Step[]> {
  const { board, clips, episode, prefix, workspaceId } = loaded;
  const result: Step[] = [];
  // 剧本读不到最新版时照样导入分镜，不让它挡住出片。
  const script = workspaceId
    ? await readEpisodeSource(userId, workspaceId, episode, prisma, true)
        .then((source) => source.text)
        .catch(() => undefined)
    : undefined;
  if (script)
    result.push({
      id: "script",
      label: `第 ${episode} 集剧本`,
      hash: stableHash(script),
      run: (context) => writeScript(context, episode, script),
    });
  const images = new Map<string, VideoBoardReference>();
  for (const card of board.document.cards)
    for (const ref of card.references) images.set(`${card.id}/${ref.id}`, ref);
  const cards = new Set<string>();
  for (const clip of clips)
    for (const ref of clip.references) {
      const { key, type } = cardOf(ref);
      if (cards.has(key)) continue;
      cards.add(key);
      const source = images.get(`${clip.cardId}/${ref.referenceId}`)!;
      result.push({
        id: `card:${key}`,
        label: `资产图 ${ref.alias}`,
        hash: key,
        run: async ({ jimengProjectId, directory }) => {
          const image = await resolveVideoBoardImage(userId, projectId, source);
          const bytes = await readPrivateAssetImage(
            userId,
            image.outputKey,
            image.outputHash
          );
          const file = join(
            directory,
            `image.${image.mimeType.split("/")[1].replace("jpeg", "jpg")}`
          );
          await writeFile(file, bytes, { mode: 0o600 });
          await jimengCommand(
            [
              "node",
              "create",
              "--project-id",
              jimengProjectId,
              "--key",
              key,
              "--type",
              type,
              "--name",
              ref.alias,
              "--asset",
              `file:${file}`,
            ],
            { timeoutMs: 240_000 }
          );
        },
      });
    }
  for (const clip of clips)
    result.push({
      id: `clip:${clip.key}`,
      label: `分镜 ${clip.key}`,
      hash: clipHash(clip),
      run: (context) => writeClip(context, clip, board.version),
    });
  const order = clips.map((clip) => clip.key);
  result.push({
    id: "board",
    label: "分镜顺序",
    hash: stableHash(order),
    run: (context) =>
      writeBoard(context, `board/${prefix}`, `第 ${episode} 集`, order),
  });
  result.push({
    id: "verify",
    label: "读回核对",
    hash: stableHash(result.map((step) => [step.id, step.hash])),
    run: (context) => verify(context, prefix, clips),
  });
  return result;
}

export const clipHash = (clip: JimengCanvasClip) =>
  stableHash([
    JIMENG_CANVAS_MODEL,
    clip.prompt,
    clip.duration,
    clip.aspectRatio,
    clip.references.map((ref) => [ref.alias, cardOf(ref).key]),
  ]);

/** 读回画布上保存的提示词和选中的视频。节点不存在时返回 null。 */
async function readClip(jimengProjectId: string, key: string) {
  try {
    const { data } = await jimengCommand([
      "node",
      "get",
      "--project-id",
      jimengProjectId,
      "--key",
      key,
      "--full",
    ]);
    return {
      prompt: text(record(record(data.config).generation).prompt) ?? "",
      video: text(record(data.state).selectedAssetId),
    };
  } catch (error) {
    if (notFound(error)) return null;
    throw error;
  }
}

async function writeClip(
  { jimengProjectId, saved }: Context,
  clip: JimengCanvasClip,
  version: number
) {
  let stale: string | undefined;
  const before = saved.written[clip.key];
  if (before) {
    const current = await readClip(jimengProjectId, clip.key);
    if (current && stableHash(current.prompt) !== before) {
      saved.notes[clip.key] =
        `${clip.key} 在即梦画布上被改过，已保留画布上的内容，没有覆盖。`;
      return;
    }
    stale = current?.video;
  }
  try {
    await jimengCommand([
      "node",
      "create",
      "--project-id",
      jimengProjectId,
      "--key",
      clip.key,
      "--type",
      "video",
      "--name",
      `${clip.key} ${clip.title}`.trim(),
      "--model",
      JIMENG_CANVAS_MODEL,
      "--prompt",
      clip.prompt,
      ...clip.references.flatMap((ref) => [
        "--ref",
        `${ref.alias}=node:${cardOf(ref).key}`,
      ]),
      "--param",
      `duration=${clip.duration}`,
      "--param",
      `ratio=${clip.aspectRatio}`,
    ]);
  } catch (error) {
    if (error instanceof JimengCliError && error.reason === "GUARD_REJECTED") {
      saved.notes[clip.key] =
        `${clip.key} 正在即梦里生成，这次没有更新。出片后可以重新导入。`;
      return;
    }
    throw error;
  }
  delete saved.notes[clip.key];
  saved.sources[clip.key] = { version, hash: clipHash(clip), stale };
  delete saved.videos[clip.cardId];
  const written = (await readClip(jimengProjectId, clip.key))?.prompt;
  if (written) saved.written[clip.key] = stableHash(written);
}

async function writeScript(
  { jimengProjectId, saved, directory }: Context,
  episode: number,
  script: string
) {
  const target = ["--project-id", jimengProjectId, "--key", SCRIPT_KEY];
  const read = async (args: string[]) => {
    try {
      return (
        await jimengCommand(["script", "get", ...target, ...args, "--full"])
      ).data;
    } catch (error) {
      if (notFound(error)) return null;
      throw error;
    }
  };
  const edit = (args: string[]) =>
    jimengCommand([
      "script",
      "edit",
      ...target,
      "--episode",
      String(episode),
      ...args,
    ]);
  if (!(await read([])))
    await jimengCommand([
      "node",
      "create",
      ...target,
      "--type",
      "script",
      "--name",
      "剧本",
    ]);
  let current = await read(["--episode", String(episode)]);
  if (!current) {
    await edit(["--operation", "add_episode", "--title", `第 ${episode} 集`]);
    current = await read(["--episode", String(episode)]);
  }
  const content = text(current?.content)?.trim();
  if (content && content === script.trim()) return;
  const noteKey = `script:${episode}`;
  if (content && stableHash(content) !== saved.written[noteKey]) {
    saved.notes[noteKey] =
      `第 ${episode} 集剧本在即梦画布上被改过，已保留画布上的内容，没有覆盖。`;
    return;
  }
  const file = join(directory, "episode.txt");
  await writeFile(file, script, { mode: 0o600 });
  const assetId = text(current?.contentAssetId);
  const version = text(current?.contentVersion);
  await edit([
    "--operation",
    "save_episode",
    "--file",
    file,
    ...(content && assetId && version
      ? [
          "--expected-content-asset-id",
          assetId,
          "--expected-content-version",
          version,
        ]
      : []),
  ]);
  delete saved.notes[noteKey];
  const after = text(
    (await read(["--episode", String(episode)]))?.content
  )?.trim();
  if (after) saved.written[noteKey] = stableHash(after);
}

async function writeBoard(
  { jimengProjectId }: Context,
  key: string,
  title: string,
  order: string[]
) {
  const target = ["--project-id", jimengProjectId, "--key", key];
  const videos = order.flatMap((item) => ["--video", `node:${item}`]);
  let data: Record<string, unknown>;
  try {
    data = (await jimengCommand(["storyboard", "get", ...target, "--full"]))
      .data;
  } catch (error) {
    if (!notFound(error)) throw error;
    await jimengCommand([
      "storyboard",
      "create",
      ...target,
      "--title",
      title,
      ...videos,
    ]);
    return;
  }
  const before = Array.isArray(data.videoNodePippitAssetIDs)
    ? data.videoNodePippitAssetIDs.map(String)
    : [];
  await jimengCommand([
    "storyboard",
    "update",
    ...target,
    ...videos,
    ...(before.length
      ? before.flatMap((id) => ["--expected-video-id", id])
      : ["--input", '{"expectedVideoNodePippitAssetIDs":[]}']),
  ]);
}

/** 读回本集全部片段。少一段，或正文里的素材没绑上，都不算导入完成。 */
async function verify(
  { jimengProjectId, saved }: Context,
  prefix: string,
  clips: JimengCanvasClip[]
) {
  const found = new Map<string, Record<string, unknown>>();
  let cursor: string | undefined;
  for (let page = 0; page < 20; page++) {
    const { data } = await jimengCommand([
      "node",
      "list",
      "--project-id",
      jimengProjectId,
      "--type",
      "video",
      "--key",
      `${prefix}/`,
      "--config",
      "--full",
      "--limit",
      "100",
      ...(cursor ? ["--cursor", cursor] : []),
    ]);
    for (const item of Array.isArray(data.items) ? data.items : []) {
      const node = record(item);
      found.set(String(node.key), node);
    }
    cursor = text(data.nextCursor);
    if (!cursor) break;
  }
  for (const clip of clips) {
    const node = found.get(clip.key);
    if (!node) {
      delete saved.done[`clip:${clip.key}`];
      throw new WritingHttpError(
        `即梦画布上没有找到 ${clip.key}，请点“继续”重新写入这一段。`,
        409
      );
    }
    if (saved.notes[clip.key]) continue;
    const prompt = text(record(record(node.config).generation).prompt);
    const lost = clip.references.find(
      (ref) => !prompt?.includes(`{{${ref.alias}}}`)
    );
    if (lost) {
      delete saved.done[`clip:${clip.key}`];
      throw new WritingHttpError(
        `${clip.key} 的“${lost.alias}”没有绑定成功，请点“继续”重新写入这一段。`,
        409
      );
    }
  }
}

function progressOf(
  link: JimengCanvasLink,
  list: Step[],
  saved = savedOf(link)
): JimengImportProgress {
  const waiting = list.filter((step) => saved.done[step.id] !== step.hash);
  // 新建项目算一步。画板在导入完成后又改过时，提示还有内容没同步。
  const done = list.length - waiting.length + (link.jimengProjectId ? 1 : 0);
  const changed = link.status === "done" && waiting.length > 0;
  return {
    status: (changed ? "paused" : link.status) as JimengImportStatus,
    message: changed
      ? "画板在导入后有修改，点“继续”把变化同步到即梦。"
      : (link.message ?? undefined),
    url: link.url ?? undefined,
    done,
    total: list.length + 1,
    next: link.jimengProjectId ? waiting[0]?.label : "新建即梦项目",
    notes: Object.values(saved.notes),
  };
}

function view(
  loaded: Loaded,
  progress?: JimengImportProgress
): JimengCanvasCheck {
  const saved = savedOf(loaded.link);
  return {
    available: true,
    version: loaded.board.version,
    ready: loaded.ready,
    clips: loaded.clips.map((clip) => ({
      cardId: clip.cardId,
      title: clip.title,
      key: clip.key,
      duration: clip.duration,
      references: clip.references.length,
      issues: clip.issues,
      ...(loaded.link?.jimengProjectId &&
        sourceOf(saved, clip.key) && {
          video: saved.videos[clip.cardId] ?? "unchecked",
        }),
    })),
    ...(progress && { progress }),
  };
}

export function requireOwner(userId: string) {
  const issue = jimengCliAccessIssue(userId);
  if (issue) throw new WritingHttpError(issue, 403);
}

/**
 * 读取核对结果和导入进度。只读数据库，不调用即梦，也不扣积分。
 * 服务器上的即梦登录只属于一个账号，其他用户看不到入口。
 */
export async function readJimengCanvas(
  userId: string,
  projectId: string
): Promise<JimengCanvasCheck> {
  if (jimengCliAccessIssue(userId)) return { available: false };
  const loaded = await load(userId, projectId);
  return view(
    loaded,
    loaded.link
      ? progressOf(loaded.link, await steps(userId, projectId, loaded))
      : undefined
  );
}

/** 开始或继续导入。只登记状态，实际写入由 stepJimengImport 逐步完成。 */
export async function startJimengImport(
  userId: string,
  projectId: string,
  renew = false
): Promise<JimengCanvasCheck> {
  requireOwner(userId);
  const loaded = await load(userId, projectId);
  if (!loaded.ready)
    throw new WritingHttpError(
      loaded.clips.length
        ? "还有片段没有通过核对，请先按提示处理。"
        : "还没有视频卡片，请先完成分镜。",
      422
    );
  const { link, sourceKey, keys } = loaded;
  if (link?.status === "creating_unknown" && !renew)
    return readJimengCanvas(userId, projectId);
  // 重新新建时，同一作品的各集都要换到新项目。
  if (renew)
    await prisma.jimengCanvasLink.updateMany({
      where: { userId, sourceKey },
      data: {
        jimengProjectId: null,
        url: null,
        status: "paused",
        message: null,
        steps: asJson(emptySaved()),
      },
    });
  const shared =
    renew || link?.jimengProjectId
      ? undefined
      : await prisma.jimengCanvasLink.findFirst({
          where: { userId, sourceKey, jimengProjectId: { not: null } },
          select: { jimengProjectId: true, url: true },
        });
  const saved = { ...(renew ? emptySaved() : savedOf(link)), keys };
  const data = {
    sourceKey,
    status: "running",
    message: null,
    steps: asJson(saved),
    ...shared,
  };
  await prisma.jimengCanvasLink.upsert({
    where: { userId_projectId: { userId, projectId } },
    create: { userId, projectId, ...data },
    update: data,
  });
  return readJimengCanvas(userId, projectId);
}

export async function pauseJimengImport(userId: string, projectId: string) {
  requireOwner(userId);
  await prisma.jimengCanvasLink.updateMany({
    where: {
      userId,
      projectId,
      status: { in: ["running", "needs_login", "failed"] },
    },
    data: { status: "paused", message: null },
  });
  return readJimengCanvas(userId, projectId);
}

function stopOf(error: unknown): {
  status: JimengImportStatus;
  message: string;
} {
  if (error instanceof JimengCliError) {
    if (error.code === "AUTH_REQUIRED")
      return {
        status: "needs_login",
        message: "即梦登录已失效，重新授权后会从这一步继续。",
      };
    if (error.reason === "TARGET_NOT_FOUND")
      return {
        status: "failed",
        message:
          "即梦里找不到要写入的项目或素材，可能已被删除。可以先点“继续”，仍不行再重新新建项目。",
      };
    return {
      status: "failed",
      message: `即梦没有完成这一步（${error.reason ?? error.code}）。已写入的内容都保留，可以点“继续”重试。`,
    };
  }
  if (error instanceof WritingHttpError)
    return { status: "failed", message: error.message };
  log.error("即梦画布导入失败", {
    type: error instanceof Error ? error.name : typeof error,
  });
  return {
    status: "failed",
    message: "这一步没有完成，已写入的内容都保留，可以点“继续”重试。",
  };
}

async function createProject(
  link: JimengCanvasLink,
  title: string,
  cwd: string
) {
  // 新建项目没有防重复标识。先记成结果不明，成功后再改，中途断开也不会自动重建。
  await prisma.jimengCanvasLink.update({
    where: { id: link.id },
    data: {
      status: "creating_unknown",
      message: `新建即梦项目时中断了。请先在即梦里看看有没有《${title}》这个新项目，再决定是否重新新建。`,
    },
  });
  try {
    const { data } = await jimengCommand(["init", "--title", title], { cwd });
    const jimengProjectId = text(data.projectId);
    const url = text(data.url);
    if (!jimengProjectId) throw new JimengCliError("CLI_INVALID_RESPONSE");
    await prisma.jimengCanvasLink.update({
      where: { id: link.id },
      data: {
        jimengProjectId,
        // 只保存官方网页地址，页面会把它显示成链接。
        url: url?.startsWith("https://jimeng.jianying.com/") ? url : null,
        status: "running",
        message: null,
      },
    });
  } catch (error) {
    // 这两种情况没有到达即梦，可以放心重试。
    if (
      error instanceof JimengCliError &&
      ["AUTH_REQUIRED", "CLI_UNAVAILABLE"].includes(error.code)
    )
      await prisma.jimengCanvasLink.update({
        where: { id: link.id },
        data: stopOf(error),
      });
    else
      log.warn("新建即梦项目结果不明", {
        code: error instanceof JimengCliError ? error.code : "UNKNOWN",
      });
  }
}

/** 推进一步。画板和创作对话都调用它，同一时间只有一个请求能写入。 */
export async function stepJimengImport(
  userId: string,
  projectId: string
): Promise<JimengCanvasCheck> {
  requireOwner(userId);
  const claimed = await prisma.jimengCanvasLink.updateMany({
    where: {
      userId,
      projectId,
      status: "running",
      OR: [{ leaseUntil: null }, { leaseUntil: { lt: new Date() } }],
    },
    data: { leaseUntil: new Date(Date.now() + LEASE_MS) },
  });
  if (!claimed.count) return readJimengCanvas(userId, projectId);
  const directory = await mkdtemp(join(tmpdir(), "jimeng-canvas-"));
  try {
    const loaded = await load(userId, projectId);
    const link = loaded.link!;
    const saved = { ...savedOf(link), keys: loaded.keys };
    if (!loaded.ready)
      await prisma.jimengCanvasLink.update({
        where: { id: link.id },
        data: {
          status: "paused",
          message: "画板有修改，部分片段没有通过核对，请先按提示处理。",
        },
      });
    else if (!link.jimengProjectId)
      await createProject(link, loaded.board.document.name, directory);
    else {
      const list = await steps(userId, projectId, loaded);
      const step = list.find((item) => saved.done[item.id] !== item.hash);
      let stop: ReturnType<typeof stopOf> | undefined;
      if (step)
        try {
          await step.run({
            jimengProjectId: link.jimengProjectId,
            saved,
            directory,
          });
          saved.done[step.id] = step.hash;
        } catch (error) {
          stop = stopOf(error);
        }
      const finished = list.every((item) => saved.done[item.id] === item.hash);
      await prisma.jimengCanvasLink.update({
        where: { id: link.id },
        data: { steps: asJson(saved) },
      });
      // 作者在这一步进行时点了停止，状态已不是 running，不能改回来。
      if (stop || finished)
        await prisma.jimengCanvasLink.updateMany({
          where: { id: link.id, status: "running" },
          data: stop ?? { status: "done", message: null },
        });
    }
  } finally {
    await rm(directory, { recursive: true, force: true }).catch(() => {});
    await prisma.jimengCanvasLink.updateMany({
      where: { userId, projectId },
      data: { leaseUntil: null },
    });
  }
  return readJimengCanvas(userId, projectId);
}
