#!/usr/bin/env node
/**
 * 把对象存储里的文件增量下载到本地目录，由 deploy/backup.sh 调用。
 *
 * 只下载本地没有或大小不同的文件，不删除本地已有的文件，不改动对象存储。
 * 用法：node --env-file=.env.local scripts/backup-objects.mjs <目录>
 */
import { createWriteStream } from "node:fs";
import { mkdir, rename, rm, stat, statfs } from "node:fs/promises";
import { dirname, resolve, sep } from "node:path";
import { pipeline } from "node:stream/promises";
import { fileURLToPath } from "node:url";
import {
  GetObjectCommand,
  ListObjectsV2Command,
  S3Client,
} from "@aws-sdk/client-s3";

/** 磁盘至少留这么多，避免备份把线上磁盘写满。 */
const RESERVED_BYTES = 5 * 1024 ** 3;

export async function backupObjects({
  client,
  bucket,
  target,
  reserved = RESERVED_BYTES,
}) {
  const root = resolve(target);
  await mkdir(root, { recursive: true });
  const result = { downloaded: 0, kept: 0, failed: [] };
  let token;
  do {
    const page = await client.send(
      new ListObjectsV2Command({ Bucket: bucket, ContinuationToken: token })
    );
    for (const { Key: key, Size: size = 0 } of page.Contents ?? []) {
      if (key.endsWith("/")) continue;
      const file = resolve(root, key);
      if (!file.startsWith(root + sep)) {
        result.failed.push(key);
        continue;
      }
      if ((await stat(file).catch(() => null))?.size === size) {
        result.kept++;
        continue;
      }
      const disk = await statfs(root);
      if (disk.bavail * disk.bsize - size < reserved)
        throw new Error("磁盘空间不足，对象存储备份已停止");
      const temporary = `${file}.tmp`;
      try {
        await mkdir(dirname(file), { recursive: true });
        const object = await client.send(
          new GetObjectCommand({ Bucket: bucket, Key: key })
        );
        await pipeline(object.Body, createWriteStream(temporary));
        await rename(temporary, file);
        result.downloaded++;
      } catch {
        await rm(temporary, { force: true });
        result.failed.push(key);
      }
    }
    token = page.NextContinuationToken;
  } while (token);
  return result;
}

if (
  process.argv[1] &&
  resolve(process.argv[1]) === fileURLToPath(import.meta.url)
) {
  const target = process.argv[2];
  const {
    R2_ENDPOINT,
    R2_ACCESS_KEY_ID,
    R2_SECRET_ACCESS_KEY,
    R2_BUCKET_NAME,
  } = process.env;
  if (!target || !R2_ENDPOINT || !R2_BUCKET_NAME)
    throw new Error("缺少目标目录或对象存储配置");
  const result = await backupObjects({
    target,
    bucket: R2_BUCKET_NAME,
    client: new S3Client({
      region: "auto",
      endpoint: R2_ENDPOINT,
      credentials: {
        accessKeyId: R2_ACCESS_KEY_ID ?? "",
        secretAccessKey: R2_SECRET_ACCESS_KEY ?? "",
      },
    }),
  });
  console.log(
    `对象存储：新增 ${result.downloaded} 个，已有 ${result.kept} 个，失败 ${result.failed.length} 个`
  );
  if (result.failed.length) process.exitCode = 1;
}
