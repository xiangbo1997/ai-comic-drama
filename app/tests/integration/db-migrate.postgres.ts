import { execFileSync } from "node:child_process";
import { expect, it } from "vitest";

it("按版本建库与 db:push 一致，每个版本都能回退再升级", () => {
  const output = execFileSync("node", ["scripts/db-migrate.mjs", "rehearse"], {
    encoding: "utf8",
  });
  expect(output).toContain("演练完成");
}, 180_000);
