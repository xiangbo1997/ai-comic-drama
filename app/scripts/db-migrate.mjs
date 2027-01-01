#!/usr/bin/env node
/**
 * 数据库结构的版本管理。结构版本放在 prisma/migrate/，每个版本有升级和回退两份 SQL。
 *
 *   pnpm db:migrate status        查看数据库处于哪个版本
 *   pnpm db:migrate check         认出数据库在哪个版本，列出待执行的版本和差异，不改动
 *   pnpm db:migrate adopt         现有数据库接入版本管理，只写版本记录
 *   pnpm db:migrate up            升级到最新版本
 *   pnpm db:migrate sync          发布时使用：没接入就先接入，再只执行缺少的版本
 *   pnpm db:migrate down          回退最近一个版本（基线不能回退）
 *   pnpm db:migrate new <名称>    按 schema.prisma 的改动生成新版本
 *   pnpm db:migrate rehearse [备份.sql.gz]   在临时库完整演练，不碰其他库
 *
 * 升级在一个事务里执行，提交前核对原有的表、字段、索引和约束一样不少，否则整体撤销。
 * 确实要删除时用 ALLOW_DROP=<版本名> 指定那一个版本。
 *
 * 连接地址读 DATABASE_URL。rehearse 读 COMIC_POSTGRES_TEST_URL，只允许本机；new 不连数据库。
 */
import { spawnSync } from "node:child_process";
import { createHash, randomBytes, randomUUID } from "node:crypto";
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
  // 基线之前的零散记录只作存档，不参与判断。
  const history = await client.query(
    `SELECT migration_name AS name, finished_at AS finished FROM "_prisma_migrations"
      WHERE rolled_back_at IS NULL AND migration_name >= $1 ORDER BY migration_name`,
    [BASELINE]
  );
  const unfinished = history.rows.find(({ finished }) => !finished);
  if (unfinished)
    throw new Error(`版本 ${unfinished.name} 执行到一半失败，请先按文档处理`);
  const names = history.rows.map(({ name }) => name);
  return names.includes(BASELINE) ? names : null;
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

const readVersion = (version) =>
  readFileSync(sqlFile(version, "migration.sql"), "utf8");

/** 依次执行各版本后的结构。在事务里建一个临时 schema 读取后回滚，不留任何内容。 */
async function versionSchemas(client, names = versions()) {
  const schema = `migrate_check_${randomBytes(4).toString("hex")}`;
  const schemas = [];
  await client.query("BEGIN");
  try {
    await client.query(`CREATE SCHEMA "${schema}"`);
    await client.query(`SET LOCAL search_path = "${schema}"`);
    for (const name of names) {
      await client.query(readVersion(name));
      schemas.push(await describeSchema(client));
    }
    return schemas;
  } finally {
    await client.query("ROLLBACK");
  }
}

const baselineSchema = async (client) =>
  (await versionSchemas(client, [BASELINE]))[0];

const columnType = (definition) =>
  definition?.replace(/ default .*$/s, "").replace(/ not null$/, "");

/**
 * 认出没有版本记录的数据库处在哪个版本。
 *
 * 缺表、缺字段、字段类型不同算 problems，不能接入。多出的表（例如停用功能留下的历史数据）、
 * 索引、约束和默认值的差异算 notes，只列出来，不去改动。
 * 基线之后每个版本新增、修改、删除的内容必须完整对上，只有一部分时也算 problems。
 */
