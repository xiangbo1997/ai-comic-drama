#!/usr/bin/env node
/**
 * 发布前等待网页进程里的生成任务结束，超时则退出码非 0，发布停止。
 *
 * 剧本和素材后台收到停止信号后会做完手上的任务，不在这里等。
 * 用法：node --env-file=.env.local scripts/release-drain.mjs --timeout 600
 */
import pg from "pg";

const flag = process.argv.indexOf("--timeout");
const timeout = flag > 0 ? Number(process.argv[flag + 1]) : 600;
const deadline = Date.now() + timeout * 1000;
const url = new URL(process.env.DATABASE_URL);
const schema = url.searchParams.get("schema") ?? "public";
url.search = "";
const client = new pg.Client({
  connectionString: url.toString(),
  options: `-c search_path=${schema} -c default_transaction_read_only=on`,
});
await client.connect();
try {
  for (;;) {
    // 15 分钟没更新的任务会被定时清理标为失败，不再等它。
    const { rows } = await client.query(
      `SELECT count(*)::int AS running FROM "GenerationTask"
       WHERE status = 'PROCESSING' AND "updatedAt" > now() - interval '15 minutes'`
    );
    const { running } = rows[0];
    if (running === 0) {
      console.log("没有正在执行的生成任务。");
      break;
    }
    if (Date.now() >= deadline) {
      console.error(`仍有 ${running} 个生成任务在执行，请稍后再发布。`);
      process.exitCode = 1;
      break;
    }
    console.log(`还有 ${running} 个生成任务在执行，等待中`);
    await new Promise((resolve) => setTimeout(resolve, 5000));
  }
} finally {
  await client.end();
}
