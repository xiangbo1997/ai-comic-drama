import { randomUUID } from "node:crypto";
import { constants } from "node:fs";
import {
  mkdir,
  chmod,
  writeFile,
  rename,
  open,
  unlink,
} from "node:fs/promises";
import path from "node:path";
import { prisma } from "@/lib/prisma";
import {
  BrowserStartZ,
  BrowserActionZ,
  BrowserProbeZ,
  BROWSER_CONNECTOR,
  BROWSER_DRIVER_VERSION,
  browserEnabled,
  browserAutoEnabled,
  browserCapability,
  BrowserVerificationViewZ,
} from "@/lib/short-video/browser";
import { invariant } from "@/lib/short-video/errors";
import { ScriptZ } from "@/lib/short-video/contracts";
import { receipt, json, dto, type Tx } from "../store";
import { accountSelect } from "../accounts";
const frameStates = ["SCAN_REQUIRED", "CONFIRM_IN_APP", "CHALLENGE"];
export async function ownedBrowserSession(
  userId: string,
  id: string,
  tx: Tx = prisma
) {
  const row = await tx.svBrowserSession.findFirst({
    where: { id, userId },
    include: { account: { select: accountSelect } },
  });
  invariant(row, 404, "NOT_FOUND", "扫码会话不存在");
  return row;
}
export async function readBrowserSession(userId: string, id: string) {
  const row = await ownedBrowserSession(userId, id);
  const jobs = await prisma.svBrowserJob.findMany({
    where: { sessionId: id, userId },
    orderBy: { createdAt: "desc" },
    take: 10,
    select: {
      id: true,
      kind: true,
      status: true,
      createdAt: true,
      updatedAt: true,
      errorCode: true,
      errorSummary: true,
      submissionStartedAt: true,
    },
  });
  const verificationJob =
    row.status === "CHALLENGE" &&
    !row.revokedAt &&
    row.loginExpiresAt > new Date()
      ? await prisma.svBrowserJob.findFirst({
          where: {
            sessionId: id,
            userId,
            kind: { in: ["LOGIN", "CHECK"] },
            status: "RUNNING",
          },
          orderBy: { createdAt: "desc" },
          select: { result: true },
        })
      : null;
  return dto({
    ...row,
    jobs,
    verification: (() => {
      if (
        row.status !== "CHALLENGE" ||
        row.revokedAt ||
        row.loginExpiresAt <= new Date()
      )
        return null;
      const parsed = BrowserVerificationViewZ.safeParse(
        (verificationJob?.result as Record<string, unknown> | null)
          ?.verification
      );
      return parsed.success ? parsed.data : null;
    })(),
    frameAvailable:
      !!row.frameUpdatedAt &&
      frameStates.includes(row.status) &&
      row.loginExpiresAt > new Date(),
    autoPublishingAvailable: browserAutoEnabled(),
    driverVersion: BROWSER_DRIVER_VERSION,
  });
}
export async function listBrowserSessions(userId: string) {
  if (!browserEnabled())
    return { enabled: false, autoPublishingAvailable: false, items: [] };
  const rows = await prisma.svBrowserSession.findMany({
    where: { userId },
    orderBy: { createdAt: "desc" },
    take: 20,
    select: { id: true },
  });
  return {
    enabled: true,
    autoPublishingAvailable: browserAutoEnabled(),
    items: await Promise.all(rows.map((r) => readBrowserSession(userId, r.id))),
  };
}
async function idle(tx: Tx, sessionId: string) {
  invariant(
    !(await tx.svBrowserJob.findFirst({
      where: {
        sessionId,
        status: { in: ["PENDING", "RUNNING", "SUBMITTED", "UNKNOWN"] },
      },
    })),
    409,
    "BROWSER_BUSY",
    "当前会话有任务或未知发布结果，请先核对原任务"
  );
}
export async function startBrowserSession(userId: string, raw: unknown) {
  const input = BrowserStartZ.parse(raw);
  invariant(
    browserEnabled(),
    409,
    "BROWSER_DISABLED",
    "浏览器接入尚未启用，请联系管理员完成部署"
  );
  const ref = await receipt(userId, "browser:start", input, async (tx) => {
    invariant(
      (await tx.svBrowserSession.count({
        where: { userId, revokedAt: null },
      })) < 5,
      409,
      "BROWSER_LIMIT",
      "最多保留5个浏览器绑定，请先撤销不用的会话"
    );
    const account = await tx.svAccount.create({
      data: {
        userId,
        platform: "DOUYIN",
        displayName: input.displayName,
        externalAccountId: `browser-pending:${randomUUID()}`,
        mode: "BROWSER",
        status: "PENDING",
        connectorId: BROWSER_CONNECTOR,
        capabilitySnapshot: json(browserCapability),
      },
    });
    const session = await tx.svBrowserSession.create({
      data: {
        userId,
        accountId: account.id,
        consentAt: new Date(),
        loginExpiresAt: new Date(Date.now() + 600000),
      },
    });
    await tx.svBrowserJob.create({
      data: {
        userId,
        sessionId: session.id,
        kind: "LOGIN",
        requestId: input.requestId,
      },
    });
    return { id: session.id };
  });
  return readBrowserSession(userId, ref.id);
}
export async function controlBrowserSession(
  userId: string,
  id: string,
  raw: unknown
) {
  const input = BrowserActionZ.parse(raw);
  await receipt(userId, `browser:${id}:action`, input, async (tx) => {
    const s = await ownedBrowserSession(userId, id, tx);
    invariant(
      s.version === input.expectedVersion &&
        (!s.revokedAt || input.action === "refresh_login")
    );
    if (input.action === "revoke") {
      await tx.svBrowserJob.updateMany({
        where: {
          sessionId: id,
          kind: "VERIFY",
          status: { in: ["PENDING", "RUNNING", "UNKNOWN"] },
        },
        data: {
          status: "CANCELLED",
          payload: {},
          leaseToken: null,
          leaseUntil: null,
        },
      });
      await tx.svBrowserSession.update({
        where: { id },
        data: {
          status: "REVOKED",
          revokedAt: new Date(),
          automationAllowedAt: null,
          frameUpdatedAt: null,
          version: { increment: 1 },
        },
      });
      await tx.svAccount.update({
        where: { id: s.accountId },
        data: {
          status: "REVOKED",
          disabledAt: new Date(),
          credentialCiphertext: null,
          credentialIv: null,
          version: { increment: 1 },
        },
      });
      await tx.svBrowserJob.updateMany({
        where: { sessionId: id, status: "PENDING" },
        data: { status: "CANCELLED" },
      });
    } else if (input.action === "disable_auto") {
      await tx.svBrowserSession.update({
        where: { id },
        data: { automationAllowedAt: null, version: { increment: 1 } },
      });
    } else if (input.action === "enable_auto") {
      invariant(
        browserAutoEnabled() &&
          s.status === "CONNECTED" &&
          s.validatedAt &&
          s.verifiedDriverVersion === BROWSER_DRIVER_VERSION,
        409,
        "BROWSER_NOT_VALIDATED",
        "请先本人扫码并完成当前版本的上传草稿验证；管理员也需启用浏览器发布开关"
      );
      await tx.svBrowserSession.update({
        where: { id },
        data: { automationAllowedAt: new Date(), version: { increment: 1 } },
      });
    } else {
      invariant(browserEnabled(), 409, "BROWSER_DISABLED", "浏览器接入已关闭");
      // 检查正在扫码的任务只读取当前进度；重建浏览器会丢失手机刚确认的登录。
      if (
        input.action === "check" &&
        (await tx.svBrowserJob.findFirst({
          where: {
            sessionId: id,
            kind: { in: ["LOGIN", "CHECK"] },
            status: { in: ["PENDING", "RUNNING"] },
          },
        }))
      )
        return { id };
      invariant(
        !(await tx.svBrowserJob.findFirst({
          where: {
            sessionId: id,
            kind: { in: ["PROBE", "PUBLISH"] },
            status: { in: ["PENDING", "RUNNING", "SUBMITTED"] },
          },
        })),
        409,
        "BROWSER_BUSY",
        "有待处理的上传/发布任务，请先暂停或核对原任务"
      );
      await tx.svBrowserJob.updateMany({
        where: {
          sessionId: id,
          kind: { in: ["LOGIN", "CHECK", "VERIFY"] },
          status: { in: ["PENDING", "RUNNING"] },
        },
        data: {
          status: "CANCELLED",
          leaseToken: null,
          leaseUntil: null,
          payload: {},
        },
      });
      await tx.svBrowserSession.update({
        where: { id },
        data: {
          status: "WAITING_WORKER",
          revokedAt: null,
          consentAt: new Date(),
          loginExpiresAt: new Date(Date.now() + 600000),
          frameUpdatedAt: null,
          automationAllowedAt: null,
          validatedAt: null,
          verifiedDriverVersion: null,
          errorCode: null,
          errorSummary: null,
          version: { increment: 1 },
        },
      });
      await tx.svAccount.update({
        where: { id: s.accountId },
        data: {
          disabledAt: null,
          status: "PENDING",
          version: { increment: 1 },
        },
      });
      await tx.svBrowserJob.create({
        data: {
          userId,
          sessionId: id,
          kind: input.action === "check" ? "CHECK" : "LOGIN",
          requestId: input.requestId,
        },
      });
    }
    return { id };
  });
  if (input.action === "revoke") await removeBrowserFrame(id);
  return readBrowserSession(userId, id);
}
export async function probeBrowserUpload(
  userId: string,
  id: string,
  raw: unknown
) {
  const input = BrowserProbeZ.parse(raw);
  invariant(browserEnabled(), 409, "BROWSER_DISABLED", "浏览器接入已关闭");
  await receipt(userId, `browser:${id}:probe`, input, async (tx) => {
    const s = await ownedBrowserSession(userId, id, tx);
    invariant(
      s.version === input.expectedVersion &&
        s.status === "CONNECTED" &&
        !s.revokedAt,
      409,
      "BROWSER_LOGIN_REQUIRED",
      "请先扫码连接账号"
    );
    await idle(tx, id);
    const artifact = await tx.svArtifact.findFirst({
      where: {
        id: input.artifactId,
        userId,
        kind: "VIDEO",
        verifiedAt: { not: null },
        archivedAt: null,
        video: { archivedAt: null },
      },
    });
    invariant(artifact, 404, "NOT_FOUND", "请选择自己的已验证成片");
    const video = await tx.svVideo.findFirstOrThrow({
      where: { id: artifact.videoId, userId },
      include: { currentScriptVersion: true },
    });
    const script = video.currentScriptVersion
      ? ScriptZ.parse(video.currentScriptVersion.content)
      : null;
    await tx.svBrowserJob.create({
      data: {
        userId,
        sessionId: id,
        kind: "PROBE",
        requestId: input.requestId,
        payload: json({
          artifactId: artifact.id,
          sha256: artifact.sha256,
          title: script?.title || video.title,
          text: script?.suggestedCaption || "",
          hashtags: script?.hashtags || [],
          aiGenerated: true,
          commercial: false,
        }),
      },
    });
    await tx.svBrowserSession.update({
      where: { id },
      data: {
        validatedAt: null,
        automationAllowedAt: null,
        verifiedDriverVersion: null,
        version: { increment: 1 },
      },
    });
    return { id };
  });
  return readBrowserSession(userId, id);
}
function framePath(id: string) {
  invariant(/^[a-zA-Z0-9_-]{10,100}$/.test(id));
  const root = path.resolve(
    process.env.SHORT_VIDEO_BROWSER_FRAME_DIR ||
      path.join(process.cwd(), ".private/short-video-browser")
  );
  const publicDir = path.resolve(process.cwd(), "public");
  invariant(
    root !== publicDir && !root.startsWith(publicDir + path.sep),
    500,
    "PRIVATE_STORAGE_REQUIRED",
    "二维码存储必须位于私有目录"
  );
  return { root, file: path.join(root, `${id}.png`) };
}
export async function saveBrowserFrame(id: string, data: Buffer) {
  invariant(data.length <= 1048576, 409, "FRAME_TOO_LARGE", "二维码截图过大");
  const { root, file } = framePath(id);
  await mkdir(root, { recursive: true, mode: 0o700 });
  await chmod(root, 0o700);
  const temp = `${file}.${randomUUID()}.tmp`;
  await writeFile(temp, data, { mode: 0o600, flag: "wx" });
  await rename(temp, file);
}
export async function removeBrowserFrame(id: string) {
  await unlink(framePath(id).file).catch((e) => {
    if (e.code !== "ENOENT") throw e;
  });
}
export async function readBrowserFrame(userId: string, id: string) {
  const s = await ownedBrowserSession(userId, id);
  invariant(
    browserEnabled() &&
      !s.revokedAt &&
      frameStates.includes(s.status) &&
      s.frameUpdatedAt &&
      s.loginExpiresAt > new Date() &&
      s.frameUpdatedAt.getTime() > Date.now() - 60000,
    404,
    "FRAME_UNAVAILABLE",
    "二维码已过期，请刷新登录"
  );
  const f = await open(
    framePath(id).file,
    constants.O_RDONLY | constants.O_NOFOLLOW
  );
  try {
    invariant((await f.stat()).size <= 1048576);
    return await f.readFile();
  } finally {
    await f.close();
  }
}
