import { randomUUID } from "node:crypto";
import { prisma } from "@/lib/prisma";
import { getUserLLMConfig } from "@/lib/ai-config";
import { checkTextSafety } from "@/lib/content-safety";
import { chatCompletion } from "@/services/ai";
import { generateDramaScript } from "@/services/drama-script";
import { parseLooseJSON } from "@/lib/json-repair";
import {
  CreationBriefZ,
  type CreationBrief,
  type CreationMessage,
  type CreationOutput,
  type CreationRun,
} from "@/lib/creation-agent";
import { persistCreationArtifacts } from "./creation-agent-artifacts";

type TaskRow = Awaited<ReturnType<typeof prisma.generationTask.findFirst>>;

const workerState = globalThis as unknown as {
  creationAgentWorker?: ReturnType<typeof setInterval>;
  creationAgentSweep?: boolean;
  creationAgentInFlight?: Set<string>;
};
const inFlight = (workerState.creationAgentInFlight ??= new Set<string>());

function inputOf(task: NonNullable<TaskRow>) {
  return (task.input ?? {}) as {
    kind?: string;
    userId?: string;
    brief?: unknown;
    configId?: string;
    modelId?: string;
    operationId?: string;
  };
}

function outputOf(task: NonNullable<TaskRow>) {
  return (task.output ?? {}) as {
    status?: CreationRun["status"];
    brief?: CreationBrief;
    configId?: string;
    modelId?: string;
    error?: string | null;
    result?: CreationRun["result"];
    claimToken?: string;
    leaseUntil?: number;
    checkpoint?: CreationOutput;
    retry?: CreationRun["retry"];
  };
}

function view(task: NonNullable<TaskRow>): CreationRun {
  const input = inputOf(task);
  const output = outputOf(task);
  let brief: CreationBrief;
  try {
    brief = CreationBriefZ.parse(output.brief ?? input.brief);
  } catch {
    brief = {
      title: "未命名作品",
      requirements: "任务数据损坏，请重新开始自动制作。",
      audience: "大众现实向",
      style: "现实向都市短剧",
      aspectRatio: "9:16",
      episodeCount: 1,
      seconds: 60,
    };
  }
  const status =
    output.status ??
    (task.status === "COMPLETED"
      ? "ready"
      : task.status === "FAILED"
        ? "failed"
        : "queued");
  return {
    id: task.id,
    status,
    brief,
    modelId: output.modelId ?? input.modelId ?? "",
    configId: output.configId ?? input.configId ?? "",
    error: output.error ?? task.error ?? null,
    ...(output.checkpoint && {
      completedEpisodes: output.checkpoint.episodes.length,
    }),
    ...(output.retry && status === "failed" && { retry: output.retry }),
    ...(output.result ? { result: output.result } : {}),
  };
}

export async function readCreationRun(userId: string, id?: string) {
  const task = await prisma.generationTask.findFirst({
    where: {
      type: "SCRIPT_PARSE",
      ...(id ? { id } : {}),
      AND: [
        { input: { path: ["kind"], equals: "creation_agent" } },
        ...(id ? [] : [{ input: { path: ["userId"], equals: userId } }]),
      ],
    },
    orderBy: { createdAt: "desc" },
  });
  if (!task) return null;
  const input = inputOf(task);
  if (input.userId !== userId) return null;
  return view(task);
}

