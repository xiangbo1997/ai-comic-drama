import { createHash, randomUUID } from "node:crypto";
import { createReadStream } from "node:fs";
import {
  chmod,
  copyFile,
  link,
  mkdir,
  open,
  realpath,
  stat,
  unlink,
} from "node:fs/promises";
import path from "node:path";
import { Readable } from "node:stream";
const MAX_DERIVED_BYTES = 2 * 1024 * 1024 * 1024;
const ownerHash = (userId: string) =>
  createHash("sha256").update(`asset-owner:${userId}`).digest("hex");
const formats: Record<string, string> = {
  "video/mp4": "mp4",
  "video/webm": "webm",
  "application/zip": "zip",
  "application/x-muse-reference": "ref",
};
function derivedRoot() {
  const dir = path.resolve(
    process.env.ASSET_PRIVATE_DERIVED_DIR ||
      path.join(process.cwd(), ".private", "asset-derived")
  );
  for (const pub of ["public", "uploads"]) {
    const p = path.join(process.cwd(), pub);
    if (dir === p || dir.startsWith(p + path.sep))
      throw new Error("私有产物目录不可位于公开目录");
  }
  return dir;
}
function resolveDerived(userId: string, objectKey: string) {
  if (
    !/^derived\/[a-f0-9]{64}\/[a-f0-9]{64}\.(mp4|webm|zip|ref)$/.test(objectKey)
  )
    throw new Error("无效产物路径");
  if (objectKey.split("/")[1] !== ownerHash(userId))
    throw new Error("没有产物文件访问权限");
  const root = derivedRoot();
  return { root, file: path.join(root, objectKey.slice("derived/".length)) };
}
async function hashFile(file: string) {
  const hash = createHash("sha256");
  for await (const chunk of createReadStream(file)) hash.update(chunk);
  return hash.digest("hex");
}
export interface PrivateDerivedFile {
  objectKey: string;
  contentHash: string;
  mimeType: string;
  byteSize: number;
}
export async function savePrivateDerivedFile(
  userId: string,
  sourcePath: string,
  mimeType: string
): Promise<PrivateDerivedFile> {
  const ext = formats[mimeType];
  if (!ext) throw new Error("不支持的派生产物格式");
  const info = await stat(sourcePath);
  if (!info.isFile() || !info.size || info.size > MAX_DERIVED_BYTES)
    throw new Error("派生产物大小超出限制");
  const handle = await open(sourcePath, "r");
  let header: Buffer;
  try {
    header = Buffer.alloc(16);
    await handle.read(header, 0, 16, 0);
  } finally {
    await handle.close();
  }
  const valid =
    ext === "ref"
      ? info.size <= 40 * 1024 * 1024
      : ext === "mp4"
        ? header.subarray(4, 8).toString() === "ftyp"
        : ext === "webm"
          ? header.subarray(0, 4).equals(Buffer.from([0x1a, 0x45, 0xdf, 0xa3]))
          : header.subarray(0, 4).equals(Buffer.from([0x50, 0x4b, 0x03, 0x04]));
  if (!valid) throw new Error("派生产物格式与声明不一致");
  const contentHash = await hashFile(sourcePath);
  const objectKey = `derived/${ownerHash(userId)}/${contentHash}.${ext}`;
  const { root, file } = resolveDerived(userId, objectKey);
  await mkdir(path.dirname(file), { recursive: true, mode: 0o700 });
  const parent = await realpath(path.dirname(file)),
    realRoot = await realpath(root);
  if (!parent.startsWith(realRoot + path.sep)) throw new Error("无效产物路径");
  const temp = path.join(parent, `.pending-${randomUUID()}`);
  try {
    await copyFile(sourcePath, temp);
    await chmod(temp, 0o600);
    if ((await hashFile(temp)) !== contentHash)
      throw new Error("产物复制校验失败");
    try {
      await link(temp, file);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error;
      await privateDerivedFilePath(userId, objectKey, contentHash);
    }
  } finally {
    await unlink(temp).catch(() => {});
  }
  return { objectKey, contentHash, mimeType, byteSize: info.size };
}
export async function privateDerivedFilePath(
  userId: string,
  objectKey: string,
  expectedHash: string
) {
  const { root, file } = resolveDerived(userId, objectKey);
  const realRoot = await realpath(root),
    realFile = await realpath(file);
  if (!realFile.startsWith(realRoot + path.sep))
    throw new Error("无效产物路径");
  const info = await stat(realFile);
  if (
    !info.isFile() ||
    info.size > MAX_DERIVED_BYTES ||
    (await hashFile(realFile)) !== expectedHash ||
    path.basename(file).split(".")[0] !== expectedHash
  )
    throw new Error("产物文件校验失败");
  return { file: realFile, size: info.size };
}
export async function privateDerivedAssetResponse(
  userId: string,
  objectKey: string,
  expectedHash: string,
  request: Request,
  mimeType: string
) {
  const { file, size } = await privateDerivedFilePath(
    userId,
    objectKey,
    expectedHash
  );
  const headers = new Headers({
    "Cache-Control": "private, no-store",
    Vary: "Cookie",
    "Content-Type": mimeType,
    "Accept-Ranges": "bytes",
    "X-Content-Type-Options": "nosniff",
  });
  if (mimeType.startsWith("application/") && objectKey.endsWith(".ref"))
    headers.set("Content-Disposition", "attachment");
  let start = 0,
    end = size - 1,
    status = 200;
  const range = request.headers.get("range");
  if (range) {
    const match = /^bytes=(\d*)-(\d*)$/.exec(range);
    if (!match || (!match[1] && !match[2]))
      return new Response(null, {
        status: 416,
        headers: {
          ...Object.fromEntries(headers),
          "Content-Range": `bytes */${size}`,
        },
      });
    if (!match[1]) start = Math.max(0, size - Number(match[2]));
    else {
      start = Number(match[1]);
      if (match[2]) end = Math.min(end, Number(match[2]));
    }
    if (
      !Number.isSafeInteger(start) ||
      !Number.isSafeInteger(end) ||
      start < 0 ||
      start >= size ||
      end < start
    )
      return new Response(null, {
        status: 416,
        headers: {
          ...Object.fromEntries(headers),
          "Content-Range": `bytes */${size}`,
        },
      });
    status = 206;
    headers.set("Content-Range", `bytes ${start}-${end}/${size}`);
  }
  headers.set("Content-Length", String(end - start + 1));
  const body =
    request.method === "HEAD"
      ? null
      : (Readable.toWeb(
          createReadStream(file, { start, end })
        ) as ReadableStream<Uint8Array>);
  return new Response(body, { status, headers });
}
