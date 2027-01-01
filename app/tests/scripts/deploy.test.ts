import { execFileSync, spawnSync } from "node:child_process";
import {
  chmodSync,
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

const app = process.cwd();
let root = "";

function put(path: string, content: string, executable = false) {
  const target = join(root, path);
  mkdirSync(dirname(target), { recursive: true });
  writeFileSync(target, content);
  if (executable) chmodSync(target, 0o755);
}
const read = (path: string) => readFileSync(join(root, path), "utf8").trim();
const git = (...args: string[]) =>
  execFileSync(
    "git",
    ["-c", "user.name=t", "-c", "user.email=t@example.com", ...args],
    { cwd: join(root, "source"), encoding: "utf8" }
  ).trim();

function commit(marker: string) {
  put("source/app/marker.txt", marker);
  git("add", "-A");
  git("commit", "-qm", marker);
  return git("rev-parse", "HEAD");
}

function deploy(args: string[] = [], env: Record<string, string> = {}) {
  const result = spawnSync("bash", ["app/deploy/deploy.sh", ...args], {
    cwd: join(root, "source"),
    encoding: "utf8",
    env: {
      ...process.env,
      PATH: `${join(root, "bin")}:${process.env.PATH}`,
      FAKE: root,
      LIVE_ROOT: join(root, "live"),
      RELEASES_DIR: join(root, "releases"),
      HEALTH_URL: "http://127.0.0.1:9/api/health",
      HEALTH_TIMEOUT_SEC: "2",
      SETTLE_SEC: "0",
      MIN_FREE_MB: "1",
      ...env,
    },
  });
  return { code: result.status, output: result.stdout + result.stderr };
}

/** 用假的服务管理、安装和健康检查命令，在临时目录完整走一遍发布脚本。 */
beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "deploy-script-"));
  put(
    "bin/systemctl",
    `#!/bin/bash
state="$FAKE/services"; mkdir -p "$state"
echo "$*" >> "$FAKE/calls"
case "$1" in
  show) case "$4" in
      LoadState) echo loaded;;
      ActiveState) [ -e "$state/$2.down" ] && echo failed || echo active;;
      MainPID) [ -e "$state/$2.down" ] && echo 0 || echo 1;;
      NRestarts) echo 0;;
    esac;;
  stop) touch "$state/$2.down";;
  start) rm -f "$state/$2.down";;
esac
`,
    true
  );
  put(
    "bin/pnpm",
    `#!/bin/bash
echo "pnpm $*" >> "$FAKE/calls"
[ "$*" = "db:migrate check" ] && [ -e "$FAKE/mismatch" ] && exit 1
case "$1" in
  install) mkdir -p node_modules;;
  build) mkdir -p .next/static; cp marker.txt .next/BUILD_ID; cp marker.txt ".next/static/$(cat marker.txt).js";;
  build:*) mkdir -p build; echo "// $(cat marker.txt)" > "build/\${1#build:}.cjs";;
esac
`,
    true
  );
  // 版本 broken 启动后不返回健康结果
  put(
    "bin/curl",
    `#!/bin/bash
grep -q broken "$FAKE/live/app/.next/BUILD_ID" && exit 7
printf '{"ok":true,"commit":"%s"}' "$(cat "$FAKE/live/app/.git-commit")"
`,
    true
  );
  for (const file of ["deploy/deploy.sh", "scripts/release-manifest.mjs"])
    cpSync(join(app, file), join(root, "source/app", file), {
      recursive: true,
    });
  put("source/app/deploy/backup.sh", 'echo backup >> "$FAKE/calls"\n');
  put("source/app/deploy/backup-verify.sh", 'echo verify >> "$FAKE/calls"\n');
  put("source/app/scripts/fetch-bgm.mjs", "");
  put("source/app/scripts/release-drain.mjs", "");
  put("source/app/scripts/db-push.mjs", 'export const SQL = ["prisma/a.sql"];');
  put("source/app/prisma/schema.prisma", "model A {}");
  put("source/app/prisma/a.sql", "SELECT 1;");
  put("source/app/public/bgm/README.md", "bgm");
  put("source/.gitignore", ".git-commit\n.env.local\n");
  git("init", "-q");

  put("live/app/.env.local", "SECRET=keep");
  put("live/app/public/uploads/a.png", "user file");
  put("live/app/.next/BUILD_ID", "v1");
  put("live/app/.next/static/v1.js", "v1");
  put("live/app/build/asset-worker.cjs", "// v1");
  put("live/app/node_modules/keep", "");
  put("live/app/.git-commit", commit("v1"));
});
afterEach(() => rmSync(root, { recursive: true, force: true }));

