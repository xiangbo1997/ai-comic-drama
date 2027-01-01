import { jimengCliAccessIssue } from "@/lib/jimeng-cli-settings";
import type { JimengAuth } from "@/lib/jimeng-canvas-plan";
import {
  JimengCliError,
  runJimengCommand,
} from "@/services/ai/providers/jimeng-cli-command";
import { WritingHttpError } from "@/services/screenplay/errors";

// 官方要求不要并发调用登录命令。网页只有一个进程，排队执行即可。
let queue: Promise<unknown> = Promise.resolve();
function serial<T>(run: () => Promise<T>): Promise<T> {
  const next = queue.then(run, run);
  queue = next.catch(() => {});
  return next;
}

function requireOwner(userId: string) {
  const issue = jimengCliAccessIssue(userId);
  if (issue) throw new WritingHttpError(issue, 403);
}

const FAULTS: Record<string, string> = {
  network_timeout: "连接即梦超时，请稍后重试。",
  network_connection_failed: "服务器连不上即梦，请稍后重试。",
  passport_server_error: "即梦的登录服务暂时出错，请稍后重试。",
  dns_resolution_failed: "服务器解析不了即梦的地址，请检查网络。",
  network_permission_denied: "服务器不允许访问即梦，请检查网络设置。",
  credential_store_permission_denied: "服务器没有权限读写即梦登录信息。",
  credential_store_unavailable: "服务器暂时无法保存即梦登录信息。",
  credential_store_corrupt: "服务器上的即梦登录信息已损坏。",
};

/** 网络和存储故障重新授权也没用，要和登录失效分开说明。 */
function fault(error: unknown): JimengAuth {
  if (error instanceof JimengCliError)
    return {
      state: "fault",
      message: FAULTS[error.reason ?? ""] ?? error.message,
    };
  throw error;
}

const waitResult = (reason?: string): JimengAuth => {
  if (reason === "authorization_wait_timeout") return { state: "waiting" };
  if (reason === "authorization_expired") return { state: "expired" };
  if (reason && /den(?:y|ied)|reject|cancel/u.test(reason))
    return { state: "denied" };
  return { state: "needed" };
};

/** 读取登录状态。waiting 为真时顺带续等作者正在确认的那一次授权。 */
export function readJimengAuth(
  userId: string,
  waiting = false
): Promise<JimengAuth> {
  requireOwner(userId);
  return serial(async () => {
    try {
      // 不带设备码时，命令会续等本机唯一一条有效授权。
      if (waiting)
        await runJimengCommand(["login", "--wait", "--timeout", "3s", "-j"], {
          timeoutMs: 30_000,
        });
      else await runJimengCommand(["status", "-j"], { timeoutMs: 30_000 });
      return { state: "ok" };
    } catch (error) {
      if (error instanceof JimengCliError && error.code === "AUTH_REQUIRED")
        return waiting ? waitResult(error.reason) : { state: "needed" };
      return fault(error);
    }
  });
}

/** 取授权链接。已有未过期的链接会直接复用；restart 用于过期或被拒绝之后。 */
export function beginJimengAuth(
  userId: string,
  restart = false
): Promise<JimengAuth> {
  requireOwner(userId);
  return serial(async () => {
    try {
      const { data } = await runJimengCommand(
        ["login", "--non-interactive", ...(restart ? ["--restart"] : []), "-j"],
        { timeoutMs: 30_000 }
      );
      if (data.status === "reused" || data.status === "logged_in")
        return { state: "ok" };
      const challenge = data.challenge as
        | { verificationUriComplete?: unknown; expiresAt?: unknown }
        | undefined;
      const url = challenge?.verificationUriComplete;
      const expiresAt = challenge?.expiresAt;
      if (
        typeof url !== "string" ||
        new URL(url).origin !== "https://jimeng.jianying.com" ||
        typeof expiresAt !== "string"
      )
        throw new JimengCliError("CLI_INVALID_RESPONSE");
      return { state: "waiting", url, expiresAt };
    } catch (error) {
      return fault(error);
    }
  });
}
