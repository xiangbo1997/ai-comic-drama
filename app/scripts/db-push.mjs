#!/usr/bin/env node
/**
 * 同步数据库结构：先按 schema.prisma 执行 db push，再执行补充 SQL。
 *
 * 视频画板、视频审核和导演的部分表，以及若干部分索引，Prisma schema 无法或没有
 * 描述，只跑 db push 会让新环境缺表。以下 SQL 均可重复执行，顺序即依赖顺序。
 *
 * 用法：pnpm db:push [传给 prisma db push 的参数]
 *       pnpm db:push --sql-only   只补执行 SQL，不改 schema.prisma 管理的表
 *
 * 只给开发库和测试库用，线上用 pnpm db:migrate sync。数据库里有 schema.prisma 没有的表或字段时
 * 会停下，不删除。确认要删再加 --accept-data-loss。
 */
import { spawnSync } from "node:child_process";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const app = resolve(dirname(fileURLToPath(import.meta.url)), "..");

export const SUPPLEMENTARY_SQL = [
  "prisma/sql/credit-idempotency-index.sql",
  "prisma/sql/scene-character-indexes.sql",
  "prisma/migrations/20261209060000_video_board/migration.sql",
  "prisma/sql/video-board-generation.sql",
  "prisma/sql/video-board-optimize.sql",
  "prisma/sql/video-quality.sql",
  "prisma/sql/video-board-voice.sql",
  "prisma/sql/director-runs.sql",
  "prisma/migrations/20261228162000_director_runtime/migration.sql",
];

function prisma(args) {
  const result = spawnSync("pnpm", ["exec", "prisma", ...args], {
    cwd: app,
    stdio: "inherit",
  });
  if (result.status !== 0) process.exit(result.status ?? 1);
}

/** db push 会执行的删除。索引不算：补充 SQL 建的索引每次都会被删掉再建回来。 */
export const droppedByPush = (sql) =>
  [...sql.matchAll(/^.*\bDROP (?:TABLE|COLUMN|TYPE)\b.*$/gm)].map(([line]) =>
    line.trim()
  );

function stopIfDropping() {
  const { status, stdout, stderr } = spawnSync(
    "pnpm",
    [
      "exec",
      "prisma",
      "migrate",
      "diff",
      "--from-config-datasource",
      "--to-schema",
      "prisma/schema.prisma",
      "--script",
    ],
    { cwd: app, encoding: "utf8" }
  );
  if (status !== 0) {
    console.error(stderr);
    process.exit(status ?? 1);
  }
  const dropped = droppedByPush(stdout);
  if (!dropped.length) return;
  console.error(
    `数据库里有 schema.prisma 没有的内容，继续会删除它们，已停下，没有改动：\n${dropped.join("\n")}\n线上数据库请用 pnpm db:migrate sync。开发库确认要删，加 --accept-data-loss。`
  );
  process.exit(1);
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const args = process.argv.slice(2);
  if (!args.includes("--sql-only")) {
    if (!args.includes("--accept-data-loss")) stopIfDropping();
    prisma(["db", "push", ...args]);
  }
  for (const file of SUPPLEMENTARY_SQL) {
    console.log(`补充 SQL：${file}`);
    prisma(["db", "execute", "--file", file]);
  }
  console.log("数据库结构已同步。");
}
