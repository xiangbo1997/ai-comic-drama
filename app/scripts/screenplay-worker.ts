import { config } from "dotenv";
config({ path: ".env.local", quiet: true });
import { prisma } from "../src/lib/prisma";
import {
  runOneWritingJob,
  writingWorkerHeartbeat,
  writingEnabled,
  WRITING_WORKER_VERSION,
} from "../src/services/screenplay/worker";
let stopped = false;
process.on("SIGTERM", () => {
  stopped = true;
});
process.on("SIGINT", () => {
  stopped = true;
});
async function main() {
  if (process.argv.includes("--check")) {
    await prisma.$queryRaw`SELECT 1`;
    await prisma.writingWorkspace.count();
    await prisma.writingJob.count();
    console.log(
      JSON.stringify({
        ok: true,
        schemaVersion: 1,
        version: WRITING_WORKER_VERSION,
        enabled: writingEnabled(),
        noSubmissions: true,
      })
    );
    return;
  }
  while (!stopped) {
    try {
      await writingWorkerHeartbeat();
      const worked = writingEnabled() ? await runOneWritingJob() : false;
      if (!worked) await new Promise((resolve) => setTimeout(resolve, 2000));
    } catch (error) {
      console.error(
        JSON.stringify({
          event: "writing_worker_error",
          name: error instanceof Error ? error.name : "unknown",
        })
      );
      await new Promise((resolve) => setTimeout(resolve, 5000));
    }
  }
}
main()
  .catch((error) => {
    console.error(
      JSON.stringify({
        event: "writing_worker_fatal",
        name: error instanceof Error ? error.name : "unknown",
      })
    );
    process.exitCode = 1;
  })
  .finally(async () => {
    await prisma.$disconnect();
    process.exit(process.exitCode ?? 0);
  });
