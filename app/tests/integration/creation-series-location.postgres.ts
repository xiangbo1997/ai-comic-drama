import { randomUUID } from "node:crypto";
import { afterAll, expect, it } from "vitest";
import { prisma } from "@/lib/prisma";
import { reuseSeriesLocation } from "@/services/assistant-execution/series-location";
import { archiveSeriesImage } from "@/services/creation-series-assets";
afterAll(() => prisma.$disconnect());

async function fixture() {
  const { id: userId } = await prisma.user.create({
    data: { email: randomUUID() + "@example.test" },
  });
  const runId = randomUUID(),
    parent = randomUUID(),
    locationKey = "老房客厅";
  const imageUrl = "https://example.test/room.png";
  const episodes = await Promise.all(
    [1, 2].map(async (episode) => {
      const { id: projectId } = await prisma.project.create({
        data: {
          userId,
          title: "测试" + episode,
          style: "realistic",
          generationParams: { creationRunId: runId },
          scenes: {
            create: {
              order: 1,
              description: "内 日 老房客厅。母亲回家。",
              locationKey,
            },
          },
        },
      });
      const { id: executionId } = await prisma.generationTask.create({
        data: {
          projectId,
          type: "SCRIPT_PARSE",
          status: "COMPLETED",
          input: {
            kind: "assistant_execution_run",
            userId,
            requestId: "series:" + parent + ":" + episode,
          },
          output: { status: episode === 1 ? "completed" : "running" },
        },
      });
      const location = await prisma.projectLocation.create({
        data: {
          projectId,
          locationKey,
          imageUrl: episode === 1 ? imageUrl : null,
        },
      });
      return { episode, projectId, executionId, location };
    })
  );
  const [previous, current] = episodes;
  const { id: taskId } = await prisma.generationTask.create({
    data: {
      type: "IMAGE_GENERATE",
      projectId: previous.projectId,
      status: "COMPLETED",
      input: {
        kind: "assistant_location",
        userId,
        executionRunId: previous.executionId,
      },
      output: {
        artifact: {
          selected: true,
          locationId: previous.location.id,
          imageUrl,
        },
      },
    },
  });
  await prisma.generationTask.create({
    data: {
      id: parent,
      type: "SCRIPT_PARSE",
      status: "COMPLETED",
      input: { userId, runId, kind: "creation_series_run" },
      output: {
        status: "running",
        episodes: episodes.map(({ episode, projectId, executionId }) => ({
          episode,
          projectId,
          executionId,
          ...(episode === 1
            ? { archivedLocations: [taskId], download: "delivered.mp4" }
            : {}),
        })),
      },
    },
  });
  const input = {
    userId,
    projectId: current.projectId,
    runId: current.executionId,
  };
  const reuse = () => reuseSeriesLocation(input, current.location, runId);
  return {
    current,
    previous,
    reuse,
    runId,
    userId,
    imageUrl,
    taskId,
    parent,
    input,
  };
}
it("同一全剧任务同地点同光线复用已选空景，不重复入库，无权读取或重复执行不覆盖", async () => {
  const { reuse, current, runId, userId, taskId, imageUrl, input } =
    await fixture();
  expect(
    await reuseSeriesLocation(
      { ...input, userId: "other" },
      current.location,
      runId
    )
  ).toBeNull();
  expect(
    await reuseSeriesLocation(input, current.location, "other")
  ).toBeNull();
  const result = await reuse();
  expect(result).toEqual({ imageUrl, reusedFromTaskId: taskId });
  expect(await reuse()).toBeNull();
  const saved = await prisma.projectLocation.findUniqueOrThrow({
    where: { id: current.location.id },
  });
  expect(saved.imageUrl).toBe(imageUrl);
  const copy = await prisma.generationTask.create({
    data: {
      type: "IMAGE_GENERATE",
      status: "COMPLETED",
      projectId: current.projectId,
      input: { userId, kind: "assistant_location" },
      output: { artifact: { ...result, locationId: saved.id, selected: true } },
    },
  });
  expect(
    await archiveSeriesImage({
      userId,
      runId,
      taskId: copy.id,
      projectId: current.projectId,
    })
  ).toBeNull();
});
it.each([
  "光线不同",
  "地点不同",
  "手选替换",
  "回执失效",
  "跨剧",
  "停用",
  "人工主图",
  "正在送审",
])("%s 不继承早期空景", async (reason) => {
  const { previous, current, reuse, parent, taskId } = await fixture();
  if (reason === "光线不同")
    await prisma.scene.updateMany({
      where: { projectId: current.projectId },
      data: { description: "内 夜 老房客厅。" },
    });
  if (reason === "地点不同")
    await prisma.projectLocation.update({
      where: { id: previous.location.id },
      data: { locationKey: "老房门外" },
    });
  if (reason === "手选替换")
    await prisma.projectLocation.update({
      where: { id: previous.location.id },
      data: { imageUrl: "manual.png" },
    });
  if (reason === "回执失效")
    await prisma.generationTask.update({
      where: { id: taskId },
      data: { status: "FAILED" },
    });
  if (reason === "跨剧")
    await prisma.project.update({
      where: { id: previous.projectId },
      data: { generationParams: { creationRunId: randomUUID() } },
    });
  if (reason === "停用")
    await prisma.generationTask.update({
      where: { id: parent },
      data: { output: { status: "stopped" } },
    });
  if (reason === "人工主图")
    await prisma.projectLocation.update({
      where: { id: current.location.id },
      data: { imageUrl: "manual.png" },
    });
  if (reason === "正在送审") {
    const { output } = await prisma.generationTask.findUniqueOrThrow({
      where: { id: parent },
    });
    const data = JSON.parse(JSON.stringify(output));
    delete data.episodes[0].download;
    await prisma.generationTask.update({
      where: { id: parent },
      data: { output: data },
    });
  }
  expect(await reuse()).toBeNull();
  expect(
    (
      await prisma.projectLocation.findUniqueOrThrow({
        where: { id: current.location.id },
      })
    ).imageUrl
  ).toBe(reason === "人工主图" ? "manual.png" : null);
});
