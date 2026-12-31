import { createHash } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

import { compareSchema, versions } from "../scripts/db-migrate.mjs";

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
