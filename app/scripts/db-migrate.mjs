#!/usr/bin/env node
/**
 * 数据库结构的版本管理。结构版本放在 prisma/migrate/，每个版本有升级和回退两份 SQL。
 *
 *   pnpm db:migrate status        查看数据库处于哪个版本
 *   pnpm db:migrate check         比对数据库与基线结构，列出差异，不改动
 *   pnpm db:migrate adopt         现有数据库接入版本管理，只写一条版本记录
 *   pnpm db:migrate up            升级到最新版本
 *   pnpm db:migrate sync          发布时使用：已接入就升级，没接入就执行 db:push
 *   pnpm db:migrate down          回退最近一个版本（基线不能回退）
 *   pnpm db:migrate new <名称>    按 schema.prisma 的改动生成新版本
 *   pnpm db:migrate rehearse [备份.sql.gz]   在临时库完整演练，不碰其他库
 *
 * 连接地址读 DATABASE_URL。rehearse 读 COMIC_POSTGRES_TEST_URL，只允许本机；new 不连数据库。
 */
import { spawnSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  writeFileSync,
} from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { config } from "dotenv";
import pg from "pg";

const app = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const root = join(app, "prisma/migrate");
export const versions = () =>
  readdirSync(root, { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .map(({ name }) => name)
    .sort();
/** 最新版本对应的 schema，用来生成下一个版本。 */
const SNAPSHOT = "prisma/migrate/schema.snapshot.prisma";
const BASELINE = versions()[0];
const sqlFile = (version, name) => join(root, version, name);

export async function connect(url) {
  const target = new URL(url);
  const schema = target.searchParams.get("schema") ?? "public";
  target.search = "";
  const client = new pg.Client({
    connectionString: target.toString(),
    options: `-c search_path=${schema}`,
  });
  await client.connect();
  return client;
}

async function withClient(url, run) {
  const client = await connect(url);
  try {
    return await run(client);
  } finally {
    await client.end();
  }
}

function prisma(url, args, { quiet = false } = {}) {
  const result = spawnSync(join(app, "node_modules/.bin/prisma"), args, {
    cwd: app,
    encoding: "utf8",
    env: { ...process.env, DATABASE_URL: url },
  });
  if (result.status !== 0)
    throw new Error(`prisma ${args.join(" ")} 失败\n${result.stderr}`);
  if (!quiet) process.stdout.write(result.stdout);
  return result.stdout;
}

function push(url) {
  const result = spawnSync("node", ["scripts/db-push.mjs"], {
    cwd: app,
    encoding: "utf8",
    env: { ...process.env, DATABASE_URL: url },
  });
  if (result.status !== 0) throw new Error(`db:push 失败\n${result.stderr}`);
}

/** 读取数据库结构的完整描述，用于比较两个库是否一致。 */
export async function describeSchema(client) {
  const { rows } = await client.query(`
    SELECT 'table ' || c.relname || '.' || a.attname AS name,
           format_type(a.atttypid, a.atttypmod)
             || CASE WHEN a.attnotnull THEN ' not null' ELSE '' END
             || coalesce(' default ' || pg_get_expr(d.adbin, d.adrelid), '') AS definition
      FROM pg_class c
      JOIN pg_attribute a ON a.attrelid = c.oid AND a.attnum > 0 AND NOT a.attisdropped
      LEFT JOIN pg_attrdef d ON d.adrelid = c.oid AND d.adnum = a.attnum
     WHERE c.relkind = 'r' AND c.relnamespace = current_schema()::regnamespace
    UNION ALL
    SELECT 'index ' || indexname, indexdef FROM pg_indexes WHERE schemaname = current_schema()
    UNION ALL
    SELECT 'constraint ' || conrelid::regclass || '.' || conname, pg_get_constraintdef(oid)
      FROM pg_constraint WHERE connamespace = current_schema()::regnamespace AND conrelid <> 0
    UNION ALL
    SELECT 'enum ' || t.typname, string_agg(e.enumlabel, ',' ORDER BY e.enumsortorder)
      FROM pg_type t JOIN pg_enum e ON e.enumtypid = t.oid
     WHERE t.typnamespace = current_schema()::regnamespace GROUP BY t.typname
    ORDER BY 1`);
  const schema = (await client.query("SELECT current_schema() AS name")).rows[0]
    .name;
  const plain = (text) =>
    text.replaceAll(`"${schema}".`, "").replaceAll(`${schema}.`, "");
  return new Map(
    rows
      .filter(
        ({ name, definition }) =>
          !`${name}${definition}`.includes("_prisma_migrations")
      )
      .map(({ name, definition }) => [plain(name), plain(definition)])
  );
}

/** 返回 actual 相对 expected 的差异，每条一行说明。 */
export function compareSchema(expected, actual) {
  const problems = [];
  for (const [name, definition] of expected) {
    if (!actual.has(name)) problems.push(`缺少 ${name}`);
    else if (actual.get(name) !== definition)
      problems.push(
        `${name} 不同：应为 ${definition}，实际 ${actual.get(name)}`
      );
  }
  for (const name of actual.keys())
    if (!expected.has(name)) problems.push(`多出 ${name}`);
  return problems;
}

/** 已执行的版本；没有接入版本管理时返回 null。 */
async function applied(client) {
  const { rows } = await client.query(
    `SELECT to_regclass(current_schema() || '."_prisma_migrations"') AS name`
  );
  if (!rows[0].name) return null;
  const history = await client.query(
    `SELECT migration_name AS name, finished_at AS finished FROM "_prisma_migrations"
      WHERE rolled_back_at IS NULL ORDER BY migration_name`
  );
  const unfinished = history.rows.find(({ finished }) => !finished);
  if (unfinished)
    throw new Error(`版本 ${unfinished.name} 执行到一半失败，请先按文档处理`);
  const names = history.rows.map(({ name }) => name);
  return names.includes(BASELINE)
    ? names.filter((name) => name >= BASELINE)
    : null;
}

/** 在一个事务里执行回退 SQL 并删除版本记录，失败则保持原样。 */
async function down(client) {
  const done = await applied(client);
  const latest = done?.at(-1);
  if (!latest) throw new Error("数据库还没有接入版本管理");
  if (latest === BASELINE) throw new Error("已经是基线版本，不能再回退");
  const file = sqlFile(latest, "down.sql");
  if (!existsSync(file)) throw new Error(`版本 ${latest} 没有回退 SQL`);
  await client.query("BEGIN");
  try {
    await client.query(readFileSync(file, "utf8"));
    await client.query(
      `DELETE FROM "_prisma_migrations" WHERE migration_name = $1`,
      [latest]
    );
    await client.query("COMMIT");
  } catch (error) {
    await client.query("ROLLBACK");
    throw error;
  }
  return latest;
}

function rehearsalUrl() {
  const url = process.env.COMIC_POSTGRES_TEST_URL;
  if (!url) throw new Error("请用 COMIC_POSTGRES_TEST_URL 指定本机测试数据库");
  if (!["localhost", "127.0.0.1", "[::1]"].includes(new URL(url).hostname))
    throw new Error("只能在本机数据库上演练");
  return url;
}

/** 建一个临时库，用完删除。 */
async function withTemporaryDatabase(base, run) {
  const name = `ai_comic_verify_migrate_${randomBytes(4).toString("hex")}`;
  const admin = new URL(base);
  admin.pathname = "/postgres";
  await withClient(admin.toString(), (client) =>
    client.query(`CREATE DATABASE "${name}"`)
  );
  const url = new URL(base);
  url.pathname = `/${name}`;
  try {
    return await run(url.toString());
  } finally {
    await withClient(admin.toString(), (client) =>
      client.query(`DROP DATABASE IF EXISTS "${name}" WITH (FORCE)`)
    );
  }
}

const describeUrl = (url) => withClient(url, describeSchema);

/** 基线版本的结构。在事务里建一个临时 schema 读取后回滚，不留任何内容。 */
async function baselineSchema(client) {
  const schema = `migrate_check_${randomBytes(4).toString("hex")}`;
  await client.query("BEGIN");
  try {
    await client.query(`CREATE SCHEMA "${schema}"`);
    await client.query(`SET LOCAL search_path = "${schema}"`);
    await client.query(
      readFileSync(sqlFile(BASELINE, "migration.sql"), "utf8")
    );
    return await describeSchema(client);
  } finally {
    await client.query("ROLLBACK");
  }
}

function expectSame(label, expected, actual) {
  const problems = compareSchema(expected, actual);
  if (problems.length)
    throw new Error(`${label}\n${problems.slice(0, 30).join("\n")}`);
  console.log(`通过：${label}`);
}

async function rehearse(backup) {
  const base = rehearsalUrl();
  const pushed = await withTemporaryDatabase(base, async (url) => {
    push(url);
    return describeUrl(url);
  });
  await withTemporaryDatabase(base, async (url) => {
    prisma(url, ["migrate", "deploy"], { quiet: true });
    expectSame(
      "空库按版本升级的结果与 db:push 一致",
      pushed,
      await describeUrl(url)
    );
    await upAndDown(url);
  });
  if (backup)
    await withTemporaryDatabase(base, async (url) => {
      restore(url, backup);
      const before = await describeUrl(url);
      expectSame(
        "备份的结构与基线一致",
        await withClient(url, baselineSchema),
        before
      );
      const counts = await countRows(url);
      prisma(url, ["migrate", "resolve", "--applied", BASELINE], {
        quiet: true,
      });
      prisma(url, ["migrate", "deploy"], { quiet: true });
      expectSame(
        "备份接入并升级后与 db:push 一致",
        pushed,
        await describeUrl(url)
      );
      await upAndDown(url);
      while ((await withClient(url, applied)).length > 1)
        await withClient(url, down);
      const after = await countRows(url);
      for (const [table, count] of counts)
        if (after.get(table) !== count)
          throw new Error(
            `${table} 升级并回退后行数从 ${count} 变成 ${after.get(table)}`
          );
      console.log(`通过：升级再回退后 ${counts.size} 张表行数不变`);
    });
  console.log("演练完成，临时库已删除。");
}

/** 逐个版本回退到基线，再升级回来，结构必须完全还原。 */
async function upAndDown(url) {
  const latest = await describeUrl(url);
  const undone = [];
  while ((await withClient(url, applied)).length > 1)
    undone.push(await withClient(url, down));
  expectSame(
    `回退 ${undone.length} 个版本后与基线一致`,
    await withClient(url, baselineSchema),
    await describeUrl(url)
  );
  prisma(url, ["migrate", "deploy"], { quiet: true });
  expectSame("回退后可以重新升级", latest, await describeUrl(url));
}

function restore(url, backup) {
  const target = new URL(url);
  target.search = "";
  const zipped = backup.endsWith(".gz");
  const result = spawnSync(
    "bash",
    [
      "-c",
      `set -o pipefail; ${zipped ? "gunzip -c" : "cat"} "$1" | psql -v ON_ERROR_STOP=1 -q "$2" >/dev/null`,
      "restore",
      backup,
      target.toString(),
    ],
    { encoding: "utf8" }
  );
  if (result.status !== 0) throw new Error(`还原备份失败\n${result.stderr}`);
}

const countRows = (url) =>
  withClient(url, async (client) => {
    const { rows } = await client.query(
      `SELECT tablename AS name FROM pg_tables
        WHERE schemaname = current_schema() AND tablename <> '_prisma_migrations'`
    );
    const counts = new Map();
    for (const { name } of rows) {
      const result = await client.query(`SELECT count(*) AS n FROM "${name}"`);
      counts.set(name, result.rows[0].n);
    }
    return counts;
  });

/**
 * 生成新版本：上一版 schema 快照到当前 schema.prisma 的差异，升级和回退各一份。
 * 不与数据库比较，否则补充 SQL 建的索引会被当作多余的删掉。
 */
function create(name) {
  if (!/^[a-z][a-z0-9_]*$/.test(name ?? ""))
    throw new Error(
      "名称只能用小写字母、数字和下划线，例如 add_billing_status"
    );
  const current = "prisma/schema.prisma";
  const diff = (from, to) =>
    prisma(
      "postgresql://unused@127.0.0.1/unused",
      ["migrate", "diff", "--from-schema", from, "--to-schema", to, "--script"],
      { quiet: true }
    );
  const stamp = new Date().toISOString().replace(/\D/g, "").slice(0, 14);
  const target = join(root, `${stamp}_${name}`);
  const up = diff(SNAPSHOT, current);
  const back = diff(current, SNAPSHOT);
  mkdirSync(target, { recursive: true });
  writeFileSync(join(target, "migration.sql"), up);
  writeFileSync(join(target, "down.sql"), back);
  copyFileSync(join(app, current), join(app, SNAPSHOT));
  console.log(`已生成 ${target}\n检查两份 SQL 后运行 pnpm db:migrate rehearse`);
}

async function adopt(url) {
  await withClient(url, async (client) => {
    if (await applied(client)) throw new Error("数据库已经接入版本管理");
    const problems = compareSchema(
      await baselineSchema(client),
      await describeSchema(client)
    );
    if (problems.length)
      throw new Error(
        `结构与基线不一致，没有接入。先运行 pnpm db:push 或人工处理：\n${problems.join("\n")}`
      );
  });
  prisma(url, ["migrate", "resolve", "--applied", BASELINE], { quiet: true });
  console.log(`已接入，当前版本 ${BASELINE}`);
}

async function status(url) {
  const done = await withClient(url, applied);
  if (!done) {
    console.log("还没有接入版本管理。");
    return;
  }
  for (const version of versions())
    console.log(`${done.includes(version) ? "已执行" : "待执行"} ${version}`);
}

async function main() {
  config({ path: join(app, ".env.local"), quiet: true });
  config({ path: join(app, ".env"), quiet: true });
  const [command, argument] = process.argv.slice(2);
  const url = process.env.DATABASE_URL;
  if (!["new", "rehearse"].includes(command) && !url)
    throw new Error("没有设置 DATABASE_URL");
  if (command === "status") await status(url);
  else if (command === "adopt") await adopt(url);
  else if (command === "new") create(argument);
  else if (command === "rehearse") await rehearse(argument);
  else if (command === "check") {
    const problems = await withClient(url, async (client) =>
      compareSchema(await baselineSchema(client), await describeSchema(client))
    );
    console.log(
      problems.length ? problems.join("\n") : "数据库结构与基线一致。"
    );
    if (problems.length) process.exitCode = 1;
  } else if (command === "sync") {
    if (await withClient(url, applied)) prisma(url, ["migrate", "deploy"]);
    else push(url);
  } else if (command === "up") {
    if (!(await withClient(url, applied))) {
      const empty = await withClient(url, describeSchema);
      if (empty.size)
        throw new Error("现有数据库要先运行 pnpm db:migrate adopt");
    }
    prisma(url, ["migrate", "deploy"]);
  } else if (command === "down") {
    console.log(`已回退 ${await withClient(url, down)}`);
  } else {
    throw new Error(
      "用法：pnpm db:migrate status | check | adopt | up | down | new <名称> | rehearse [备份]"
    );
  }
}

if (process.argv[1] === fileURLToPath(import.meta.url))
  await main().catch((error) => {
    console.error(error.message);
    process.exitCode = 1;
  });
