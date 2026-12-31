#!/usr/bin/env node
/**
 * 同步数据库结构：先按 schema.prisma 执行 db push，再执行补充 SQL。
 *
 * 视频画板、视频审核和导演的部分表，以及若干部分索引，Prisma schema 无法或没有
 * 描述，只跑 db push 会让新环境缺表。以下 SQL 均可重复执行，顺序即依赖顺序。
 *
 * 用法：pnpm db:push [传给 prisma db push 的参数]
 *       pnpm db:push --sql-only   只补执行 SQL，不改 schema.prisma 管理的表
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

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const args = process.argv.slice(2);
  if (!args.includes("--sql-only")) prisma(["db", "push", ...args]);
  for (const file of SUPPLEMENTARY_SQL) {
    console.log(`补充 SQL：${file}`);
    prisma(["db", "execute", "--file", file]);
  }
  console.log("数据库结构已同步。");
}