describe("发布脚本", { timeout: 60_000 }, () => {
  it("发布后线上是新版本，并写出可核对的清单", () => {
    const v1 = read("live/app/.git-commit");
    const v2 = commit("v2");
    const result = deploy();
    expect(result.output).toContain("发布完成");
    expect(result.code).toBe(0);
    expect(read("live/app/.git-commit")).toBe(v2);
    expect(read("live/app/.next/BUILD_ID")).toBe("v2");
    // 已打开的旧页面仍能取到旧静态文件；用户文件和配置不动
    expect(existsSync(join(root, "live/app/.next/static/v1.js"))).toBe(true);
    expect(read("live/app/public/uploads/a.png")).toBe("user file");
    expect(read("live/app/.env.local")).toBe("SECRET=keep");

    const manifest = JSON.parse(read("source/status/current-release.json"));
    expect(manifest).toMatchObject({
      commit: v2,
      buildId: "v2",
      rollbackCommit: v1,
      openItems: [],
    });
    expect(manifest.services).toHaveLength(3);
    expect(read("source/status/current-release.json")).not.toContain("SECRET");
    expect(
      readdirSync(join(root, "releases")).filter((n) => n.startsWith("stage"))
    ).toEqual([]);
  });

  it("新版本起不来时自动换回旧版本", () => {
    const v1 = read("live/app/.git-commit");
    commit("broken");
    const result = deploy();
    expect(result.code).toBe(1);
    expect(result.output).toContain("已换回旧版本并恢复运行");
    expect(read("live/app/.git-commit")).toBe(v1);
    expect(read("live/app/.next/BUILD_ID")).toBe("v1");
    expect(existsSync(join(root, "live/app/node_modules/keep"))).toBe(true);
    expect(existsSync(join(root, "source/status"))).toBe(false);
  });

  it("数据库结构变化必须明确确认，并先备份并核对备份再升级", () => {
    put("source/app/prisma/a.sql", "SELECT 2;");
    const v2 = commit("v2");
    const blocked = deploy();
    expect(blocked.code).toBe(1);
    expect(blocked.output).toContain("数据库结构有变化");
    expect(read("calls")).not.toContain("stop");

    expect(deploy([], { SCHEMA_CHANGED: "1" }).code).toBe(0);
    const calls = read("calls").split("\n");
    expect(calls.indexOf("backup")).toBeGreaterThan(0);
    expect(calls.indexOf("backup")).toBeLessThan(calls.indexOf("verify"));
    expect(calls.indexOf("verify")).toBeLessThan(
      calls.indexOf("pnpm db:migrate sync")
    );
    expect(read("live/app/.git-commit")).toBe(v2);
  });

  it("数据库结构对不上时，构建和备份之前就停下", () => {
    put("source/app/prisma/a.sql", "SELECT 2;");
    put("mismatch", "");
    commit("v2");
    const result = deploy([], { SCHEMA_CHANGED: "1" });
    expect(result.code).toBe(1);
    expect(result.output).toContain("线上和数据库都没有改动");
    expect(read("calls")).not.toMatch(/^(?:backup|stop|pnpm build)/m);
  });

  it("可以换回上一次发布前的版本，再回到新版本", () => {
    const v1 = read("live/app/.git-commit");
    commit("v2");
    expect(deploy().code).toBe(0);
    const back = deploy(["rollback"]);
    expect(back.output).toContain("回退完成");
    expect(back.code).toBe(0);
    expect(read("live/app/.git-commit")).toBe(v1);
    expect(read("live/app/.next/BUILD_ID")).toBe("v1");
  });

  it("后台异常、有未提交改动或只预演时不碰线上", () => {
    commit("v2");
    put("services/ai-comic-asset-worker.service.down", "");
    expect(deploy().output).toContain("请先排查再发布");
    rmSync(join(root, "services"), { recursive: true });

    expect(deploy([], { DRY_RUN: "1" }).output).toContain("没有改动线上");
    put("source/app/marker.txt", "dirty");
    expect(deploy().output).toContain("未提交的改动");
    expect(read("live/app/.next/BUILD_ID")).toBe("v1");
    expect(read("calls")).not.toMatch(/^stop/m);
  });
});
