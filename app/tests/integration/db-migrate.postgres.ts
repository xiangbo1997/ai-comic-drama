import { execFileSync, spawnSync } from "node:child_process";
import {
  cpSync,
  mkdirSync,
  mkdtempSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { randomBytes } from "node:crypto";
import pg from "pg";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { versions } from "../../scripts/db-migrate.mjs";

it("按版本建库与 db:push 一致，每个版本都能回退再升级", () => {
  const output = execFileSync("node", ["scripts/db-migrate.mjs", "rehearse"], {
    encoding: "utf8",
  });
  expect(output).toContain("演练完成");
}, 180_000);

describe("升级没有版本记录、留有旧表的线上库", () => {
  const base = process.env.COMIC_POSTGRES_TEST_URL!;
  const name = `ai_comic_verify_sync_${randomBytes(4).toString("hex")}`;
  const at = (database: string) => {
    const url = new URL(base);
    url.pathname = `/${database}`;
    url.search = "";
    return url.toString();
  };
  let client: pg.Client;
  let work: string;

  const query = async (database: string, sql: string) => {
    const admin = new pg.Client({ connectionString: at(database) });
    await admin.connect();
    try {
      await admin.query(sql);
    } finally {
      await admin.end();
    }
  };
  const run = (script: string, args: string[], cwd = process.cwd()) => {
    const result = spawnSync("node", [script, ...args], {
      cwd,
      encoding: "utf8",
      env: { ...process.env, DATABASE_URL: at(name) },
    });
    return { code: result.status, text: result.stdout + result.stderr };
  };
  const migrate = (command: string) => run("scripts/db-migrate.mjs", [command]);
  const has = async (table: string) =>
    (await client.query("SELECT to_regclass($1) AS name", [`"${table}"`]))
      .rows[0].name !== null;

  beforeEach(async () => {
    work = mkdtempSync(join(tmpdir(), "db-sync-"));
    await query("postgres", `CREATE DATABASE "${name}"`);
    client = new pg.Client({ connectionString: at(name) });
    await client.connect();
    expect(migrate("sync").code).toBe(0);
    // 还原成线上的样子：缺最新一版，版本记录里只有基线之前的旧记录，另有停用功能的表。
    expect(migrate("down").code).toBe(0);
    await client.query(`
      DELETE FROM "_prisma_migrations";
      INSERT INTO "_prisma_migrations" (id, checksum, migration_name)
        VALUES ('old', 'x', '20260320093000_old');
      INSERT INTO "User" (id, email, "inviteCode", "updatedAt")
        VALUES ('u1', 'u1@example.com', 'u1', now());
      CREATE TABLE "SvRun" (id text PRIMARY KEY, "userId" text REFERENCES "User"(id));
      INSERT INTO "SvRun" VALUES ('r1', 'u1');
      DROP INDEX "DirectorRun_queue";`);
  });

  afterEach(async () => {
    await client.end();
    await query("postgres", `DROP DATABASE "${name}" WITH (FORCE)`);
    rmSync(work, { recursive: true, force: true });
  });

  it("只补最新一版，旧表和数据都在，重复执行没有变化", async () => {
    const [latest] = versions().slice(-1);
    const check = migrate("check");
    expect(check.code).toBe(0);
    expect(check.text).toContain(latest);
    expect(check.text).toContain("SvRun");
    expect(migrate("sync").code).toBe(0);
    expect((await client.query('SELECT id FROM "SvRun"')).rows).toEqual([
      { id: "r1" },
    ]);
    expect(migrate("sync").text).toContain("没有改动结构");
    expect(migrate("down").code).toBe(0);
    expect(await has("SvRun")).toBe(true);
  }, 60_000);

  it("db:push 遇到多出的表时停下", async () => {
    const pushed = run("scripts/db-push.mjs", []);
    expect(pushed.code).toBe(1);
    expect(pushed.text).toContain('DROP TABLE "SvRun"');
    expect(await has("SvRun")).toBe(true);
  }, 60_000);

  it("版本里有删除时整体撤销，指定版本名才执行", async () => {
    mkdirSync(join(work, "scripts"));
    cpSync("scripts/db-migrate.mjs", join(work, "scripts/db-migrate.mjs"));
    cpSync("prisma/migrate", join(work, "prisma/migrate"), {
      recursive: true,
    });
    symlinkSync(
      join(process.cwd(), "node_modules"),
      join(work, "node_modules")
    );
    const version = "29990101000000_drop_checkin";
    mkdirSync(join(work, "prisma/migrate", version));
    writeFileSync(
      join(work, "prisma/migrate", version, "migration.sql"),
      'DROP TABLE "Checkin";'
    );
    const script = join(work, "scripts/db-migrate.mjs");

    const stopped = run(script, ["sync"], work);
    expect(stopped.code).toBe(1);
    expect(stopped.text).toContain("数据库没有改动");
    expect(await has("Checkin")).toBe(true);
    const { rows } = await client.query(
      'SELECT count(*)::int AS n FROM "_prisma_migrations"'
    );
    expect(rows[0].n).toBe(1);

    process.env.ALLOW_DROP = version;
    try {
      expect(run(script, ["sync"], work).code).toBe(0);
    } finally {
      delete process.env.ALLOW_DROP;
    }
    expect(await has("Checkin")).toBe(false);
    expect(await has("SvRun")).toBe(true);
  }, 60_000);
});
