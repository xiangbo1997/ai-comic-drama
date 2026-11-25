import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createHash } from "node:crypto";
import type { Prisma } from "@prisma/client";
const mocks = vi.hoisted(() => ({
  find: vi.fn(),
  run: vi.fn(),
  create: vi.fn(),
  lock: vi.fn(),
  update: vi.fn(),
  ownProject: vi.fn(),
  ownScene: vi.fn(),
  shortVideoRun: vi.fn(),
  shortVideoStep: vi.fn(),
}));
vi.mock("@/lib/prisma", () => {
  const tx = {
    $executeRaw: mocks.lock,
    generationTask: {
      findFirst: mocks.find,
      findUnique: mocks.run,
      create: mocks.create,
      updateMany: mocks.update,
    },
    svRun: { findUnique: mocks.shortVideoRun },
    svRunStep: { findFirst: mocks.shortVideoStep },
  };
  return {
    prisma: {
      ...tx,
      project: { findFirst: mocks.ownProject },
      scene: { findFirst: mocks.ownScene },
      $transaction: (fn: (tx: unknown) => unknown) => fn(tx),
    },
  };
});
import {
  assertGenerationOwnership,
  claimGenerationJob,
  createGenerationJob,
} from "@/services/generation/jobs/operation";
const data = {
  type: "IMAGE_GENERATE" as const,
  projectId: "p1",
  sceneId: "s1",
  input: { userId: "u1" },
  cost: 3,
};
const options = { operationKey: "op1", executionRunId: "run1", maxCost: 3 };
beforeEach(() => {
  vi.clearAllMocks();
  mocks.find.mockResolvedValue(null);
  mocks.create.mockImplementation(async ({ data }) => ({
    ...data,
    id: "task1",
  }));
  mocks.update.mockResolvedValue({ count: 1 });
  mocks.run.mockResolvedValue({ output: { status: "running" } });
});
afterEach(() => vi.unstubAllEnvs());
describe("durable generation operation receipts", () => {
  it("locks and persists PENDING before notifying the runner", async () => {
    const callback = vi.fn(async () => {
      expect(mocks.create).toHaveBeenCalledOnce();
    });
    const task = await createGenerationJob({ data }, "u1", {
      ...options,
      onTaskCreated: callback,
    });
    expect(mocks.lock).toHaveBeenCalledOnce();
    expect(task.status).toBe("PENDING");
    expect(task.input).toMatchObject({
      operationKey: "op1",
      executionRunId: "run1",
      userId: "u1",
    });
    expect(callback).toHaveBeenCalledWith("task1");
  });
  it("reuses an existing receipt without creating another paid job", async () => {
    mocks.find.mockResolvedValue({
      ...data,
      id: "task1",
      input: { userId: "u1", executionRunId: "run1" },
    });
    expect((await createGenerationJob({ data }, "u1", options)).id).toBe(
      "task1"
    );
    expect(mocks.create).not.toHaveBeenCalled();
  });
  it("rejects scope mismatch and excess budget before submission", async () => {
    await expect(
      createGenerationJob({ data }, "u1", { ...options, maxCost: 2 })
    ).rejects.toMatchObject({ status: 409 });
    expect(mocks.create).not.toHaveBeenCalled();
    mocks.find.mockResolvedValue({
      ...data,
      id: "foreign",
      input: { userId: "u2", executionRunId: "run1" },
    });
    await expect(
      createGenerationJob({ data }, "u1", options)
    ).rejects.toMatchObject({ status: 409 });
  });
  it("callback failure leaves a recoverable receipt and never claims upstream execution", async () => {
    await expect(
      createGenerationJob({ data }, "u1", {
        ...options,
        onTaskCreated: async () => {
          throw new Error("runner write failed");
        },
      })
    ).rejects.toThrow("runner write failed");
    expect(mocks.create).toHaveBeenCalledOnce();
    expect(mocks.update).not.toHaveBeenCalled();
  });
  it("only PENDING jobs are claimable", async () => {
    mocks.update.mockResolvedValueOnce({ count: 0 });
    expect(await claimGenerationJob("task1", true)).toBe(false);
    expect(mocks.update.mock.calls[0][0].where).toEqual({
      id: "task1",
      status: "PENDING",
    });
  });
  it("rejects a changed request using the same operation key", async () => {
    const task = await createGenerationJob({ data }, "u1", options);
    mocks.find.mockResolvedValue(task);
    await expect(
      createGenerationJob(
        { data: { ...data, input: { userId: "u1", prompt: "changed" } } },
        "u1",
        options
      )
    ).rejects.toMatchObject({ status: 409 });
    expect(mocks.create).toHaveBeenCalledOnce();
  });
  it("reuses one short-video reference job when only delivery URL signatures change", async () => {
    const referenced = {
      ...data,
      input: {
        userId: "u1",
        prompt: "same scene",
        referenceImage: "https://store.test/image?signature=old",
        referenceImages: ["https://store.test/image?signature=old"],
      },
    };
    const scoped = {
      operationKey: "sv-image-op",
      shortVideoParent: { runId: "sv1", leaseToken: "lease1" },
      referenceArtifactIdentity: "artifact1:" + "a".repeat(64),
      maxCost: 3,
    };
    const original = await createGenerationJob(
      { data: referenced },
      "u1",
      scoped
    );
    mocks.find.mockResolvedValue(original);
    const replay = await createGenerationJob(
      {
        data: {
          ...referenced,
          input: {
            ...referenced.input,
            referenceImage: "https://store.test/image?signature=new",
            referenceImages: ["https://store.test/image?signature=new"],
          },
        },
      },
      "u1",
      scoped
    );
    expect(replay.id).toBe(original.id);
    expect(mocks.create).toHaveBeenCalledOnce();
    expect(mocks.update).not.toHaveBeenCalled();
    const savedInput = original.input as Prisma.JsonObject;
    expect(savedInput.referenceImage).toBe(referenced.input.referenceImage);
    expect(savedInput.referenceImages).toEqual(
      referenced.input.referenceImages
    );
    expect(referenced.input.referenceImage).toContain("signature=old");
  });
  it("stable reference receipts still reject changed identity, prompt, user or run", async () => {
    const referenced = {
      ...data,
      input: {
        userId: "u1",
        prompt: "scene",
        referenceImage: "https://store.test/image?signature=old",
      },
    };
    const scoped = {
      operationKey: "sv-image-op",
      shortVideoParent: { runId: "sv1", leaseToken: "lease1" },
      referenceArtifactIdentity: "artifact1:" + "a".repeat(64),
      maxCost: 3,
    };
    const original = await createGenerationJob(
      { data: referenced },
      "u1",
      scoped
    );
    mocks.find.mockResolvedValue(original);
    await expect(
      createGenerationJob({ data: referenced }, "u1", {
        ...scoped,
        referenceArtifactIdentity: "artifact2:" + "a".repeat(64),
      })
    ).rejects.toMatchObject({ status: 409 });
    await expect(
      createGenerationJob({ data: referenced }, "u1", {
        ...scoped,
        referenceArtifactIdentity: "artifact1:" + "b".repeat(64),
      })
    ).rejects.toMatchObject({ status: 409 });
    await expect(
      createGenerationJob(
        {
          data: {
            ...referenced,
            input: { ...referenced.input, prompt: "changed" },
          },
        },
        "u1",
        scoped
      )
    ).rejects.toMatchObject({ status: 409 });
    await expect(
      createGenerationJob({ data: referenced }, "other", scoped)
    ).rejects.toMatchObject({ status: 409 });
    await expect(
      createGenerationJob({ data: referenced }, "u1", {
        ...scoped,
        shortVideoParent: { runId: "sv2", leaseToken: "lease2" },
      })
    ).rejects.toMatchObject({ status: 409 });
    expect(mocks.create).toHaveBeenCalledOnce();
  });
  it("rejects stable reference identity outside a short-video parent before creating a job", async () => {
    for (const scope of [{}, { executionRunId: "assistant-run" }])
      await expect(
        createGenerationJob({ data }, "u1", {
          ...scope,
          operationKey: "op",
          referenceArtifactIdentity: "artifact:hash",
        })
      ).rejects.toMatchObject({ status: 409 });
    expect(mocks.create).not.toHaveBeenCalled();
    expect(mocks.lock).not.toHaveBeenCalled();
  });
  it("rejects empty stable identity instead of disabling reference conflict checks", async () => {
    for (const referenceArtifactIdentity of ["", " "])
      await expect(
        createGenerationJob({ data }, "u1", {
          operationKey: "sv-op",
          shortVideoParent: { runId: "sv1", leaseToken: "lease" },
          referenceArtifactIdentity,
        })
      ).rejects.toMatchObject({ status: 409 });
    expect(mocks.create).not.toHaveBeenCalled();
  });
  it("preserves the original fingerprint for callers without stable reference identity", async () => {
    const legacy = {
      ...data,
      input: {
        userId: "u1",
        prompt: "legacy",
        referenceImage: "https://store.test/image?signature=old",
      },
    };
    const task = await createGenerationJob({ data: legacy }, "u1", options);
    const expected = createHash("sha256")
      .update(
        JSON.stringify({
          type: legacy.type,
          projectId: legacy.projectId,
          sceneId: legacy.sceneId,
          input: legacy.input,
          maxCost: options.maxCost,
          expectedSceneImageUrl: undefined,
          expectedVideoUrl: undefined,
          llmConfigId: undefined,
          disableRetries: undefined,
        })
      )
      .digest("hex");
    expect((task.input as Prisma.JsonObject).requestFingerprint).toBe(expected);
    mocks.find.mockResolvedValue(task);
    await expect(
      createGenerationJob(
        {
          data: {
            ...legacy,
            input: {
              ...legacy.input,
              referenceImage: "https://store.test/image?signature=new",
            },
          },
        },
        "u1",
        options
      )
    ).rejects.toMatchObject({ status: 409 });
    expect(mocks.create).toHaveBeenCalledOnce();
  });
  it("locks the running parent before claiming a child", async () => {
    expect(await claimGenerationJob("task1", true, "run1")).toBe(true);
    expect(mocks.run).toHaveBeenCalledWith({
      where: { id: "run1" },
      select: { output: true },
    });
    expect(mocks.lock).toHaveBeenCalledOnce();
    expect(mocks.update.mock.calls[0][0].data.status).toBe("PROCESSING");
  });
  it("does not submit a child after its parent is stopped", async () => {
    mocks.run.mockResolvedValue({ output: { status: "stopped" } });
    expect(await claimGenerationJob("task1", true, "run1")).toBe(false);
    expect(mocks.update).toHaveBeenCalledOnce();
    expect(mocks.update.mock.calls[0][0]).toMatchObject({
      where: { id: "task1", status: "PENDING" },
      data: { status: "FAILED", output: { notStarted: true, unknown: false } },
    });
  });
  it("requires a scene to belong to both the supplied project and user", async () => {
    mocks.ownProject.mockResolvedValue({ id: "p1" });
    mocks.ownScene.mockResolvedValue(null);
    await expect(
      assertGenerationOwnership("u1", "p1", "s1")
    ).rejects.toMatchObject({ status: 404 });
    expect(mocks.ownScene.mock.calls[0][0].where).toEqual({
      id: "s1",
      projectId: "p1",
      project: { userId: "u1" },
    });
  });
  it("a short-video reference receipt is claimable only with its current parent lease and scope", async () => {
    vi.stubEnv("SHORT_VIDEO_ENABLED", "true");
    vi.stubEnv("SHORT_VIDEO_AUTO_SUBMIT_ENABLED", "true");
    const parent = {
      id: "sv1",
      userId: "u1",
      status: "RUNNING",
      confirmedAt: new Date(),
      leaseToken: "lease",
      leaseUntil: new Date(Date.now() + 60_000),
      video: { projectId: "p1" },
      user: { id: "u1", role: "ADMIN", status: "ACTIVE" },
    };
    const child = {
      ...data,
      input: { userId: "u1", shortVideoRunId: "sv1", operationKey: "sv-op" },
    };
    mocks.shortVideoRun.mockResolvedValue(parent);
    mocks.shortVideoStep.mockResolvedValue({ operationKey: "sv-op" });
    mocks.run.mockResolvedValue(child);
    const scope = { runId: "sv1", leaseToken: "lease" };
    expect(await claimGenerationJob("task1", true, undefined, scope)).toBe(
      true
    );
    expect(mocks.update).toHaveBeenCalledOnce();
    mocks.update.mockClear();
    for (const changed of [
      { ...parent, leaseUntil: new Date(Date.now() - 1_000) },
      { ...parent, leaseToken: "old-lease" },
      { ...parent, status: "STOPPED" },
    ]) {
      mocks.shortVideoRun.mockResolvedValue(changed);
      expect(await claimGenerationJob("task1", true, undefined, scope)).toBe(
        false
      );
    }
    mocks.shortVideoRun.mockResolvedValue(parent);
    mocks.run.mockResolvedValue({
      ...child,
      input: { ...child.input, userId: "other" },
    });
    expect(await claimGenerationJob("task1", true, undefined, scope)).toBe(
      false
    );
    expect(mocks.update).not.toHaveBeenCalled();
  });
});
