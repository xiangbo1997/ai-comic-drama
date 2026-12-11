import { createHash, randomUUID } from "node:crypto";
import {
  link,
  mkdir,
  open,
  readFile,
  realpath,
  stat,
  unlink,
} from "node:fs/promises";
import path from "node:path";
import sharp, { type Metadata } from "sharp";
import { safeDownload } from "@/lib/url-guard";

export const ASSET_IMAGE_MAX_BYTES = 20 * 1024 * 1024;
export const ASSET_IMAGE_MAX_PIXELS = 40_000_000;
export interface PrivateAssetImage {
  objectKey: string;
  contentHash: string;
  mimeType: string;
  width: number;
  height: number;
  byteSize: number;
  technicalStatus: "valid";
}
const hash = (value: Buffer | string) =>
  createHash("sha256").update(value).digest("hex");
const ownerDirectory = (userId: string) => hash(`asset-owner:${userId}`);
function privateRoot() {
  const configured = path.resolve(
    process.env.ASSET_PRIVATE_MEDIA_DIR ||
      path.join(process.cwd(), ".private", "assets")
  );
  const publicRoots = [
    path.join(process.cwd(), "public"),
    path.join(process.cwd(), "uploads"),
  ];
  if (
    publicRoots.some(
      (p) => configured === p || configured.startsWith(p + path.sep)
    )
  )
    throw new Error("资产私有目录不可位于公开目录");
  return configured;
}
export function privateAssetObjectBelongsToUser(
  userId: string,
  objectKey: string
): boolean {
  return (
    /^[a-f0-9]{64}\/[a-f0-9]{64}\.(png|jpg|webp)$/.test(objectKey) &&
    objectKey.split("/")[0] === ownerDirectory(userId)
  );
}
function resolveObject(userId: string, objectKey: string) {
  if (!/^[a-f0-9]{64}\/[a-f0-9]{64}\.(png|jpg|webp)$/.test(objectKey))
    throw new Error("无效资产路径");
  if (objectKey.split("/")[0] !== ownerDirectory(userId))
    throw new Error("没有资产文件访问权限");
  const root = privateRoot();
  return { root, file: path.join(root, objectKey) };
}
export async function inspectPrivateAssetImage(
  bytes: Buffer,
  declaredMime?: string
): Promise<Omit<PrivateAssetImage, "objectKey">> {
  if (!bytes.length || bytes.length > ASSET_IMAGE_MAX_BYTES)
    throw new Error("图片大小超出限制");
  let metadata: Metadata;
  try {
    const image = sharp(bytes, {
      limitInputPixels: ASSET_IMAGE_MAX_PIXELS,
      animated: false,
      failOn: "error",
    });
    metadata = await image.metadata();
    // 读取metadata不保证像素能完整解码；上传和AI输出均执行完整解码。
    await image.stats();
  } catch {
    throw new Error("图片无法完整解码或像素超出限制");
  }
  const mimeByFormat: Record<string, string> = {
    png: "image/png",
    jpeg: "image/jpeg",
    webp: "image/webp",
  };
  const mimeType = mimeByFormat[metadata.format ?? ""];
  if (
    !mimeType ||
    !metadata.width ||
    !metadata.height ||
    (metadata.pages ?? 1) > 1
  )
    throw new Error("不支持的图片类型");
  if (declaredMime && declaredMime.toLowerCase().split(";")[0] !== mimeType)
    throw new Error("图片实际类型与声明类型不一致");
  return {
    contentHash: hash(bytes),
    mimeType,
    width: metadata.width,
    height: metadata.height,
    byteSize: bytes.length,
    technicalStatus: "valid",
  };
}
export async function savePrivateAssetImage(
  userId: string,
  bytes: Buffer,
  declaredMime?: string
): Promise<PrivateAssetImage> {
  const metadata = await inspectPrivateAssetImage(bytes, declaredMime);
  const ext =
    metadata.mimeType === "image/jpeg"
      ? "jpg"
      : metadata.mimeType.split("/")[1];
  const objectKey = `${ownerDirectory(userId)}/${metadata.contentHash}.${ext}`;
  const { root, file } = resolveObject(userId, objectKey);
  await mkdir(path.dirname(file), { recursive: true, mode: 0o700 });
  const realRoot = await realpath(root),
    realParent = await realpath(path.dirname(file));
  if (!realParent.startsWith(realRoot + path.sep))
    throw new Error("无效资产路径");
  const temporary = `${file}.${process.pid}.${randomUUID()}.tmp`;
  try {
    const handle = await open(temporary, "wx", 0o600);
    try {
      await handle.writeFile(bytes);
      await handle.sync();
    } finally {
      await handle.close();
    }
    try {
      await link(temporary, file);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error;
      // 临时文件完整fsync后hard-link原子发布；并发同hash不能读到半写文件。
      await readPrivateAssetImage(userId, objectKey, metadata.contentHash);
    }
  } finally {
    await unlink(temporary).catch(() => {});
  }
  return { objectKey, ...metadata };
}
export async function readPrivateAssetImage(
  userId: string,
  objectKey: string,
  expectedHash?: string
): Promise<Buffer> {
  const { root, file } = resolveObject(userId, objectKey);
  const realRoot = await realpath(root),
    realFile = await realpath(file);
  if (!realFile.startsWith(realRoot + path.sep))
    throw new Error("无效资产路径");
  const size = (await stat(realFile)).size;
  if (size > ASSET_IMAGE_MAX_BYTES) throw new Error("资产文件校验失败");
  const bytes = await readFile(realFile);
  const objectHash = path.basename(file).split(".")[0];
  if (
    hash(bytes) !== objectHash ||
    (expectedHash && hash(bytes) !== expectedHash)
  )
    throw new Error("资产文件校验失败");
  return bytes;
}
export async function loadGeneratedAssetImage(output: string): Promise<Buffer> {
  const inline = output.match(
    /^data:(image\/(?:png|jpeg|webp));base64,([A-Za-z0-9+/=]+)$/
  );
  if (inline) {
    if (inline[2].length > Math.ceil(ASSET_IMAGE_MAX_BYTES / 3) * 4)
      throw new Error("图片大小超出限制");
    const bytes = Buffer.from(inline[2], "base64");
    await inspectPrivateAssetImage(bytes, inline[1]);
    return bytes;
  }
  if (!/^https?:\/\//.test(output)) throw new Error("不支持的生成图片地址");
  const result = await safeDownload(output, {
    maxBytes: ASSET_IMAGE_MAX_BYTES,
    timeoutMs: 120_000,
  });
  await inspectPrivateAssetImage(result.buffer);
  return result.buffer;
}
export async function privateAssetImageResponse(
  userId: string,
  objectKey: string,
  expectedHash: string,
  request: Request,
  mimeType: string
): Promise<Response> {
  const bytes = await readPrivateAssetImage(userId, objectKey, expectedHash);
  const headers = new Headers({
    "Content-Type": mimeType,
    "Cache-Control": "private, no-store",
    "X-Content-Type-Options": "nosniff",
    "Accept-Ranges": "bytes",
    Vary: "Cookie, Authorization",
  });
  const range = request.headers.get("range");
  let start = 0,
    end = bytes.length - 1,
    status = 200;
  if (range) {
    const match = range.match(/^bytes=(\d*)-(\d*)$/);
    if (!match || (!match[1] && !match[2])) {
      headers.set("Content-Range", `bytes */${bytes.length}`);
      return new Response(null, { status: 416, headers });
    }
    start = match[1]
      ? Number(match[1])
      : Math.max(0, bytes.length - Number(match[2]));
    end = match[1] && match[2] ? Math.min(Number(match[2]), end) : end;
    if (
      !Number.isSafeInteger(start) ||
      !Number.isSafeInteger(end) ||
      start > end ||
      start >= bytes.length
    ) {
      headers.set("Content-Range", `bytes */${bytes.length}`);
      return new Response(null, { status: 416, headers });
    }
    status = 206;
    headers.set("Content-Range", `bytes ${start}-${end}/${bytes.length}`);
  }
  headers.set("Content-Length", String(end - start + 1));
  return new Response(
    request.method === "HEAD"
      ? null
      : new Uint8Array(bytes.subarray(start, end + 1)),
    { status, headers }
  );
}
