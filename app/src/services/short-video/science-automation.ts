import { access, mkdir, readFile, writeFile } from "node:fs/promises";
import { spawn } from "node:child_process";
import path from "node:path";
import { z } from "zod";
import { prisma } from "@/lib/prisma";
import {
  AutomationConfigZ,
  type AutomationConfig,
} from "@/lib/short-video/automation";
import { invariant } from "@/lib/short-video/errors";
import { stableHash } from "@/lib/short-video/hash";
import { snapshotSkills } from "./skills";
import { ensureAutomationPublication } from "./automation-publication";

const RuntimeZ = z.object({
  python: z.string().startsWith("/"),
  pythonPackages: z.string().startsWith("/"),
  scriptsDir: z.string().startsWith("/"),
  stateRoot: z.string().startsWith("/"),
  publicOrigin: z.string().url(),
});
const StateZ = z.object({
  date: z.string(),
  status: z.string(),
  errorCode: z.string().optional(),
  items: z
    .array(
      z.object({
        conceptKey: z.string(),
        episode: z.number().int(),
        status: z.string(),
        videoId: z.string().optional(),
        error: z.string().optional(),
      })
    )
    .max(3),
});
async function optionalJson(file: string) {
  try {
    return JSON.parse(await readFile(file, "utf8"));
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return null;
    throw error;
  }
}
export async function scienceRuntime() {
  const runtime = RuntimeZ.parse(
    await optionalJson(
      process.env.SHORT_VIDEO_SCIENCE_PROFILE ||
        "/var/lib/ai-comic-science-daily/profile.json"
    )
  );
  const bundle = path.resolve(process.cwd(), "build/science-daily.mjs");
  await Promise.all([
    access(bundle),
    access(runtime.python),
    access(runtime.pythonPackages),
    access(path.join(runtime.scriptsDir, "render.py")),
    access("/usr/bin/flock"),
    access("/usr/bin/timeout"),
  ]);
  return { ...runtime, bundle };
}
export async function validateScienceConfig(
  userId: string,
  config: AutomationConfig
) {
  try {
    await scienceRuntime();
  } catch {
    invariant(
      false,
      409,
      "SCIENCE_RUNTIME_UNAVAILABLE",
      "科普制作环境尚未就绪，请管理员构建 science-daily 并配置 Python 图解环境"
    );
  }
  if (config.scienceSkills.length)
    await snapshotSkills(prisma, userId, config.scienceSkills);
}

