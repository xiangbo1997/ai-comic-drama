import { prisma } from "../src/lib/prisma";
import { refreshMarketGuidance } from "../src/services/market-guidance";
// 仅刷新主动创建过市场参考的用户；不读取故事正文、不调用收费模型。
async function main() {
  const tasks = await prisma.generationTask.findMany({
    where: {
      type: "SCRIPT_PARSE",
      input: { path: ["kind"], equals: "market_guidance" },
    },
    select: { input: true },
    orderBy: { createdAt: "desc" },
    take: 1000,
  });
  const users = [
    ...new Set(
      tasks.flatMap((task) => {
        const input = task.input as { userId?: unknown };
        return typeof input.userId === "string" ? [input.userId] : [];
      })
    ),
  ].slice(0, 50);
  let completed = 0;
  for (const userId of users) {
    const result = await refreshMarketGuidance(userId);
    if (result.status === "COMPLETED") completed++;
  }
  process.stdout.write(
    JSON.stringify({ users: users.length, completed, paidModelCalls: 0 }) + "\n"
  );
}
main()
  .catch(() => {
    process.stderr.write("市场资料定期刷新失败\n");
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());
