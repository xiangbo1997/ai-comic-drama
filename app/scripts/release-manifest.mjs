#!/usr/bin/env node
/**
 * 发布清单：记录线上到底在跑什么，并能随时核对。
 *
 *   node scripts/release-manifest.mjs collect --app <线上 app 目录> --out <文件> [--rollback <目录>]
 *   node scripts/release-manifest.mjs verify  --app <线上 app 目录> --manifest <文件>
 *   node scripts/release-manifest.mjs schema  --app <app 目录>
 *
 * 只读取版本、文件摘要和服务状态，不读取也不写出任何密钥。
 */
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import {
  existsSync,
  mkdirSync,
  readFileSync,
  realpathSync,
  writeFileSync,
} from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const REPOSITORY = "xiangbo1997/ai-comic-drama";
const SERVICES = [
  { name: "ai-comic-drama", artifact: ".next/BUILD_ID" },
  { name: "ai-comic-asset-worker", artifact: "build/asset-worker.cjs" },
  {
    name: "ai-comic-screenplay-worker",
    artifact: "build/screenplay-worker.cjs",
  },
];
const DEFAULT_HEALTH = "http://127.0.0.1:3100/api/health";

const sha256 = (data) => createHash("sha256").update(data).digest("hex");
const text = (path) =>
  existsSync(path) ? readFileSync(path, "utf8").trim() || null : null;

/** 数据库结构的摘要：schema 加按顺序执行的补充 SQL。 */
export function schemaHash(app) {
  const pushScript = readFileSync(join(app, "scripts/db-push.mjs"), "utf8");
  const files = [
    "prisma/schema.prisma",
    ...[...pushScript.matchAll(/"(prisma\/[^"]+\.sql)"/g)].map(
      ([, file]) => file
    ),
  ];
  return sha256(
    files.map((file) => readFileSync(join(app, file), "utf8")).join("\0")
  );
}

function serviceState(name) {
  try {
    const [load, active, restarts] = [
      "LoadState",
      "ActiveState",
      "NRestarts",
    ].map((key) =>
      execFileSync(
        "systemctl",
        ["show", `${name}.service`, "-p", key, "--value"],
        { encoding: "utf8" }
      ).trim()
    );
    if (load !== "loaded") return { state: "not-installed", restarts: null };
    return { state: active, restarts: Number(restarts) };
  } catch {
    return { state: "unknown", restarts: null };
  }
}

async function json(url) {
  try {
    const response = await fetch(url, {
      headers: { "user-agent": "release-manifest" },
      signal: AbortSignal.timeout(10_000),
    });
    return response.ok ? await response.json() : null;
  } catch {
    return null;
  }
}

/** 自动检查结果来自 GitHub 公开接口；取不到写 null，不当作通过。 */
async function readChecks(commit) {
  const body = await json(
    `https://api.github.com/repos/${REPOSITORY}/commits/${commit}/check-runs?per_page=100`
  );
  if (!body?.check_runs?.length) return null;
  return Object.fromEntries(
    body.check_runs
      .map((run) => [run.name, run.conclusion ?? run.status])
      .sort(([left], [right]) => left.localeCompare(right))
  );
}

function readRunning(app) {
  return {
    commit: text(join(app, ".git-commit")),
    buildId: text(join(app, ".next/BUILD_ID")),
    // 数据库实际同步到的结构由发布脚本记录，代码回退后也不会变。
    schemaHash: text(join(app, ".schema-hash")) ?? schemaHash(app),
    services: SERVICES.map(({ name, artifact }) => {
      const path = join(app, artifact);
      return {
        name,
        ...serviceState(name),
        artifactSha256: existsSync(path) ? sha256(readFileSync(path)) : null,
      };
    }),
  };
}

export async function collect({
  app,
  health = DEFAULT_HEALTH,
  rollback,
  previous,
}) {
  const running = readRunning(app);
  return {
    version: 1,
    deployedAt: new Date().toISOString(),
    ...running,
    healthCommit: (await json(health))?.commit ?? null,
    rollbackDir: rollback || null,
    rollbackCommit: rollback ? text(join(rollback, ".git-commit")) : null,
    checks: running.commit ? await readChecks(running.commit) : null,
    // 未闭环项由人维护，发布时原样保留。
    openItems: previous?.openItems ?? [],
  };
}

/** 逐项比对清单和线上实际情况，返回不一致的说明。 */
export async function verify({ app, health = DEFAULT_HEALTH, manifest }) {
  const running = readRunning(app);
  const healthCommit = (await json(health))?.commit ?? null;
  const problems = [];
  const same = (label, expected, actual) => {
    if (expected !== actual)
      problems.push(`${label}：清单是 ${expected}，实际是 ${actual}`);
  };
  same("健康检查返回的提交", manifest.commit, healthCommit);
  same("线上目录的提交", manifest.commit, running.commit);
  same("网页构建号", manifest.buildId, running.buildId);
  same("数据库结构摘要", manifest.schemaHash, running.schemaHash);
  for (const service of manifest.services) {
    const now = running.services.find(({ name }) => name === service.name);
    same(`${service.name} 状态`, service.state, now?.state);
    same(
      `${service.name} 程序摘要`,
      service.artifactSha256,
      now?.artifactSha256
    );
    if (now?.restarts)
      problems.push(`${service.name} 已自动重启 ${now.restarts} 次`);
  }
  return problems;
}

function parseArgs(argv) {
  const options = { out: [] };
  for (let index = 0; index < argv.length; index += 2) {
    const key = argv[index].replace(/^--/, "");
    if (key === "out") options.out.push(argv[index + 1]);
    else options[key] = argv[index + 1];
  }
  return options;
}

async function main() {
  const [command, ...rest] = process.argv.slice(2);
  const options = parseArgs(rest);
  const app =
    options.app ?? join(dirname(fileURLToPath(import.meta.url)), "..");
  const read = (path) =>
    path && existsSync(path) ? JSON.parse(readFileSync(path, "utf8")) : null;
  if (command === "schema") {
    console.log(schemaHash(app));
  } else if (command === "collect") {
    const previous = options.out.map(read).find((item) => item?.openItems);
    const manifest = await collect({ ...options, app, previous });
    const output = `${JSON.stringify(manifest, null, 2)}\n`;
    for (const path of options.out) {
      mkdirSync(dirname(path), { recursive: true });
      writeFileSync(path, output);
    }
    if (!options.out.length) process.stdout.write(output);
  } else if (command === "verify") {
    const manifest = read(options.manifest);
    if (!manifest) throw new Error("没有找到发布清单，请先发布一次");
    const problems = await verify({ ...options, app, manifest });
    for (const problem of problems) console.error(problem);
    if (problems.length) process.exitCode = 1;
    else console.log(`线上与清单一致：${manifest.commit}`);
  } else {
    throw new Error("用法：release-manifest.mjs collect | verify | schema");
  }
}

if (
  process.argv[1] &&
  realpathSync(process.argv[1]) === fileURLToPath(import.meta.url)
)
  await main();
