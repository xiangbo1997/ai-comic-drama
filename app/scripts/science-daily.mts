import path from "node:path";
const file = process.argv
  .find((a) => a.startsWith("--profile="))
  ?.slice("--profile=".length);
if (!file || !path.isAbsolute(file)) throw Error("需要绝对路径--profile");
if (!process.env.DATABASE_URL)
  process.loadEnvFile("/software/ai-comic-drama/app/.env.local");
const { run, disconnect } = await import("./science-daily/runner");
try {
  await run(file, process.argv.includes("--check"));
} catch {
  console.error("科普日更需要核对；原请求与素材已保留，不自动重试收费调用。");
  process.exitCode = 1;
} finally {
  await disconnect();
}