export async function chatCreation(
  userId: string,
  messages: CreationMessage[],
  currentBrief: CreationBrief,
  configId?: string,
  modelId?: string,
  askWhenNeeded = false
) {
  const config = await getUserLLMConfig(userId, configId, modelId);
  if (!config) throw new Error("请先在「设置 > AI 模型配置」中配置大语言模型");
  const brief = CreationBriefZ.parse(currentBrief);
  const trimmed = messages.slice(-12).map((message) => ({
    role: message.role,
    content: message.content.slice(0, 6000),
  }));
  const response = await chatCompletion(
    [
      {
        role: "system",
        content:
          "你是短剧创作 Agent。根据对话填写结构化创作需求。只返回 JSON，格式为 {reply:string,brief:{title,requirements,audience,style,aspectRatio,episodeCount,seconds},question?:string}。保留用户明确的设定，缺少的字段使用当前 brief。episodeCount 范围 1-10，seconds 范围 30-120。reply 用中文简短说明已填写的内容。" +
          (askWhenNeeded
            ? " 用户发来可执行的故事构思就直接开始。若只打招呼、只想讨论、目标互相冲突，或确实无法确定作品内容，用 question 提一个聚焦问题，此时不会启动制作。已有上下文可确定时省略 question。"
            : ""),
      },
      {
        role: "user",
        content: JSON.stringify({ currentBrief: brief, messages: trimmed }),
      },
    ],
    { config, model: modelId || config.model, maxTokens: 1800 }
  );
  const parsed = parseLooseJSON(response);
  const result = parsed as {
    reply?: unknown;
    brief?: unknown;
    question?: unknown;
  };
  const nextBrief = CreationBriefZ.parse({ ...brief, ...(result.brief ?? {}) });
  return {
    reply:
      typeof result.reply === "string"
        ? result.reply.slice(0, 2000)
        : "我已根据你的描述更新创作需求。",
    brief: nextBrief,
    ...(askWhenNeeded &&
      typeof result.question === "string" &&
      result.question.trim() && { question: result.question.slice(0, 1500) }),
  };
}

export async function createCreationRun(
  userId: string,
  briefInput: CreationBrief,
  configId: string,
  modelId: string,
  operationId: string,
  conversationThread?: string
) {
  const brief = CreationBriefZ.parse(briefInput);
  if (!configId || !modelId) throw new Error("请选择已测试成功的大语言模型");
  if (!/^[A-Za-z0-9_-]{1,128}$/.test(operationId))
    throw new Error("操作标识无效");
  const task = await prisma.$transaction(async (tx) => {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${`creation-agent:${userId}:${operationId}`}, 0))`;
    const existing = await tx.generationTask.findFirst({
      where: {
        type: "SCRIPT_PARSE",
        input: { path: ["kind"], equals: "creation_agent" },
        AND: [
          { input: { path: ["userId"], equals: userId } },
          { input: { path: ["operationId"], equals: operationId } },
        ],
      },
      orderBy: { createdAt: "desc" },
    });
    if (existing) return existing;
    return tx.generationTask.create({
      data: {
        type: "SCRIPT_PARSE",
        status: "PROCESSING",
        input: {
          kind: "creation_agent",
          userId,
          operationId,
          ...(conversationThread && { conversationThread }),
          brief: JSON.parse(JSON.stringify(brief)),
          configId,
          modelId,
        },
        output: {
          status: "queued",
          brief: JSON.parse(JSON.stringify(brief)),
          configId,
          modelId,
        },
        startedAt: new Date(),
      },
    });
  });
  if (!inFlight.has(task.id)) {
    inFlight.add(task.id);
    void runOneCreationTask(task.id).finally(() => inFlight.delete(task.id));
  }
  return view(task);
}

export async function stopCreationRun(userId: string, id: string) {
  return prisma.$transaction(async (tx) => {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${`creation-task:${id}`}, 0))`;
    const task = await tx.generationTask.findFirst({
      where: {
        id,
        type: "SCRIPT_PARSE",
        input: { path: ["kind"], equals: "creation_agent" },
      },
    });
    if (!task || inputOf(task).userId !== userId) return null;
    const output = outputOf(task);
    if (["ready", "failed", "stopped"].includes(output.status ?? ""))
      return view(task);
    const updated = await tx.generationTask.update({
      where: { id },
      data: {
        status: "FAILED",
        error: "用户已停止自动制作",
        completedAt: new Date(),
        output: { ...output, status: "stopped", error: "用户已停止自动制作" },
      },
    });
    return view(updated);
  });
}

