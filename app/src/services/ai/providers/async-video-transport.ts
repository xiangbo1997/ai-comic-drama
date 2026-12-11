import { isAbortError } from "../abort";

const MAX_VIDEO_BYTES = 128 * 1024 * 1024;

export function requestSignal(
  parent: AbortSignal | undefined,
  timeout: number
): AbortSignal {
  const timer = AbortSignal.timeout(timeout);
  return parent ? AbortSignal.any([parent, timer]) : timer;
}

export async function videoBytes(response: Response): Promise<Buffer> {
  const length = Number(response.headers.get("content-length"));
  const type = response.headers.get("content-type")?.split(";")[0].trim();
  if (
    length > MAX_VIDEO_BYTES ||
    (type && !["video/mp4", "application/octet-stream"].includes(type))
  ) {
    await response.body?.cancel();
    throw new Error("视频下载超出 128 MiB 上限或返回了非 MP4 内容");
  }
  const reader = response.body?.getReader();
  if (!reader) throw new Error("视频下载响应为空");
  const chunks: Uint8Array[] = [];
  let size = 0;
  try {
    while (true) {
      const item = await reader.read();
      if (item.done) break;
      size += item.value.byteLength;
      if (size > MAX_VIDEO_BYTES) throw new Error("视频下载超出 128 MiB 上限");
      chunks.push(item.value);
    }
  } finally {
    await reader.cancel().catch(() => undefined);
  }
  const bytes = Buffer.concat(chunks, size);
  // 200 HTML/JSON 及空响应不能作为成功成片落库；MP4 必须含文件类型头。
  if (bytes.length < 12 || bytes.toString("ascii", 4, 8) !== "ftyp")
    throw new Error("视频响应缺少有效 MP4 文件头");
  return bytes;
}

export function temporaryNetworkError(error: unknown): boolean {
  if (!(error instanceof Error)) return false;
  const code = (error.cause as { code?: string } | undefined)?.code;
  return (
    error instanceof TypeError ||
    isAbortError(error) ||
    error.name === "TimeoutError" ||
    /ECONN|ETIMEDOUT|EAI_AGAIN|UND_ERR_/.test(code || "")
  );
}
