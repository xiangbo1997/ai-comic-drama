import { execFile } from "node:child_process";
import { homedir } from "node:os";
import { join } from "node:path";

export type JimengCliErrorCode =
  | "AUTH_REQUIRED"
  | "CLI_UNAVAILABLE"
  | "CLI_TIMEOUT"
  | "CLI_ABORTED"
  | "CLI_OUTPUT_LIMIT"
  | "CLI_INVALID_ARGUMENT"
  | "CLI_INVALID_RESPONSE"
  | "CLI_FAILED"
  | "GENERATION_FAILED";

const ERROR_MESSAGES: Record<JimengCliErrorCode, string> = {
  AUTH_REQUIRED:
    "即梦尚未授权或授权已失效，请在视频画板的“导入即梦画布”里重新授权。",
  CLI_UNAVAILABLE: "即梦 CLI 不可用，请检查服务器安装路径和执行权限。",
  CLI_TIMEOUT: "即梦 CLI 等待超时；生成结果待核对，请续查原任务，勿重复提交。",
  CLI_ABORTED: "即梦 CLI 操作已中断；已提交的生成任务请继续查询，勿重复提交。",
  CLI_OUTPUT_LIMIT: "即梦 CLI 输出超出限制，结果待核对，请查询原任务。",
  CLI_INVALID_ARGUMENT: "即梦 CLI 调用参数不合法。",
  CLI_INVALID_RESPONSE:
    "即梦 CLI 返回无法识别的结果，请核对原任务，勿重复提交。",
  CLI_FAILED: "即梦 CLI 操作未成功，请检查账号权限与原任务状态，勿重复提交。",
  GENERATION_FAILED:
    "即梦生成任务未成功，请检查原任务的失败原因后再决定是否重新生成。",
};

export class JimengCliError extends Error {
  constructor(
    public readonly code: JimengCliErrorCode,
    /** 官方返回的原因代码，例如 authorization_expired。只用于判断下一步，不直接展示。 */
    public readonly reason?: string
  ) {
    super(ERROR_MESSAGES[code]);
    this.name = "JimengCliError";
  }
}

export interface JimengCommandOptions {
  signal?: AbortSignal;
  timeoutMs?: number;
  /** init 会在当前目录写绑定文件，需要放进临时目录执行。 */
  cwd?: string;
}

export interface JimengCommandResult<
  T extends Record<string, unknown> = Record<string, unknown>,
> {
  status: string;
  data: T;
  context?: Record<string, unknown>;
}

function record(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function processError(error: unknown): JimengCliError {
  const details = record(error) ? error : {};
  if (details.code === "ENOENT" || details.code === "EACCES")
    return new JimengCliError("CLI_UNAVAILABLE");
  if (details.code === "ABORT_ERR" || details.name === "AbortError")
    return new JimengCliError("CLI_ABORTED");
  if (details.code === "ERR_CHILD_PROCESS_STDIO_MAXBUFFER")
    return new JimengCliError("CLI_OUTPUT_LIMIT");
  if (details.code === "ETIMEDOUT" || details.killed === true)
    return new JimengCliError("CLI_TIMEOUT");
  return new JimengCliError("CLI_FAILED");
}

function parseResult(stdout: string, error: unknown): JimengCommandResult {
  let result: unknown;
  try {
    result = JSON.parse(stdout);
  } catch {
    throw error
      ? processError(error)
      : new JimengCliError("CLI_INVALID_RESPONSE");
  }
  if (!record(result) || typeof result.status !== "string")
    throw error
      ? processError(error)
      : new JimengCliError("CLI_INVALID_RESPONSE");
  const upstreamError = record(result.error) ? result.error : {};
  const details = record(upstreamError.details) ? upstreamError.details : {};
  const auth = record(details.auth) ? details.auth : {};
  // 官方 AUTH_FAILED 同时承载网络和存储故障；这类故障不能误导用户重新登录。
  if (upstreamError.code === "AUTH_FAILED" && typeof auth.reason === "string") {
    if (auth.reason === "network_timeout")
      throw new JimengCliError("CLI_TIMEOUT", auth.reason);
    if (
      [
        "network_connection_failed",
        "passport_server_error",
        "dns_resolution_failed",
        "network_permission_denied",
        "credential_store_permission_denied",
        "credential_store_unavailable",
        "credential_store_corrupt",
        "auth_dependency_failed",
      ].includes(auth.reason)
    )
      throw new JimengCliError("CLI_FAILED", auth.reason);
  }
  if (
    result.logged_in === false ||
    result.status === "not_logged_in" ||
    upstreamError.code === "AUTH_FAILED" ||
    upstreamError.code === "AUTH_REQUIRED"
  )
    throw new JimengCliError(
      "AUTH_REQUIRED",
      typeof auth.reason === "string" ? auth.reason : undefined
    );
  // CLI 外层也可能写 failed；只有无传输错误且 data 明确终态，才结束原任务。
  if (
    !result.error &&
    record(result.data) &&
    ["failed", "error", "canceled", "cancelled", "expired"].includes(
      String(result.data.status).toLowerCase()
    )
  )
    throw new JimengCliError("GENERATION_FAILED");
  if (result.error || ["error", "failed", "failure"].includes(result.status))
    throw new JimengCliError(
      "CLI_FAILED",
      typeof upstreamError.code === "string" ? upstreamError.code : undefined
    );
  // status 命令返回裸对象；其余 -j 命令使用信封。两种结果统一后交给上层。
  const data = "data" in result ? result.data : result;
  if (!record(data)) throw new JimengCliError("CLI_INVALID_RESPONSE");
  if (error) throw processError(error);
  return {
    status: result.status,
    data,
    ...(record(result.context) ? { context: result.context } : {}),
  };
}

/** 只接受服务端组装的参数；二进制路径不能来自用户请求或模型扩展配置。 */
export async function runJimengCommand<
  T extends Record<string, unknown> = Record<string, unknown>,
>(
  args: string[],
  options: JimengCommandOptions = {}
): Promise<JimengCommandResult<T>> {
  if (options.signal?.aborted) throw new JimengCliError("CLI_ABORTED");
  const timeout = options.timeoutMs ?? 60_000;
  if (
    !args.length ||
    args.some((arg) => typeof arg !== "string" || arg.includes("\0")) ||
    !Number.isFinite(timeout) ||
    timeout <= 0
  )
    throw new JimengCliError("CLI_INVALID_ARGUMENT");
  const binary =
    process.env.JIMENG_CLI_BINARY?.trim() ||
    join(homedir(), ".local/bin/jimeng-novel");
  return new Promise((resolve, reject) => {
    try {
      execFile(
        binary,
        args,
        {
          shell: false,
          encoding: "utf8",
          timeout,
          maxBuffer: 2 * 1024 * 1024,
          signal: options.signal,
          ...(options.cwd && { cwd: options.cwd }),
        },
        (error, stdout) => {
          try {
            resolve(parseResult(stdout, error) as JimengCommandResult<T>);
          } catch (failure) {
            reject(failure);
          }
        }
      );
    } catch (error) {
      // Node 的错误会附带完整命令与 stderr，不能原样抛给日志或浏览器。
      reject(processError(error));
    }
  });
}
