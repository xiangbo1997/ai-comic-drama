import { randomUUID } from "node:crypto";
import { afterAll, expect, it } from "vitest";
import { prisma } from "@/lib/prisma";
import { createGenerationJob } from "@/services/generation/jobs/operation";
import { recycleStaleGenerationTask } from "@/services/generation/jobs/recycle";

afterAll(() => prisma.$disconnect());

it("rolls back a generation receipt with its caller transaction", async () => {
  const id = randomUUID();
  await expect(
    prisma.$transaction(async (tx) => {
      await createGenerationJob(
        { data: { id, type: "VIDEO_GENERATE", input: {} } },
        "fixture-user",
        { operationKey: id },
        tx
      );
      throw new Error("fixture rollback");
    })
  ).rejects.toThrow("fixture rollback");
  expect(await prisma.generationTask.findUnique({ where: { id } })).toBeNull();
});

it("only one concurrent timeout wins and a stale snapshot cannot roll back a completion", async () => {
  const task = await prisma.generationTask.create({
    data: { type: "VIDEO_GENERATE", status: "PROCESSING", input: {} },
  });
  const outcomes = await Promise.all([
    recycleStaleGenerationTask(task, "timeout"),
    recycleStaleGenerationTask(task, "timeout"),
  ]);
  expect(outcomes.sort()).toEqual([false, true]);

  const completed = await prisma.generationTask.create({
    data: { type: "VIDEO_GENERATE", status: "PROCESSING", input: {} },
  });
  await prisma.generationTask.update({
    where: { id: completed.id },
    data: { status: "COMPLETED", output: { test: true } },
  });
  expect(await recycleStaleGenerationTask(completed, "timeout")).toBe(false);
  expect(
    await prisma.generationTask.findUnique({ where: { id: completed.id } })
  ).toMatchObject({ status: "COMPLETED", output: { test: true } });
});
