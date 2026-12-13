import { readFile } from "node:fs/promises";
import { prisma } from "@/lib/prisma";
import {
  saveWritingEditorialReview,
  saveWritingEditorialGlobal,
  saveWritingEditorialStructure,
} from "@/services/screenplay/editorial";

async function main() {
  const [action, owner, workspace, filename] = process.argv.slice(2);
  if (
    (action !== "global" && action !== "structure" && action !== "review") ||
    !owner ||
    !workspace ||
    !filename
  )
    throw new Error(
      "用法：tsx scripts/screenplay-editorial.ts <global|structure|review> <作品所有者ID> <工作区ID> <JSON文件>"
    );
  const input: unknown = JSON.parse(await readFile(filename, "utf8"));
  const apply = {
    global: saveWritingEditorialGlobal,
    structure: saveWritingEditorialStructure,
    review: saveWritingEditorialReview,
  }[action];
  const result = await apply(owner, workspace, input);
  process.stdout.write(`${JSON.stringify(result)}\n`);
}

void main()
  .catch((error: unknown) => {
    console.error(error instanceof Error ? error.message : error);
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());
