import { execFileSync } from "node:child_process";
import {
  chmodSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { Readable } from "node:stream";
import { afterEach, beforeEach, expect, it } from "vitest";
// @ts-expect-error 纯 JS 脚本，没有类型声明
import { backupObjects } from "../../scripts/backup-objects.mjs";

let root = "";
const put = (path: string, content: string) => {
  mkdirSync(dirname(join(root, path)), { recursive: true });
  writeFileSync(join(root, path), content);
};
beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "backup-script-"));
});
afterEach(() => rmSync(root, { recursive: true, force: true }));

it("备份数据库、上传目录和私有素材，素材删除后备份仍在", () => {
  put("bin/docker", '#!/bin/bash\necho "$*"\n');
  chmodSync(join(root, "bin/docker"), 0o755);
  put(
    "app/.env.local",
    `DATABASE_URL="postgresql://u:p@localhost:5432/comic?schema=public"\nASSET_PRIVATE_DERIVED_DIR=${root}/videos\n`
  );
  put("app/public/uploads/a.png", "a");
  put("app/.private/assets/owner/one.png", "one");
  put("videos/owner/clip.mp4", "clip");
  const run = () =>
    execFileSync("bash", [join(process.cwd(), "deploy/backup.sh")], {
      encoding: "utf8",
      env: {
        ...process.env,
        PATH: `${root}/bin:${process.env.PATH}`,
        APP_DIR: join(root, "app"),
        BACKUP_DIR: join(root, "backup"),
      },
    });
  run();
  rmSync(join(root, "app/.private/assets/owner/one.png"));
  put("app/.private/assets/owner/two.png", "two");
  expect(run()).toContain("全部完成");

  const saved = join(root, "backup/private");
  expect(readdirSync(join(saved, "assets/owner")).sort()).toEqual([
    "one.png",
    "two.png",
  ]);
  expect(
    readFileSync(join(saved, "asset-derived/owner/clip.mp4"), "utf8")
  ).toBe("clip");
  expect(readdirSync(join(root, "backup")).sort()).toEqual([
    expect.stringMatching(/^db-.*\.sql\.gz$/),
    "private",
    expect.stringMatching(/^uploads-.*\.tar\.gz$/),
  ]);
});

it("对象存储只下载新增文件，单个失败不留半截文件，路径不能逃出备份目录", async () => {
  const objects: Record<string, string> = {
    "images/a.png": "aaa",
    "images/b.png": "bbb",
    "../escape": "x",
    "bad.png": "bad",
  };
  const downloads: string[] = [];
  const client = {
    send: async (command: { input: { Key?: string } }) => {
      const key = command.input.Key;
      if (!key)
        return {
          Contents: Object.entries(objects).map(([Key, body]) => ({
            Key,
            Size: body.length,
          })),
        };
      downloads.push(key);
      if (key === "bad.png") throw new Error("network");
      return { Body: Readable.from([objects[key]]) };
    },
  };
  put("objects/images/a.png", "aaa");
  const result = await backupObjects({
    client,
    bucket: "b",
    target: join(root, "objects"),
    reserved: 0,
  });
  expect(result).toEqual({
    downloaded: 1,
    kept: 1,
    failed: ["../escape", "bad.png"],
  });
  expect(downloads).toEqual(["images/b.png", "bad.png"]);
  expect(readdirSync(join(root, "objects"))).toEqual(["images"]);
});
