import { randomUUID } from "node:crypto";
import { prisma } from "@/lib/prisma";
import { stableHash } from "@/lib/stable-hash";
import { directorId, type RecordState } from "@/services/director/plan";
import { advanceGoal, startGoal } from "@/services/director/goal";
import { createCreationRun, readCreationRun } from "@/services/creation-agent";
import { readCreationConversation } from "@/services/creation-conversation";
import {
  computeWritingDependencies,
  readWritingWorkspace,
} from "@/services/screenplay/store";

type Message = { content: string };
export async function directScene(messages: Message[]) {
  const [scene] = JSON.parse(messages[1].content).scenes;
  return JSON.stringify({
    scenes: [
      {
        id: scene.id,
        anchor: "柜台",
        axis: "门朝柜台",
        shots: scene.units.map((unit: { id: string }) => ({
          units: [unit.id],
          visual: "侧光里，小雪低头看着旧表。",
          shotSize: "近景",
          camera: "门侧固定",
          lighting: "侧光",
          sound: "钟声",
          continuity: "门在画右",
          direction: {
            intent: "犹豫",
            focus: "旧表",
            framingReason: "表现迟疑",
            cameraPosition: "柜台",
            axisSide: "A",
            performance: "手指收紧",
            cut: "抬眼时切",
            role: "action",
            characters: [{ name: "小雪", framing: "右前景" }],
            props: [],
            performanceMs: 1500,
            pauseMs: 200,
            speechRate: 4,
          },
        })),
      },
    ],
  });
}

/** 直接备好通过终审的剧本，写作流程已有自己的测试。 */
export async function project(
  episodeCount = 2,
  reviewed = true,
  script = (i: number) =>
    `第${i}集\n${i}-1 内 夜 钟表店\n人物：小雪\n△小雪拿起旧表。\n小雪：第${i}次了，我再修一回。`
) {
  const { id: userId } = await prisma.user.create({
    data: { email: randomUUID() + "@example.test" },
  });
  const task = await createCreationRun(
    userId,
    {
      title: "旧表",
      requirements: "小雪关掉钟表店时，姐姐请她修好旧表。",
      aspectRatio: "9:16",
      style: "写实",
      audience: "家庭剧观众",
      seconds: 60,
      episodeCount,
    },
    "test",
    "test",
    randomUUID(),
    "new-" + randomUUID(),
    "screenplay"
  );
  const run = async () => (await readCreationRun(userId, task.id))!;
  const workspaceId = (await run()).writingWorkspaceId!;
  const add = async (
    kind: "plan" | "script",
    unitKey: string,
    text: string
  ) => {
    const artifact = await prisma.writingArtifact.create({
      data: { workspaceId, kind, unitKey, version: 1 },
    });
    const contentHash = stableHash({ content: {}, text });
    const revision = await prisma.writingRevision.create({
      data: {
        artifactId: artifact.id,
        number: 1,
        text,
        content: {},
        contentHash,
        dependenciesHash: "deps",
        inputManifest: {},
        source: "fixture",
      },
    });
    await prisma.writingArtifact.update({
      where: { id: artifact.id },
      data: { currentRevisionId: revision.id },
    });
    return { id: revision.id, kind, unitKey, contentHash };
  };
  const saved = [await add("plan", "global", "姐妹修表，重新相认。")];
  for (let i = 1; i <= episodeCount; i++) {
    await prisma.writingUnit.create({
      data: {
        workspaceId,
        key: "e" + i,
        order: i,
        title: "第" + i + "夜",
        unitType: "episode",
        summary: "修表",
      },
    });
    saved.push(await add("script", "e" + i, script(i)));
  }
  const pass = (
    r: (typeof saved)[0],
    dependenciesHash: string,
    final = false
  ) =>
    prisma.writingReview.create({
      data: {
        revisionId: r.id,
        contentHash: r.contentHash,
        dependenciesHash,
        status: "pass",
        report: {
          status: "pass",
          summary: "通过",
          ...(final && { action: "final_review" }),
          issues: [],
          dimensions: [],
          readManifest: (final ? saved : [r]).map((m) => ({
            id: m.id,
            hash: m.contentHash,
            scope: "full",
          })),
        },
      },
    });
  for (const r of saved) {
    const dependenciesHash = computeWritingDependencies(
      await readWritingWorkspace(userId, workspaceId),
      r.kind,
      r.unitKey
    );
    await prisma.writingRevision.update({
      where: { id: r.id },
      data: { dependenciesHash },
    });
    await pass(r, dependenciesHash);
  }
  const finish = async () => {
    const plan = await prisma.writingRevision.findUniqueOrThrow({
      where: { id: saved[0].id },
    });
    await pass(saved[0], plan.dependenciesHash, true);
  };
  if (reviewed) await finish();
  const record = async () =>
    (
      await prisma.directorRun.findUnique({
        where: { id: directorId(userId, task.id) },
      })
    )?.checkpoint as RecordState | undefined;
  /** 跳过等待时间，每次只推进一步。 */
  const tick = async () => {
    await prisma.$executeRaw`UPDATE "DirectorRun" SET checkpoint=jsonb_set(checkpoint,'{goal,nextAt}','0') WHERE id=${directorId(userId, task.id)} AND checkpoint ? 'goal'`;
    await advanceGoal();
  };
  const boards = async () =>
    (
      await prisma.timedStoryboardRevision.findMany({
        where: { userId },
        orderBy: { version: "asc" },
      })
    ).filter((b) => (b.document as { boards?: unknown[] }).boards?.length);
  const reports = async () =>
    (await readCreationConversation(userId, task.id)).turns.filter((t) =>
      t.id.startsWith("director-goal:")
    );
  /** 出图、拍摄、配音和积分流水都应为零。 */
  const paid = async () =>
    (await prisma.creditTransaction.count({ where: { userId } })) +
    (await prisma.generationTask.count({
      where: {
        type: { not: "SCRIPT_PARSE" },
        input: { path: ["userId"], equals: userId },
      },
    })) +
    (await prisma.libraryAssetPlan.count({
      where: { userId },
    }));
  const start = async () => startGoal(userId, await run(), { thread: task.id });
  return {
    userId,
    workspaceId,
    run,
    thread: task.id,
    scripts: saved.slice(1),
    finish,
    record,
    checkpoint: record,
    tick,
    boards,
    reports,
    paid,
    start,
  };
}