type Day = {
  id: string;
  automationId: string;
  localDate: string;
  config: unknown;
  automation: { userId: string };
};
export async function advanceScienceAutomation(day: Day, token: string) {
  invariant(
    /^[a-zA-Z0-9_-]+$/.test(day.automationId) &&
      /^\d{4}-\d{2}-\d{2}$/.test(day.localDate),
    409,
    "SCIENCE_STATE_PATH",
    "科普任务标识或日期不匹配"
  );
  const config = AutomationConfigZ.parse(day.config);
  const userId = day.automation.userId;
  const runtime = await scienceRuntime();
  const stateRoot = path.join(
    runtime.stateRoot,
    "automations",
    day.automationId
  );
  const dayRoot = path.join(stateRoot, day.localDate);
  await mkdir(dayRoot, { recursive: true, mode: 0o700 });
  const launchFile = path.join(dayRoot, "automation-launch.json");
  const state = StateZ.nullable().parse(
    await optionalJson(path.join(dayRoot, "state.json"))
  );
  const launch = (await optionalJson(launchFile)) as {
    pid: number | null;
    configHash: string;
    startedAt: string;
  } | null;
  invariant(
    !launch || launch.configHash === stableHash(config),
    409,
    "SCIENCE_CONFIG_CHANGED",
    "本批配置已变化，请核对原始科普任务；不会重新下单"
  );
  if (!launch) {
    const skills = await snapshotSkills(prisma, userId, config.scienceSkills);
    const profile = {
      ...runtime,
      enabled: true,
      userId,
      llmConfigId: config.llmConfigId,
      timeZone: config.timeZone,
      runAt: config.runAt,
      videosPerDay: 3,
      voiceId: "zh-CN-YunjianNeural",
      allowPaidCalls: true,
      stateRoot,
      automationId: day.automationId,
      localDate: day.localDate,
      workflow: config,
      ...(skills.length ? { skillSnapshot: skills } : {}),
    };
    const profileFile = path.join(dayRoot, "automation-profile.json");
    await writeFile(profileFile, JSON.stringify(profile), {
      flag: "wx",
      mode: 0o600,
    });
    const startedAt = new Date().toISOString();
    // 启动回执先落盘。崩溃导致pid未知时需核对，不因worker重启再次启动收费流程。
    await writeFile(
      launchFile,
      JSON.stringify({ pid: null, configHash: stableHash(config), startedAt }),
      { flag: "wx", mode: 0o600 }
    );
    const child = spawn(
      "/usr/bin/flock",
      [
        "--nonblock",
        "--no-fork",
        path.join(stateRoot, "runner.lock"),
        "/usr/bin/timeout",
        "--signal=TERM",
        "2700",
        process.execPath,
        runtime.bundle,
        `--profile=${profileFile}`,
      ],
      { detached: true, stdio: "ignore", cwd: process.cwd(), env: process.env }
    );
    await new Promise<void>((resolve, reject) => {
      child.once("spawn", resolve);
      child.once("error", reject);
    });
    await writeFile(
      launchFile,
      JSON.stringify({
        pid: child.pid,
        configHash: stableHash(config),
        startedAt,
      }),
      { mode: 0o600 }
    );
    child.unref();
    await prisma.svAutomationDay.updateMany({
      where: { id: day.id, leaseToken: token },
      data: { status: "PRODUCING" },
    });
    return;
  }
  if (state) {
    invariant(
      state.date === day.localDate,
      409,
      "SCIENCE_DATE_MISMATCH",
      "科普任务日期不匹配，请核对原始记录"
    );
    for (const [slot, item] of state.items.entries()) {
      const ready = item.status === "READY" && item.videoId;
      const saved = await prisma.svAutomationItem.upsert({
        where: { dayId_slot: { dayId: day.id, slot } },
        update: {
          ...(ready ? { videoId: item.videoId } : {}),
          status: ready
            ? "PACKAGE_READY"
            : item.status === "NEEDS_ATTENTION"
              ? "NEEDS_ATTENTION"
              : "RENDERING",
          errorSummary: item.error || null,
        },
        create: {
          automationId: day.automationId,
          dayId: day.id,
          slot,
          topicKey: stableHash({ conceptKey: item.conceptKey }),
          ideaId: `science:${item.conceptKey}`,
          videoId: ready ? item.videoId : null,
          status: ready
            ? "PACKAGE_READY"
            : item.status === "NEEDS_ATTENTION"
              ? "NEEDS_ATTENTION"
              : "RENDERING",
          errorSummary: item.error || null,
        },
      });
      if (ready && config.deliveryMode !== "PACKAGE") {
        const batch = (await optionalJson(
          path.join(dayRoot, "batch.json")
        )) as {
          topics: { title: string; caption: string; hashtags: string[] }[];
        } | null;
        const topic = batch?.topics[slot];
        invariant(
          topic,
          409,
          "SCIENCE_TOPIC_MISSING",
          "缺少本次科普稿件，请核对原始批次"
        );
        await ensureAutomationPublication(userId, saved, config, topic);
      }
    }
    if (["COMPLETED", "NEEDS_ATTENTION"].includes(state.status)) {
      const items = await prisma.svAutomationItem.findMany({
        where: { dayId: day.id },
      });
      const status =
        state.status === "NEEDS_ATTENTION"
          ? "NEEDS_ATTENTION"
          : items.some((item) => item.status === "WAITING_CONNECTION")
            ? "WAITING_CONNECTION"
            : items.some((item) => item.status === "AWAITING_REVIEW")
              ? "AWAITING_REVIEW"
              : "COMPLETED";
      await prisma.svAutomationDay.updateMany({
        where: { id: day.id, leaseToken: token },
        data: {
          status,
          errorCode: state.errorCode || null,
          errorSummary:
            state.status === "NEEDS_ATTENTION"
              ? state.errorCode === "SCIENCE_PLATFORM_EVIDENCE_MISSING"
                ? "未取得所选平台的有效作品引用，请核对选题来源或改用可读取的平台；没有用常青题冒充热门"
                : state.errorCode === "VISUAL_CAPABILITY_UNAVAILABLE"
                  ? "所选机制缺少可用图解，须先开发并审核对应动画；不能用文字卡凑数"
                  : "科普研究、图解或成片审核需要核对；原始回执和素材已保留，请勿重复下单"
              : null,
        },
      });
      return;
    }
  }
  let alive = false;
  if (launch.pid) {
    try {
      process.kill(launch.pid, 0);
      alive = true;
    } catch {
      /* 原进程已退出。 */
    }
  }
  invariant(
    alive && Date.now() - Date.parse(launch.startedAt) < 2800000,
    409,
    "SCIENCE_PROCESS_NEEDS_RECONCILIATION",
    "科普进程已退出或启动结果未知，原始回执与素材保留，请管理员核对；不会自动重做收费请求"
  );
}
