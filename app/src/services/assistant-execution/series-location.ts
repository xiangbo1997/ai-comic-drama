import { prisma } from "@/lib/prisma";
import type { AssistantActionInput } from "./tool-types";

type Episode = {
  projectId?: string;
  episode: number;
  executionId?: string;
  download?: string;
  archivedLocations?: string[];
};

function lightKey(shots: { description: string; lighting: string | null }[]) {
  const keys = new Set(
    shots.map(({ description, lighting }) => {
      const heading = description.match(
        /^(?:【同镜续拍】)?(?:\d+-\d+\s+)?(内外|内\/外|内|外)\s+(日|夜|清晨|晨|黄昏|昏|傍晚)\s+/u
      );
      return heading
        ? [heading[1], heading[2], lighting ?? ""].join("|")
        : null;
    })
  );
  return keys.size === 1 ? [...keys][0] : null;
}

// 同一轮全剧制作只沿用已经交付的同地点空景。角色、临时陈设和道具状态仍按新一集安排。
export async function reuseSeriesLocation(
  input: Pick<AssistantActionInput, "projectId" | "runId" | "userId">,
  location: { id: string; locationKey: string; description: string | null },
  runId: string
) {
  const { userId, projectId } = input;
  const execution = await prisma.generationTask.findFirst({
    where: {
      id: input.runId,
      projectId,
      type: "SCRIPT_PARSE",
      AND: [
        { input: { path: ["kind"], equals: "assistant_execution_run" } },
        { input: { path: ["userId"], equals: userId } },
      ],
      output: { path: ["status"], equals: "running" },
    },
    select: { input: true },
  });
  const request = (
    execution?.input as { requestId?: string } | null
  )?.requestId?.match(/^series:([^:]+):([1-9]\d*)$/u);
  if (!request || Number(request[2]) < 2) return null;
  const parent = await prisma.generationTask.findFirst({
    where: {
      id: request[1],
      type: "SCRIPT_PARSE",
      AND: [
        { input: { path: ["kind"], equals: "creation_series_run" } },
        { input: { path: ["userId"], equals: userId } },
        { input: { path: ["runId"], equals: runId } },
      ],
      output: { path: ["status"], equals: "running" },
    },
    select: { output: true },
  });
  const state = parent?.output as {
    stop?: boolean;
    episodes?: Episode[];
  } | null;
  const episodes = state?.episodes;
  const current = episodes?.find(
    (e) =>
      e.episode === Number(request[2]) &&
      e.projectId === projectId &&
      e.executionId === input.runId
  );
  if (!current || state?.stop || !episodes) return null;
  const prior = episodes.filter(
    (e) =>
      e.episode < current.episode &&
      e.projectId &&
      e.executionId &&
      e.download &&
      e.archivedLocations?.length
  );
  if (!prior.length) return null;
  const { locationKey } = location;
  const owner = {
    userId,
    generationParams: { path: ["creationRunId"], equals: runId },
  };
  const scenes = {
    where: { locationKey },
    select: { description: true, lighting: true },
  };
  const target = await prisma.project.findFirst({
    where: { id: projectId, ...owner },
    select: { style: true, aspectRatio: true, scenes },
  });
  const light = target && lightKey(target.scenes);
  if (!target || !light) return null;
  const sources = await prisma.projectLocation.findMany({
    where: {
      projectId: { in: prior.map((e) => e.projectId!) },
      locationKey,
      imageUrl: { not: null },
      project: {
        ...owner,
        style: target.style,
        aspectRatio: target.aspectRatio,
      },
    },
    select: {
      id: true,
      imageUrl: true,
      projectId: true,
      project: { select: { scenes } },
    },
  });
  for (const ep of prior) {
    const source = sources.find((s) => s.projectId === ep.projectId);
    if (!source?.imageUrl || lightKey(source.project.scenes) !== light)
      continue;
    const imageUrl = source.imageUrl;
    const receipt = await prisma.generationTask.findFirst({
      where: {
        id: { in: ep.archivedLocations },
        projectId: ep.projectId,
        status: "COMPLETED",
        type: "IMAGE_GENERATE",
        AND: [
          { input: { path: ["kind"], equals: "assistant_location" } },
          { input: { path: ["userId"], equals: userId } },
          { input: { path: ["executionRunId"], equals: ep.executionId } },
          { output: { path: ["artifact", "selected"], equals: true } },
          { output: { path: ["artifact", "locationId"], equals: source.id } },
          { output: { path: ["artifact", "imageUrl"], equals: imageUrl } },
        ],
      },
      select: { id: true },
    });
    if (!receipt) continue;
    const saved = await prisma.projectLocation.updateMany({
      where: {
        id: location.id,
        locationKey,
        projectId,
        imageUrl: null,
        description: location.description,
        project: {
          ...owner,
          style: target.style,
          aspectRatio: target.aspectRatio,
        },
      },
      data: { imageUrl },
    });
    return saved.count === 1
      ? { imageUrl, reusedFromTaskId: receipt.id }
      : null;
  }
  return null;
}
