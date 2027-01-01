import { afterAll, beforeAll, expect, it } from "vitest";
import { prisma } from "@/lib/prisma";
import { projectHome } from "@/services/project-home";
import { videoPage } from "@/services/video-page";
import {
  listPerformance,
  removePerformance,
  savePerformance,
} from "@/services/performance-review";

const userId = "project-home-" + crypto.randomUUID();
const scenes = userId + "-scenes";
const board = userId + "-board";

beforeAll(async () => {
  await prisma.user.create({
    data: { id: userId, email: `${userId}@example.test` },
  });
  for (const id of [scenes, board])
    await prisma.project.create({ data: { id, userId, title: id } });
  for (const projectId of [scenes, board])
    await prisma.scene.create({
      data: {
        projectId,
        order: 1,
        shotType: "中景",
        description: "门外有人",
        videoUrl: "/a.mp4",
      },
    });
  await prisma.$executeRaw`INSERT INTO "VideoBoard" ("id","projectId","userId","version","document","updatedAt")
    VALUES (${board},${board},${userId},1,${JSON.stringify({ cards: [{ id: "c1" }, { id: "c2" }] })}::jsonb,now())`;
});
afterAll(() => prisma.user.delete({ where: { id: userId } }));

it("旧地址打开项目时转到现在该去的页面", async () => {
  expect(await projectHome(userId, scenes)).toBe("scenes");
  expect(await projectHome(userId, board)).toBe(`/video-generation/${board}`);
  // 点名要看旧镜头时仍打开旧编辑器。
  expect(await projectHome(userId, board, true)).toBe("scenes");
  expect(await projectHome("someone-else", board)).toBeUndefined();
  expect(await projectHome(userId, "missing")).toBeUndefined();
});

it("没有剧本的老项目在视频页里找得到", async () => {
  const { others } = await videoPage(userId);
  expect(others.find(({ projectId }) => projectId === scenes)).toMatchObject({
    scenes: true,
    clips: 1,
    done: 1,
  });
  expect(others.find(({ projectId }) => projectId === board)).toMatchObject({
    scenes: false,
    clips: 2,
    done: 0,
  });
});

it("两处同时填播放数据都留下，别的设置不变", async () => {
  await prisma.project.update({
    where: { id: board },
    data: { generationParams: { titleCards: { end: true } } },
  });
  await Promise.all([
    savePerformance(userId, board, { points: [], completedPercent: 30 }),
    savePerformance(userId, board, { points: [], sharePercent: 2 }),
  ]);
  const saved = (await listPerformance(userId, board))!;
  expect(saved).toHaveLength(2);
  expect(await removePerformance("someone-else", board, saved[0].id)).toBe(
    false
  );
  expect(await removePerformance(userId, board, saved[0].id)).toBe(true);
  expect(await listPerformance(userId, board)).toEqual([saved[1]]);
  const { generationParams } = await prisma.project.findUniqueOrThrow({
    where: { id: board },
  });
  expect(generationParams).toMatchObject({ titleCards: { end: true } });
  expect(
    await savePerformance("someone-else", board, {
      points: [],
      completedPercent: 1,
    })
  ).toBeNull();
});
