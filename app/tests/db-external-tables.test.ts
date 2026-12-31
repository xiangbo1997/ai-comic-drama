import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

import { EXTERNAL_TABLES } from "../prisma/external-tables";
import { SUPPLEMENTARY_SQL } from "../scripts/db-push.mjs";

const read = (file: string) =>
  readFileSync(resolve(__dirname, "..", file), "utf8");

describe("补充 SQL 管理的数据表", () => {
  it("每张不在 schema 里的表都登记为外部表，避免 db push 删表", () => {
    const managed = new Set(
      [...read("prisma/schema.prisma").matchAll(/^model (\w+)/gm)].map(
        (match) => match[1]
      )
    );
    const created = SUPPLEMENTARY_SQL.flatMap((file: string) =>
      [...read(file).matchAll(/CREATE TABLE (?:IF NOT EXISTS )?"(\w+)"/gi)].map(
        (match) => match[1]
      )
    );
    const external = [...new Set(created)].filter(
      (name) => !managed.has(name as string)
    );
    expect([...EXTERNAL_TABLES].sort()).toEqual(external.sort());
  });
});
