/**
 * 核对 docs/modules 没有漏掉接口、数据表和环境变量。
 *
 * 只检查“有没有写到”，不判断内容对错。漏项会逐条列出并以非零状态退出，
 * 让新增接口或数据表时必须同时补文档。
 */
import { readFileSync, readdirSync, realpathSync } from "node:fs";
import { dirname, join, relative } from "node:path";
import { fileURLToPath } from "node:url";

const APP_DIR = join(dirname(fileURLToPath(import.meta.url)), "..");
const DOCS_DIR = join(APP_DIR, "../docs/modules");

/** 由创作 Agent 主文档负责的范围，和 docs/modules/README.md 保持一致。 */
const AGENT_ROUTES =
  /^\/api\/(creation-agent|producer-runs|screenplays|screenplay-series|writing-[^/]+|market-guidance|admin\/writing-skills)(\/|$)/u;
const AGENT_TABLES =
  /^(Writing|Director)|^(StoryBible|SceneIntent|ArtifactDependency)/u;

/** 由框架或系统提供，不需要部署者填写。 */
const RUNTIME_ENV = new Set(["NODE_ENV", "NEXT_RUNTIME", "NEXT_PHASE", "HOME"]);

function walk(dir) {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) return walk(path);
    return [path];
  });
}

export function findRoutes(appDir = APP_DIR) {
  const root = join(appDir, "src/app");
  return walk(join(root, "api"))
    .filter((path) => path.endsWith("/route.ts"))
    .map((path) => `/${relative(root, dirname(path))}`)
    .filter((route) => !AGENT_ROUTES.test(route))
    .sort();
}

export function findTables(appDir = APP_DIR) {
  const names = new Set();
  const schema = readFileSync(join(appDir, "prisma/schema.prisma"), "utf8");
  for (const [, name] of schema.matchAll(/^model (\w+)/gmu)) names.add(name);
  const external = readFileSync(
    join(appDir, "prisma/external-tables.ts"),
    "utf8"
  );
  for (const [, name] of external.matchAll(/^\s+"(\w+)",?$/gmu))
    names.add(name);
  return [...names].filter((name) => !AGENT_TABLES.test(name)).sort();
}

export function findEnv(appDir = APP_DIR) {
  const names = new Set();
  for (const path of [
    ...walk(join(appDir, "src")),
    ...walk(join(appDir, "scripts")),
  ]) {
    if (!/\.(ts|tsx|mjs)$/u.test(path) || /\.test\./u.test(path)) continue;
    const text = readFileSync(path, "utf8");
    for (const [, name] of text.matchAll(
      /\benv\.([A-Z][A-Z0-9]*_[A-Z0-9_]+)/gu
    ))
      names.add(name);
  }
  // env.ts 用 zod 统一声明，不会以 process.env.X 的形式出现。
  const schema = readFileSync(join(appDir, "src/lib/env.ts"), "utf8");
  for (const [, name] of schema.matchAll(/^ {2}([A-Z][A-Z0-9_]+):/gmu))
    names.add(name);
  return [...names].filter((name) => !RUNTIME_ENV.has(name)).sort();
}

export function missingFromDocs(appDir = APP_DIR, docsDir = DOCS_DIR) {
  const text = walk(docsDir)
    .filter((path) => path.endsWith(".md"))
    .map((path) => readFileSync(path, "utf8"))
    .join("\n");
  // 表格里都用反引号包住完整名称，按整段匹配可以避免前缀误判为已写。
  const written = new Set([...text.matchAll(/`([^`\n]+)`/gu)].map((m) => m[1]));
  return {
    接口: findRoutes(appDir).filter((name) => !written.has(name)),
    数据表: findTables(appDir).filter((name) => !written.has(name)),
    环境变量: findEnv(appDir).filter((name) => !written.has(name)),
  };
}

if (
  process.argv[1] &&
  realpathSync(process.argv[1]) === fileURLToPath(import.meta.url)
) {
  const missing = missingFromDocs();
  const total = Object.values(missing).flat().length;
  for (const [kind, names] of Object.entries(missing))
    for (const name of names) console.error(`${kind}没有写进文档：${name}`);
  if (total) {
    console.error(`共 ${total} 项，请补到 docs/modules 对应模块。`);
    process.exit(1);
  }
  console.log("docs/modules 已覆盖全部接口、数据表和环境变量。");
}
