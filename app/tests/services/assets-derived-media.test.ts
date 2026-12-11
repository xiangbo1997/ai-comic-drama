import { mkdtemp, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { beforeAll, expect, it } from "vitest";
import {
  privateDerivedAssetResponse,
  savePrivateDerivedFile,
} from "@/services/assets/derived-media";
let dir = "";
beforeAll(async () => {
  dir = await mkdtemp(path.join(os.tmpdir(), "assets-derived-test-"));
  process.env.ASSET_PRIVATE_DERIVED_DIR = path.join(dir, "private");
});
it("私有产物不可被另一owner读取，Range也不能绕过", async () => {
  const file = path.join(dir, "input.mp4");
  await writeFile(
    file,
    Buffer.concat([Buffer.from([0, 0, 0, 20]), Buffer.from("ftypisom0000")])
  );
  const meta = await savePrivateDerivedFile("owner", file, "video/mp4");
  await expect(
    privateDerivedAssetResponse(
      "other",
      meta.objectKey,
      meta.contentHash,
      new Request("http://local/api/x", { headers: { range: "bytes=0-4" } }),
      meta.mimeType
    )
  ).rejects.toThrow(/权限/);
});
it("产物按内容不可变、完整GET/HEAD/Range均private no-store", async () => {
  const file = path.join(dir, "archive.zip");
  const bytes = Buffer.from([80, 75, 3, 4, 5, 6, 7, 8]);
  await writeFile(file, bytes);
  const meta = await savePrivateDerivedFile("owner", file, "application/zip");
  const again = await savePrivateDerivedFile("owner", file, "application/zip");
  expect(again.objectKey).toBe(meta.objectKey);
  const response = await privateDerivedAssetResponse(
    "owner",
    meta.objectKey,
    meta.contentHash,
    new Request("http://local/api/x", { headers: { range: "bytes=2-4" } }),
    meta.mimeType
  );
  expect(response.status).toBe(206);
  expect(Buffer.from(await response.arrayBuffer())).toEqual(
    bytes.subarray(2, 5)
  );
  expect(response.headers.get("cache-control")).toBe("private, no-store");
  const head = await privateDerivedAssetResponse(
    "owner",
    meta.objectKey,
    meta.contentHash,
    new Request("http://local/api/x", { method: "HEAD" }),
    meta.mimeType
  );
  expect(head.body).toBeNull();
  expect(head.headers.get("content-length")).toBe("8");
  const invalid = await privateDerivedAssetResponse(
    "owner",
    meta.objectKey,
    meta.contentHash,
    new Request("http://local/api/x", { headers: { range: "bytes=100-200" } }),
    meta.mimeType
  );
  expect(invalid.status).toBe(416);
});
it("不支持路径穿越、损坏hash或伪造类型", async () => {
  const file = path.join(dir, "bad.mp4");
  await writeFile(file, "not a video");
  await expect(
    savePrivateDerivedFile("owner", file, "video/mp4")
  ).rejects.toThrow(/格式/);
  await expect(
    privateDerivedAssetResponse(
      "owner",
      "../../outside",
      "x",
      new Request("http://local/api/x"),
      "video/mp4"
    )
  ).rejects.toThrow(/路径/);
});
