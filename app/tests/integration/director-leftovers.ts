import { prisma } from "@/lib/prisma";

/** 导演后台一直打开，各文件又共用一个测试库。之前没等完的跟进不能被后面的用例领走。 */
export async function closeDirectorLeftovers() {
  await prisma.$executeRaw`UPDATE "DirectorRun" SET checkpoint=checkpoint-'watch'-'job'-'goal'`;
  await prisma.$executeRaw`UPDATE "DirectorEvent" SET "nextSteps"='{"closed":true}'::jsonb WHERE "actionTaken"='writing_result' AND "nextSteps" ? 'due'`;
}
