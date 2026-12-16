import { randomUUID } from "node:crypto";
import { afterAll, expect, it, vi } from "vitest";
import { prisma } from "@/lib/prisma";
import { generateDramaScript } from "@/services/drama-script";
import { persistCreationArtifacts } from "@/services/creation-agent-artifacts";
import {
  readCreationRun,
  retryCreationRun,
  runOneCreationTask,
} from "@/services/creation-agent";

vi.mock("@/lib/ai-config", () => ({
  getUserLLMConfig: vi.fn(async () => ({})),
}));
vi.mock("@/services/drama-script", () => ({ generateDramaScript: vi.fn() }));
vi.mock("@/services/creation-agent-artifacts", () => ({
  persistCreationArtifacts: vi.fn(),
}));

afterAll(() => prisma.$disconnect());

it("复用成功分集，重试保存跳过模型，旧重试令牌不能再次运行", async () => {
  const userId = randomUUID();
  const brief = {
    title: "分集重试",
    requirements: "一位店主重新拾起旧日梦想的完整故事",
    audience: "大众现实向",
    style: "现实风格",
    aspectRatio: "9:16",
    episodeCount: 2,
    seconds: 30,
  };
  const row = await prisma.generationTask.create({
    data: {
      type: "SCRIPT_PARSE",
      status: "PROCESSING",
      input: {
        kind: "creation_agent",
        userId,
        brief,
        configId: "config",
        modelId: "model",
      },
    },
  });
  const artifact = {
    scenes: [{ title: "店内", description: "老板开门", durationSec: 30 }],
  } as Awaited<ReturnType<typeof generateDramaScript>>;
  const script = vi.mocked(generateDramaScript);
  script
    .mockResolvedValueOnce(artifact)
    .mockRejectedValueOnce(new Error("第二集生成失败"))
    .mockResolvedValueOnce(artifact);
  const save = vi.mocked(persistCreationArtifacts);
  save
    .mockRejectedValueOnce(new Error("模拟数据库保存失败"))
    .mockResolvedValueOnce({
      screenplayId: "screenplay",
      storyboardId: "storyboard",
      episodes: [],
    });
  try {
    await runOneCreationTask(row.id);
    const first = await readCreationRun(userId, row.id);
    expect(first).toMatchObject({
      status: "failed",
      completedEpisodes: 1,
      retry: { phase: "writing" },
    });
    expect(
      await retryCreationRun(randomUUID(), row.id, first!.retry!.token)
    ).toBeNull();
    await retryCreationRun(userId, row.id, first!.retry!.token);
    await vi.waitFor(
      async () =>
        expect(await readCreationRun(userId, row.id)).toMatchObject({
          status: "failed",
          completedEpisodes: 2,
          retry: { phase: "saving" },
        }),
      { timeout: 10_000 }
    );
    const second = await readCreationRun(userId, row.id);
    expect(
      await retryCreationRun(userId, row.id, first!.retry!.token)
    ).toMatchObject({ status: "failed" });
    await retryCreationRun(userId, row.id, second!.retry!.token);
    await vi.waitFor(
      async () =>
        expect(await readCreationRun(userId, row.id)).toMatchObject({
          status: "ready",
        }),
      { timeout: 10_000 }
    );
    expect(script).toHaveBeenCalledTimes(3);
    expect(script.mock.calls[2][0].worldview).toContain("第2集");
    expect(save).toHaveBeenCalledTimes(2);
    expect(
      save.mock.calls[1][4].episodes.map((episode) => episode.title)
    ).toEqual(["第1集", "第2集"]);
  } finally {
    await prisma.generationTask.delete({ where: { id: row.id } });
  }
});
