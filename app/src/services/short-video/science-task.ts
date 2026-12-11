import { readFile } from "node:fs/promises";
import path from "node:path";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { z } from "zod";

const execute = promisify(execFile);
const ProfileZ = z.object({
  userId: z.string(),
  enabled: z.boolean(),
  allowPaidCalls: z.boolean().default(true),
  timeZone: z.literal("Asia/Shanghai"),
  runAt: z.literal("09:00"),
  videosPerDay: z.literal(3),
  publicOrigin: z.string().url(),
});
const ItemZ = z.object({
  conceptKey: z.string().max(80),
  episode: z.number().int().positive(),
  status: z.string().max(50),
  videoId: z
    .string()
    .regex(/^[a-zA-Z0-9_-]+$/)
    .optional(),
  packageUrl: z.string().optional(),
  publicationId: z.string().optional(),
  publicationStatus: z.string().optional(),
  publicationError: z.string().optional(),
});
const StateZ = z.object({
  date: z.string(),
  errorCode: z.string().max(80).optional(),
  status: z.string().max(50),
  items: z.array(ItemZ).max(3),
});
type Schedule = {
  enabled: boolean;
  active: boolean;
  nextRunAt: string | null;
  running: boolean;
};
export type ScienceTask = NonNullable<
  Awaited<ReturnType<typeof readScienceTask>>
>;
async function json(file: string): Promise<unknown | undefined> {
  try {
    return JSON.parse(await readFile(file, "utf8"));
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return undefined;
    throw error;
  }
}
export async function systemSchedule(): Promise<Schedule> {
  const results = await Promise.all([
    execute(
      "/usr/bin/systemctl",
      [
        "show",
        "ai-comic-science-daily.timer",
        "-p",
        "ActiveState",
        "-p",
        "UnitFileState",
        "-p",
        "NextElapseUSecRealtime",
      ],
      { timeout: 2500, maxBuffer: 10000 }
    ),
    execute(
      "/usr/bin/systemctl",
      ["show", "ai-comic-science-daily.service", "-p", "ActiveState"],
      { timeout: 2500, maxBuffer: 10000 }
    ),
  ]);
  const values = Object.fromEntries(
    results[0].stdout
      .trim()
      .split("\n")
      .map((line) => {
        const i = line.indexOf("=");
        return [line.slice(0, i), line.slice(i + 1)];
      })
  );
  const next = Date.parse(values.NextElapseUSecRealtime || "");
  return {
    enabled: ["enabled", "enabled-runtime"].includes(values.UnitFileState),
    active: values.ActiveState === "active",
    nextRunAt: Number.isFinite(next) ? new Date(next).toISOString() : null,
    running: /ActiveState=(active|activating)\b/.test(results[1].stdout),
  };
}
function download(
  raw: string | undefined,
  origin: string,
  assetOrigin: string | undefined,
  userId: string
) {
  try {
    const u = new URL(raw!);
    const target = new URL(u.searchParams.get("url")!);
    if (
      u.origin !== new URL(origin).origin ||
      u.pathname !== "/api/download" ||
      u.username ||
      u.password ||
      !assetOrigin ||
      target.origin !== new URL(assetOrigin).origin ||
      target.username ||
      target.password ||
      !target.pathname.startsWith(
        new URL(assetOrigin).pathname.replace(/\/$/, "") +
          "/" +
          encodeURIComponent(userId) +
          "/videos/"
      )
    )
      return null;
    return u.pathname + u.search;
  } catch {
    return null;
  }
}
export async function readScienceTask(
  userId: string,
  options: {
    root?: string;
    now?: Date;
    schedule?: () => Promise<Schedule>;
    assetOrigin?: string;
  } = {}
) {
  const root = options.root || "/var/lib/ai-comic-science-daily";
  const raw = await json(path.join(root, "profile.json"));
  // 先核对归属，再读取任何作品、日期记录或系统信息。
  if (
    !raw ||
    typeof raw !== "object" ||
    !("userId" in raw) ||
    raw.userId !== userId
  )
    return null;
  const profile = ProfileZ.parse(raw);
  let schedule: Schedule | null = null;
  try {
    schedule = await (options.schedule || systemSchedule)();
  } catch {
    /* 系统状态未知时不把配置开关当作实际启用。 */
  }
  const enabled =
    profile.enabled &&
    profile.allowPaidCalls &&
    !!schedule?.enabled &&
    !!schedule.active;
  const today = new Intl.DateTimeFormat("en-CA", {
    timeZone: profile.timeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(options.now || new Date());
  const days = [];
  for (let offset = 0; offset < 14; offset++) {
    const date = new Date(Date.parse(today + "T12:00:00Z") - offset * 86400000)
      .toISOString()
      .slice(0, 10);
    const rawState = await json(path.join(root, date, "state.json"));
    if (!rawState && offset !== 0) continue;
    const state = rawState
      ? StateZ.parse(rawState)
      : {
          date,
          status: schedule?.running ? "STARTING" : "NOT_STARTED",
          items: [],
        };
    if (state.date !== date) throw Error("SCIENCE_STATE_DATE_MISMATCH");
    const rawBatch = await json(path.join(root, date, "batch.json"));
    const batch = rawBatch
      ? z
          .object({
            topics: z.array(
              z.object({ conceptKey: z.string(), title: z.string().max(100) })
            ),
          })
          .parse(rawBatch)
      : { topics: [] };
    days.push({
      date,
      errorSummary:
        "errorCode" in state &&
        state.errorCode === "SCIENCE_PLATFORM_EVIDENCE_MISSING"
          ? "未取得所选平台的有效作品引用，请核对选题来源或改用可读取的平台；没有用常青题冒充热门"
          : "errorCode" in state &&
              state.errorCode === "VISUAL_CAPABILITY_UNAVAILABLE"
            ? "所选机制缺少可用图解，须先开发并审核对应动画；不能用文字卡凑数"
            : null,
      status: state.status,
      ready: state.items.filter((x) => x.status === "READY").length,
      items: state.items.map((item) => ({
        publicationId: item.publicationId || null,
        publicationStatus: item.publicationStatus || null,
        publicationError: item.publicationError || null,
        episode: item.episode,
        status: item.status,
        title:
          batch.topics.find((t) => t.conceptKey === item.conceptKey)?.title ||
          `第${String(item.episode).padStart(3, "0")}集`,
        url:
          item.status === "READY" && item.videoId
            ? "/short-videos/" + item.videoId
            : null,
        packageUrl:
          item.status === "READY"
            ? download(
                item.packageUrl,
                profile.publicOrigin,
                options.assetOrigin || process.env.R2_PUBLIC_URL,
                userId
              )
            : null,
      })),
    });
  }
  const pointer = await json(path.join(root, "collection.json"));
  const collection = z
    .object({ videoId: z.string().regex(/^[a-zA-Z0-9_-]+$/) })
    .safeParse(pointer);
  return {
    series: "这东西，凭什么？",
    enabled,
    schedulerStatus:
      !profile.enabled || !profile.allowPaidCalls
        ? "PAUSED"
        : !schedule
          ? "UNKNOWN"
          : enabled
            ? "ENABLED"
            : "STOPPED",
    runAt: profile.runAt,
    timeZone: profile.timeZone,
    videosPerDay: profile.videosPerDay,
    nextRunAt: enabled ? schedule!.nextRunAt : null,
    today,
    collectionUrl: collection.success
      ? "/short-videos/" + collection.data.videoId
      : null,
    days,
  };
}
