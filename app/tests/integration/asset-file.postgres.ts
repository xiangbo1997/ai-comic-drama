import { randomUUID } from "node:crypto";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import sharp from "sharp";
import { afterAll, expect, it } from "vitest";
import { AssetFileZ } from "@/lib/assets/file";
import { prisma } from "@/lib/prisma";
import { exportAssetFile, importAssetFile } from "@/services/assets/file";
import { readAsset, readAssetsByIds } from "@/services/assets/store";

afterAll(() => prisma.$disconnect());

it("资产文件在不同用户独立资产库保留设定和选中参考图，重试不重复保存", async () => {
  const key = randomUUID();
  const storage = await mkdtemp(join(tmpdir(), "asset-file-test-"));
  const previousDirectory = process.env.ASSET_PRIVATE_MEDIA_DIR;
  process.env.ASSET_PRIVATE_MEDIA_DIR = storage;
  try {
    const [first, second] = await Promise.all(
      ["sender", "receiver"].map((name) =>
        prisma.user.create({
          data: { email: `asset-file-${name}-${key}@test.invalid` },
        })
      )
    );
    const png = await sharp({
      create: { width: 10, height: 10, channels: 3, background: "#583311" },
    })
      .png()
      .toBuffer();
    const input = AssetFileZ.parse({
      format: "ai-comic-asset-library",
      version: 1,
      assets: [
        {
          kind: "prop",
          name: "钥匙",
          definition: { description: "黄铜钥匙" },
          variants: [
            {
              name: "主参考",
              role: "base",
              axes: {},
              image: { mimeType: "image/png", data: png.toString("base64") },
            },
            { name: "腐蚀", role: "derived", axes: { state: "腐蚀" } },
          ],
        },
      ],
    });
    const created = await importAssetFile(first.id, input, key);
    const source = await readAsset(first.id, created.items[0].id);
    const downloaded = await exportAssetFile(first.id, source.id);
    expect(JSON.parse(downloaded)).toEqual(input);
    await expect(exportAssetFile(second.id, source.id)).rejects.toThrow(
      "没有可下载的资产"
    );
    const imported = await importAssetFile(
      second.id,
      AssetFileZ.parse(JSON.parse(downloaded)),
      key
    );
    const retry = await importAssetFile(second.id, input, key);
    expect(retry).toEqual(imported);
    const target = await readAsset(second.id, imported.items[0].id);
    expect(target.id).not.toBe(source.id);
    expect(target.projectId).toBeUndefined();
    expect(target.revision.definition).toEqual(input.assets[0].definition);
    const base = target.revision.variants.find(({ role }) => role === "base");
    const derived = target.revision.variants.find(
      ({ role }) => role === "derived"
    );
    expect(base?.selectedMediaId).toBeTruthy();
    expect(derived?.parentMediaIds).toEqual([base?.selectedMediaId]);
    expect(base?.media[0].reviews).toEqual([]);
    expect(
      await readAssetsByIds(second.id, undefined, [source.id, target.id])
    ).toMatchObject({ items: [{ id: target.id }] });
  } finally {
    if (previousDirectory === undefined)
      delete process.env.ASSET_PRIVATE_MEDIA_DIR;
    else process.env.ASSET_PRIVATE_MEDIA_DIR = previousDirectory;
    await rm(storage, { recursive: true, force: true });
  }
});