export function locateVersion(names, schemas, actual) {
  const baseline = schemas[0];
  const problems = [];
  const notes = [];
  const later = new Set();
  for (const [index, schema] of schemas.entries())
    if (index)
      for (const name of new Set([
        ...schemas[index - 1].keys(),
        ...schema.keys(),
      ]))
        if (schemas[index - 1].get(name) !== schema.get(name)) later.add(name);

  for (const [name, definition] of baseline) {
    if (later.has(name) || actual.get(name) === definition) continue;
    const found = actual.get(name);
    const serious = name.startsWith("table ")
      ? columnType(found) !== columnType(definition)
      : name.startsWith("enum ") &&
        !definition
          .split(",")
          .every((label) => found?.split(",").includes(label));
    (serious ? problems : notes).push(
      found === undefined
        ? `缺少 ${name}`
        : `${name} 不同：应为 ${definition}，实际 ${found}`
    );
  }

  const matches = (schema) =>
    [...later].filter((name) => actual.get(name) !== schema.get(name));
  let at = schemas.findLastIndex((schema) => !matches(schema).length);
  if (at < 0) {
    // 哪个版本都对不上：按差得最少的版本说明还差什么。
    const closest = schemas
      .map(matches)
      .sort((left, right) => left.length - right.length)[0];
    problems.push(
      `后续版本只执行了一部分，对不上的内容：${closest.join("、")}`
    );
    at = 0;
  }
  const known = new Set(schemas.flatMap((schema) => [...schema.keys()]));
  const tableOf = (name) =>
    /^(?:table|constraint) "?([^".]+)"?\./.exec(name)?.[1] ?? "";
  const knownTables = new Set([...known].map(tableOf).filter(Boolean));
  const extraTables = new Set();
  for (const [name, definition] of actual) {
    if (known.has(name)) continue;
    const table =
      tableOf(name) ||
      / ON (?:ONLY )?"?([^" (]+)"? /.exec(definition)?.[1] ||
      "";
    if (table && !knownTables.has(table)) extraTables.add(table);
    else notes.push(`多出 ${name}`);
  }
  return {
    recorded: names.slice(0, at + 1),
    pending: names.slice(at + 1),
    extraTables: [...extraTables].sort(),
    problems,
    notes,
  };
}

/** 现有数据库的情况：已记录的版本、待执行的版本和差异。不改动数据库。 */
async function inspect(client) {
  const names = versions();
  const done = await applied(client);
  if (done)
    return {
      adopted: true,
      recorded: done,
      pending: names.filter((name) => !done.includes(name)),
      extraTables: [],
      problems: [],
      notes: [],
    };
  const actual = await describeSchema(client);
  return {
    adopted: false,
    ...locateVersion(names, await versionSchemas(client, names), actual),
  };
}

function printInspection(state) {
  console.log(
    `${state.adopted ? "已接入版本管理，当前版本" : "还没有接入版本管理，结构对应版本"} ${state.recorded.at(-1)}`
  );
  console.log(
    state.pending.length
      ? `待执行：\n${state.pending.map((name) => `  ${name}`).join("\n")}`
      : "没有待执行的版本"
  );
  if (state.extraTables.length)
    console.log(
      `版本之外的 ${state.extraTables.length} 张表，原样保留：${state.extraTables.join("、")}`
    );
  if (state.notes.length)
    console.log(`其他差异，原样保留：\n  ${state.notes.join("\n  ")}`);
  if (state.problems.length)
    console.log(`不能升级：\n  ${state.problems.join("\n  ")}`);
}

/** 升级前后相比，消失或改了类型的结构。默认值、是否必填和枚举加值不算。 */
export function removedStructures(before, after) {
  return [...before.keys()].filter((name) => {
    const now = after.get(name);
    if (now === undefined) return true;
    if (name.startsWith("table "))
      return columnType(now) !== columnType(before.get(name));
    if (name.startsWith("enum "))
      return !before
        .get(name)
        .split(",")
        .every((label) => now.split(",").includes(label));
    return false;
  });
}