export async function retryCreationRun(
  userId: string,
  id: string,
  token: string
) {
  const updated = await prisma.$transaction(async (tx) => {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${`creation-task:${id}`}, 0))`;
    const task = await tx.generationTask.findUnique({ where: { id } });
    if (
      !task ||
      inputOf(task).kind !== "creation_agent" ||
      inputOf(task).userId !== userId
    )
      return null;
    const output = outputOf(task);
    if (
      task.status !== "FAILED" ||
      output.status !== "failed" ||
      output.retry?.token !== token
    )
      return task;
    const {
      claimToken: _claim,
      leaseUntil: _lease,
      retry: _retry,
      ...saved
    } = output;
    return tx.generationTask.update({
      where: { id },
      data: {
        status: "PROCESSING",
        error: null,
        completedAt: null,
        output: { ...saved, status: "queued", error: null },
      },
    });
  });
  if (updated?.status === "PROCESSING" && !inFlight.has(id)) {
    inFlight.add(id);
    void runOneCreationTask(id).finally(() => inFlight.delete(id));
  }
  return updated ? view(updated) : null;
}

function toOutput(
  brief: CreationBrief,
  artifacts: Awaited<ReturnType<typeof generateDramaScript>>[],
  offset = 0
): CreationOutput {
  const assets = new Map<string, CreationOutput["assets"][number]>();
  const episodes = artifacts.map((artifact, index) => ({
    title: `第${offset + index + 1}集`,
    shots: artifact.scenes.map((scene) => {
      const characters = scene.characters ?? [];
      const props = scene.props ?? [];
      for (const name of props)
        assets.set(`prop:${name}`, {
          kind: "prop",
          name,
          description: `剧情道具：${name}`,
        });
      for (const name of characters)
        assets.set(`character:${name}`, {
          kind: "character",
          name,
          description: `${name}，由剧本生成的角色`,
        });
      if (scene.locationKey)
        assets.set(`location:${scene.locationKey}`, {
          kind: "location",
          name: scene.locationKey,
          description: `故事场景：${scene.locationKey}`,
        });
      return {
        heading: scene.title,
        location: scene.locationKey ?? "未定场景",
        description: [scene.description, scene.actionBeat]
          .filter(Boolean)
          .join("。"),
        speaker: scene.narration ? "旁白" : (scene.characters?.[0] ?? ""),
        dialogue: scene.dialogue ?? scene.narration ?? "",
        cameraMovement: scene.cameraMovement ?? "固定",
        duration: Math.max(1, Math.round(scene.durationSec)),
        characters,
        props,
      };
    }),
  }));
  return { episodes, assets: [...assets.values()] };
}

export async function runOneCreationTask(id: string) {
  const claimToken = randomUUID();
  const task = await prisma.$transaction(async (tx) => {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${`creation-task:${id}`}, 0))`;
    const row = await tx.generationTask.findUnique({ where: { id } });
    if (!row || row.status !== "PROCESSING") return null;
    const existing = outputOf(row);
    if (["stopped", "ready", "failed"].includes(existing.status ?? ""))
      return null;
    if (existing.leaseUntil && existing.leaseUntil > Date.now()) return null;
    return tx.generationTask.update({
      where: { id },
      data: {
        output: {
          ...existing,
          status:
            existing.checkpoint &&
            existing.checkpoint.episodes.length ===
              CreationBriefZ.safeParse(inputOf(row).brief).data?.episodeCount
              ? "saving"
              : "writing",
          claimToken,
          leaseUntil: Date.now() + 30 * 60_000,
        },
      },
    });
  });
  if (!task) return;
  const input = inputOf(task);
  const brief = CreationBriefZ.parse(input.brief);
  const configId = input.configId ?? "";
  const modelId = input.modelId ?? "";
  let checkpoint: CreationOutput = outputOf(task).checkpoint ?? {
    episodes: [],
    assets: [],
  };
  let phase: "writing" | "saving" =
    checkpoint.episodes.length === brief.episodeCount ? "saving" : "writing";
  async function saveCheckpoint() {
    const saved = await prisma.generationTask.updateMany({
      where: {
        id,
        status: "PROCESSING",
        output: { path: ["claimToken"], equals: claimToken },
      },
      data: {
        output: {
          status: phase,
          brief,
          configId,
          modelId,
          claimToken,
          checkpoint,
          leaseUntil: Date.now() + 30 * 60_000,
        },
      },
    });
    return saved.count === 1;
  }
  try {
    const config =
      phase === "writing"
        ? await getUserLLMConfig(input.userId ?? "", configId, modelId)
        : null;
    if (phase === "writing" && !config)
      throw new Error("大语言模型配置不可用，请重新测试模型");
    for (
      let episode = checkpoint.episodes.length + 1;
      episode <= brief.episodeCount;
      episode++
    ) {
      const current = await prisma.generationTask.findUnique({
        where: { id },
        select: { status: true, output: true },
      });
      if (
        current?.status !== "PROCESSING" ||
        (current.output as { claimToken?: string } | null)?.claimToken !==
          claimToken
      )
        return;
      const artifact = await generateDramaScript(
        {
          worldview:
            brief.requirements +
            `\n请生成第${episode}集（共${brief.episodeCount}集）。` +
            (episode === brief.episodeCount
              ? "收束全剧核心冲突，按用户的结尾要求保留余味。"
              : "本集结尾留下可继续的戏剧钩子。") +
            (checkpoint.episodes.length
              ? "\n前面各集已经确定的关键场次（继承人物身份、关系和剧情结果）：\n" +
                checkpoint.episodes
                  .map(
                    (item) =>
                      item.title +
                      "：" +
                      item.shots
                        .map((shot) => shot.description)
                        .join(" ")
                        .slice(-700)
                  )
                  .join("\n")
              : ""),
          filmTitle: brief.title,
          genre: brief.audience,
          durationSec: brief.seconds,
          aspectRatio: brief.aspectRatio,
          style: brief.style,
        },
        config ?? undefined,
        { userId: input.userId ?? "" }
      );
      const next = toOutput(brief, [artifact], episode - 1);
      if (!checkTextSafety(JSON.stringify(next)).safe)
        throw new Error("本集生成内容未通过内容安全检查");
      checkpoint = {
        episodes: [...checkpoint.episodes, ...next.episodes],
        assets: [
          ...new Map(
            [...checkpoint.assets, ...next.assets].map((asset) => [
              `${asset.kind}:${asset.name}`,
              asset,
            ])
          ).values(),
        ],
      };
      if (!(await saveCheckpoint())) return;
    }
    const output = checkpoint;
    const safety = checkTextSafety(JSON.stringify({ brief, output }));
    if (!safety.safe) throw new Error("生成内容未通过内容安全检查");
    phase = "saving";
    if (!(await saveCheckpoint())) return;
    await prisma.$transaction(
      async (tx) => {
        await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${`creation-task:${id}`}, 0))`;
        const current = await tx.generationTask.findUnique({ where: { id } });
        const currentOutput = current ? outputOf(current) : null;
        if (
          !current ||
          current.status !== "PROCESSING" ||
          currentOutput?.claimToken !== claimToken ||
          currentOutput.status === "stopped"
        )
          return;
        const result = await persistCreationArtifacts(
          tx,
          input.userId ?? "",
          id,
          brief,
          output
        );
        await tx.generationTask.update({
          where: { id },
          data: {
            status: "COMPLETED",
            output: { status: "ready", brief, configId, modelId, result },
            completedAt: new Date(),
            error: null,
          },
        });
      },
      { timeout: 60_000 }
    );
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    await prisma
      .$transaction(async (tx) => {
        await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${`creation-task:${id}`}, 0))`;
        const current = await tx.generationTask.findUnique({ where: { id } });
        const currentOutput = current ? outputOf(current) : null;
        if (
          !current ||
          current.status !== "PROCESSING" ||
          currentOutput?.claimToken !== claimToken
        )
          return;
        await tx.generationTask.update({
          where: { id },
          data: {
            status: "FAILED",
            output: {
              status: "failed",
              brief,
              configId,
              modelId,
              error: message.slice(0, 2000),
              claimToken,
              checkpoint,
              retry: { phase, token: claimToken },
            },
            error: message.slice(0, 2000),
            completedAt: new Date(),
          },
        });
      })
      .catch(() => {});
  }
}

export async function sweepCreationAgentTasks() {
  if (workerState.creationAgentSweep) return;
  workerState.creationAgentSweep = true;
  try {
    const tasks = await prisma.generationTask.findMany({
      where: {
        type: "SCRIPT_PARSE",
        status: "PROCESSING",
        input: { path: ["kind"], equals: "creation_agent" },
      },
      orderBy: { updatedAt: "asc" },
      take: 10,
    });
    for (const task of tasks) {
      if (inFlight.has(task.id)) continue;
      inFlight.add(task.id);
      void runOneCreationTask(task.id).finally(() => inFlight.delete(task.id));
    }
  } finally {
    workerState.creationAgentSweep = false;
  }
}

export function startCreationAgentWorker() {
  if (workerState.creationAgentWorker) return;
  workerState.creationAgentWorker = setInterval(
    () => void sweepCreationAgentTasks().catch(() => {}),
    15_000
  );
  workerState.creationAgentWorker.unref();
  void sweepCreationAgentTasks().catch(() => {});
}
