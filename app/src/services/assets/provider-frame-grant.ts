import { createHash, randomBytes } from "node:crypto";
import { constants } from "node:fs";
import { lstat, mkdir, open, unlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { AIServiceConfig } from "@/types";
import { isPrivateAsyncFrameModel } from "@/lib/async-video-settings";

const GRANT_TTL_MS = 15 * 60_000;
const MAX_FRAME_BYTES = 8 * 1024 * 1024;
const TOKEN = /^[a-f0-9]{64}$/;
const root = join(tmpdir(), "comic-private-provider-frames");

async function assertPrivateGrantDirectory() {
  const info = await lstat(root);
  if (
    !info.isDirectory() ||
    (info.mode & 0o077) !== 0 ||
    (process.getuid && info.uid !== process.getuid())
  )
    throw new Error("视频素材授权目录不可用");
}

function tokenPath(token: string) {
  return join(root, createHash("sha256").update(token).digest("hex"));
}

export async function issueProviderFrameGrant(
  bytes: Buffer,
  config: AIServiceConfig
) {
  if (!isPrivateAsyncFrameModel(config))
    throw new Error("当前视频模型无法使用该素材授权");
  if (
    bytes.length < 3 ||
    bytes.length > MAX_FRAME_BYTES ||
    bytes[0] !== 0xff ||
    bytes[1] !== 0xd8 ||
    bytes[2] !== 0xff
  )
    throw new Error("视频素材授权需要 8 MiB 内的 JPEG");
  const origin = new URL(
    process.env.APP_BASE_URL ||
      process.env.NEXT_PUBLIC_SITE_URL ||
      "https://comic.cloudsentryai.com"
  );
  if (origin.protocol !== "https:" || origin.username || origin.password)
    throw new Error("视频素材授权需要应用 HTTPS 地址");
  const token = randomBytes(32).toString("hex");
  const file = tokenPath(token);
  await mkdir(root, { recursive: true, mode: 0o700 });
  await assertPrivateGrantDirectory();
  await writeFile(file, bytes, { flag: "wx", mode: 0o600 });
  const revoke = () =>
    unlink(file).catch((error: NodeJS.ErrnoException) => {
      if (error.code !== "ENOENT") throw error;
    });
  const cleanup = setTimeout(() => void revoke().catch(() => {}), GRANT_TTL_MS);
  cleanup.unref();
  return {
    url: new URL(`/api/provider-frames/${token}`, origin.origin).href,
    revoke: async () => {
      try {
        await revoke();
      } finally {
        clearTimeout(cleanup);
      }
    },
  };
}

export async function readProviderFrameGrant(token: string, headOnly: boolean) {
  if (!TOKEN.test(token)) return null;
  try {
    await assertPrivateGrantDirectory();
    const file = await open(
      tokenPath(token),
      constants.O_RDONLY | constants.O_NOFOLLOW
    );
    try {
      const info = await file.stat();
      if (
        !info.isFile() ||
        info.size > MAX_FRAME_BYTES ||
        Date.now() - info.mtimeMs >= GRANT_TTL_MS
      )
        return null;
      return {
        size: info.size,
        bytes: headOnly ? null : new Uint8Array(await file.readFile()),
      };
    } finally {
      await file.close();
    }
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return null;
    throw error;
  }
}