/** 结构比对看不出来的删数据语句。 */
export const deletesRows = (sql) =>
  /\b(?:TRUNCATE|DELETE\s+FROM)\b/i.test(
    sql.replace(/--.*$/gm, "").replace(/\/\*[\s\S]*?\*\//g, "")
  );

const HISTORY_TABLE = `CREATE TABLE IF NOT EXISTS "_prisma_migrations" (
  id varchar(36) PRIMARY KEY, checksum varchar(64) NOT NULL, finished_at timestamptz,
  migration_name varchar(255) NOT NULL, logs text, rolled_back_at timestamptz,
  started_at timestamptz NOT NULL DEFAULT now(), applied_steps_count integer NOT NULL DEFAULT 0)`;

/** 写版本记录，格式与 prisma migrate 相同。 */
async function record(client, version) {
  await client.query(
    `INSERT INTO "_prisma_migrations"
       (id, checksum, finished_at, migration_name, started_at, applied_steps_count)
     SELECT $1, $2, now(), $3::varchar, now(), 1
      WHERE NOT EXISTS (SELECT FROM "_prisma_migrations"
        WHERE migration_name = $3::varchar AND rolled_back_at IS NULL AND finished_at IS NOT NULL)`,
    [
      randomUUID(),
      createHash("sha256").update(readVersion(version)).digest("hex"),
      version,
    ]
  );
}

/**
 * 接入并升级现有数据库。全部在一个事务里：要么都成功，要么什么都没变。
 * 不使用 prisma db push，它会删掉 schema.prisma 里没有的表。
 */
async function upgrade(client, { recordOnly = false } = {}) {
  const state = await inspect(client);
  printInspection(state);
  if (state.problems.length)
    throw new Error("数据库结构对不上任何版本，没有改动。请人工处理上面的差异");
  const pending = recordOnly ? [] : state.pending;
  const allowed = (process.env.ALLOW_DROP ?? "").split(",");
  await client.query("BEGIN");
  try {
    // 线上仍在运行，等不到锁就放弃，不让网页排队。
    await client.query("SET LOCAL lock_timeout = '10s'");
    await client.query(HISTORY_TABLE);
    if (!state.adopted)
      for (const version of state.recorded) await record(client, version);
    for (const version of pending) {
      const sql = readVersion(version);
      const before = await describeSchema(client);
      await client.query(sql);
      const removed = removedStructures(before, await describeSchema(client));
      if (deletesRows(sql)) removed.push("数据行（DELETE 或 TRUNCATE）");
      if (removed.length && !allowed.includes(version))
        throw new Error(
          `版本 ${version} 会删除或改动已有内容：${removed.join("、")}`
        );
      await record(client, version);
    }
    await client.query("COMMIT");
  } catch (error) {
    await client.query("ROLLBACK");
    throw new Error(`${error.message}\n已全部撤销，数据库没有改动。`);
  }
  console.log(
    pending.length
      ? `已升级到 ${pending.at(-1)}，执行了 ${pending.length} 个版本，原有内容都在。`
      : `版本记录已是 ${state.recorded.at(-1)}，没有改动结构。`
  );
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
      const counts = await countRows(url);
      const { pending } = await withClient(url, inspect);
      await withClient(url, upgrade);
      for (const _ of pending) await withClient(url, down);
      expectSame("备份升级再回退后结构还原", before, await describeUrl(url));
      await withClient(url, upgrade);
      const after = await countRows(url);
      for (const [table, count] of counts)
        if (after.get(table) !== count)
          throw new Error(
            `${table} 升级后行数从 ${count} 变成 ${after.get(table)}`
          );
      console.log(`通过：备份里 ${counts.size} 张表升级后行数不变`);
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
    await upgrade(client, { recordOnly: true });
  });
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
    const state = await withClient(url, inspect);
    printInspection(state);
    if (state.problems.length) process.exitCode = 1;
  } else if (command === "sync" || command === "up") {
    await withClient(url, async (client) => {
      const empty = !(await describeSchema(client)).size;
      if (!empty && command === "up" && !(await applied(client)))
        throw new Error("现有数据库要先运行 pnpm db:migrate adopt");
      if (!empty) return upgrade(client);
      prisma(url, ["migrate", "deploy"]);
    });
  } else if (command === "down") {
    console.log(`已回退 ${await withClient(url, down)}`);
  } else {
    throw new Error(
      "用法：pnpm db:migrate status | check | adopt | up | sync | down | new <名称> | rehearse [备份]"
    );
  }
}

if (process.argv[1] === fileURLToPath(import.meta.url))
  await main().catch((error) => {
    console.error(error.message);
    process.exitCode = 1;
  });
