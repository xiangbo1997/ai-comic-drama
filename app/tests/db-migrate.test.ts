import { createHash } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

import {
  compareSchema,
  deletesRows,
  locateVersion,
  removedStructures,
  versions,
} from "../scripts/db-migrate.mjs";
import { droppedByPush } from "../scripts/db-push.mjs";

const file = (name: string) => resolve(__dirname, "../prisma", name);
const read = (name: string) => readFileSync(file(name), "utf8");

describe("数据库版本", () => {
  it("schema.prisma 的改动都已生成版本", () => {
    expect(
      read("migrate/schema.snapshot.prisma") === read("schema.prisma"),
      "schema.prisma 有改动，请运行 pnpm db:migrate new <名称>"
    ).toBe(true);
  });

  it("基线之后的每个版本都带回退 SQL", () => {
    const [, ...later] = versions();
    expect(
      later.filter((name) => !existsSync(file(`migrate/${name}/down.sql`)))
    ).toEqual([]);
  });

  it("基线提交后不再修改，否则已接入的数据库会校验失败", () => {
    const [baseline] = versions();
    expect(
      createHash("sha256")
        .update(read(`migrate/${baseline}/migration.sql`))
        .digest("hex")
    ).toBe("a795ac65ff7d031c73a2e7ffd3a995642895de76ac031227ea3beacc9a42aa5b");
  });

  it("列出缺少、多出和不同的结构", () => {
    expect(
      compareSchema(
        new Map([
          ["table A.id", "text"],
          ["table A.n", "integer"],
        ]),
        new Map([
          ["table A.n", "bigint"],
          ["table B.id", "text"],
        ])
      )
    ).toEqual([
      "缺少 table A.id",
      "table A.n 不同：应为 integer，实际 bigint",
      "多出 table B.id",
    ]);
  });
});

describe("认出线上数据库的版本", () => {
  const baseline = new Map([
    ["table A.id", "text not null"],
    ["table A.at", "timestamp not null default now()"],
    ["index A_queue", "CREATE INDEX A_queue ON A USING btree (at)"],
  ]);
  const added = new Map([...baseline, ["table B.id", "text"]]);
  const latest = new Map([
    ...added,
    ["table C.id", "text"],
    ["index C_idx", "CREATE INDEX C_idx ON C USING btree (id)"],
  ]);
  const locate = (actual: Map<string, string>) =>
    locateVersion(["v0", "v1", "v2"], [baseline, added, latest], actual);

  it("已有的版本只登记，缺少的版本才执行，多出的表原样保留", () => {
    const state = locate(
      new Map([
        ...added,
        ["table SvRun.id", "text"],
        ["index SvRun_idx", 'CREATE INDEX "SvRun_idx" ON "SvRun" USING btree'],
        ['constraint "SvRun".SvRun_pkey', "PRIMARY KEY (id)"],
      ])
    );
    expect(state).toEqual({
      recorded: ["v0", "v1"],
      pending: ["v2"],
      extraTables: ["SvRun"],
      problems: [],
      notes: [],
    });
  });

  it("默认值和索引不同只提示", () => {
    const actual = new Map(added);
    actual.set("table A.at", "timestamp not null");
    actual.delete("index A_queue");
    const state = locate(actual);
    expect(state.problems).toEqual([]);
    expect(state.notes).toHaveLength(2);
  });

  it("缺字段或类型不同不能升级", () => {
    const actual = new Map(added);
    actual.set("table A.at", "text not null");
    actual.delete("table A.id");
    expect(locate(actual).problems).toHaveLength(2);
  });

  it("后续版本只执行了一部分时停下", () => {
    const state = locate(new Map([...added, ["table C.id", "text"]]));
    expect(state.problems.join()).toContain("只执行了一部分");
  });
});

describe("发现会删除的改动", () => {
  it("删表、删字段、改类型、删枚举值都算，新增和改默认值不算", () => {
    const before = new Map([
      ["table A.id", "text not null"],
      ["table A.n", "integer default 1"],
      ["table A.gone", "text"],
      ["enum E", "X,Y"],
    ]);
    const after = new Map([
      ["table A.id", "bigint not null"],
      ["table A.n", "integer default 2"],
      ["enum E", "X,Z"],
      ["table B.id", "text"],
    ]);
    expect(removedStructures(before, after)).toEqual([
      "table A.id",
      "table A.gone",
      "enum E",
    ]);
  });

  it("识别删数据语句，忽略注释", () => {
    expect(deletesRows('DELETE FROM "A";')).toBe(true);
    expect(deletesRows('TRUNCATE "A"')).toBe(true);
    expect(
      deletesRows("-- delete from A\nFOREIGN KEY (a) ON DELETE CASCADE")
    ).toBe(false);
  });

  it("db:push 前列出会删的表和字段，不含会重建的索引", () => {
    expect(
      droppedByPush(
        'DROP INDEX "A_i";\nDROP TABLE "SvRun";\nALTER TABLE "A" DROP COLUMN "b";\n'
      )
    ).toEqual(['DROP TABLE "SvRun";', 'ALTER TABLE "A" DROP COLUMN "b";']);
  });
});
