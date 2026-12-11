import { afterEach, beforeEach, expect, it } from "vitest";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import sharp from "sharp";
import {
  savePrivateAssetImage,
  readPrivateAssetImage,
  privateAssetImageResponse,
} from "@/services/assets/private-media";
let directory: string;
beforeEach(async () => {
  directory = await mkdtemp(path.join(tmpdir(), "asset-private-test-"));
  process.env.ASSET_PRIVATE_MEDIA_DIR = directory;
});
afterEach(async () => {
  delete process.env.ASSET_PRIVATE_MEDIA_DIR;
  await rm(directory, { recursive: true, force: true });
});
const image = () =>
  sharp({ create: { width: 64, height: 64, channels: 3, background: "red" } })
    .png()
    .toBuffer();
it("真实解码后保存私有hash对象，同内容幂等且不在public目录", async () => {
  const bytes = await image();
  const a = await savePrivateAssetImage("owner1", bytes, "image/png");
  const b = await savePrivateAssetImage("owner1", bytes, "image/png");
  expect(a).toEqual(b);
  expect(a.width).toBe(64);
  expect(a.objectKey).not.toContain("uploads");
  expect(
    await readPrivateAssetImage("owner1", a.objectKey, a.contentHash)
  ).toEqual(bytes);
});
it("禁止伪造MIME、非图片和跨用户objectKey", async () => {
  await expect(
    savePrivateAssetImage("owner1", await image(), "image/jpeg")
  ).rejects.toThrow("类型");
  await expect(
    savePrivateAssetImage("owner1", Buffer.from("not image"))
  ).rejects.toThrow("图片");
  const saved = await savePrivateAssetImage("owner1", await image());
  await expect(
    readPrivateAssetImage("owner2", saved.objectKey, saved.contentHash)
  ).rejects.toThrow("权限");
  await expect(
    readPrivateAssetImage("owner1", "../../etc/passwd")
  ).rejects.toThrow("路径");
});
it("批准后磁盘对象内容改变会按hash阻断，不静默读新内容", async () => {
  const saved = await savePrivateAssetImage("owner1", await image());
  await writeFile(
    path.join(directory, saved.objectKey),
    Buffer.from("tampered")
  );
  await expect(
    readPrivateAssetImage("owner1", saved.objectKey, saved.contentHash)
  ).rejects.toThrow("校验");
});
it("GET HEAD Range均为private/no-store，合法范围仅返回指定字节", async () => {
  const saved = await savePrivateAssetImage("owner1", await image());
  const response = await privateAssetImageResponse(
    "owner1",
    saved.objectKey,
    saved.contentHash,
    new Request("http://local.test", { headers: { range: "bytes=0-9" } }),
    saved.mimeType
  );
  expect(response.status).toBe(206);
  expect(response.headers.get("cache-control")).toBe("private, no-store");
  expect((await response.arrayBuffer()).byteLength).toBe(10);
  const head = await privateAssetImageResponse(
    "owner1",
    saved.objectKey,
    saved.contentHash,
    new Request("http://local.test", { method: "HEAD" }),
    saved.mimeType
  );
  expect((await head.arrayBuffer()).byteLength).toBe(0);
  const badRange = await privateAssetImageResponse(
    "owner1",
    saved.objectKey,
    saved.contentHash,
    new Request("http://local.test", { headers: { range: "bytes=999999-" } }),
    saved.mimeType
  );
  expect(badRange.status).toBe(416);
});
it("重复存储发现旧hash对象损坏时拒绝，不覆盖已引用文件", async () => {
  const bytes = await image();
  const saved = await savePrivateAssetImage("owner1", bytes);
  const target = path.join(directory, saved.objectKey);
  await writeFile(target, Buffer.from("tampered"));
  await expect(savePrivateAssetImage("owner1", bytes)).rejects.toThrow("校验");
  expect((await readFile(target)).toString()).toBe("tampered");
});

it("同用户同字节并发保存只发布完整对象，不出现半写hash误判", async () => {
  const bytes = await image();
  const results = await Promise.all(
    Array.from({ length: 8 }, () => savePrivateAssetImage("owner1", bytes))
  );
  expect(new Set(results.map((r) => r.objectKey)).size).toBe(1);
  expect(
    await readPrivateAssetImage(
      "owner1",
      results[0].objectKey,
      results[0].contentHash
    )
  ).toEqual(bytes);
});
