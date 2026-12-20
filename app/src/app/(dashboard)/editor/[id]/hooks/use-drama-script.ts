"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import type {
  DramaScriptArtifact,
  DramaScriptInput,
  StoryboardCell,
  StoryboardTableArtifact,
} from "@/types";
import { useToast } from "@/components/ui/toast";
import { toFriendlyError } from "@/lib/error-copy";
import type {
  DramaMarketResearch,
  DramaResearchInput,
} from "@/lib/drama-market-research";

const POLL_INTERVAL_MS = 2000;
const MAX_POLLS = 90; // 通用轻任务最多等待 3 分钟
const DRAMA_SCRIPT_MAX_POLLS = 480; // 最多 3 轮长文本生成，每轮至多 5 分钟
type DramaScriptRequest =
  | DramaScriptInput
  | { reviewDraftTaskId: string; draft: DramaScriptArtifact };

/** 短剧脚本记录（含 DB 元字段 + scriptDoc 主体） */
export interface ShortDramaScriptRecord {
  id: string;
  projectId: string;
  filmTitle: string | null;
  genre: string | null;
  durationSec: number;
  aspectRatio: string;
  style: string;
  protagonist: string | null;
  worldview: string | null;
  scriptDoc: DramaScriptArtifact | Record<string, unknown>;
  storyboard: unknown;
  gridImageUrl: string | null;
  version: number;
  createdAt: string;
  updatedAt: string;
}

/** 质量门禁失败仍返回待修稿供审阅，错误不能被转换成一次生成成功。 */
export class DramaScriptGenerationError extends Error {
  constructor(
    message: string,
    readonly rejectedDraft?: DramaScriptArtifact,
    readonly taskId?: string
  ) {
    super(message);
    this.name = "DramaScriptGenerationError";
  }
}

/**
 * 触发「世界观→结构化脚本」生成：POST 拿 taskId → 复用 /api/script/parse/[taskId] 轮询。
 * 返回 task.output（含 scriptId + DramaScriptArtifact 字段）。
 */
async function generateDramaScript(
  projectId: string,
  input: DramaScriptRequest
): Promise<{ scriptId: string } & DramaScriptArtifact> {
  const startRes = await fetch(`/api/projects/${projectId}/drama-script`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(
      "reviewDraftTaskId" in input
        ? { reviewDraftTaskId: input.reviewDraftTaskId }
        : input
    ),
  });
  if (!startRes.ok) {
    const err = await startRes.json().catch(() => ({}));
    throw new Error(err?.error ?? `生成失败 (HTTP ${startRes.status})`);
  }
  const { taskId } = (await startRes.json()) as { taskId: string };

  for (let i = 0; i < DRAMA_SCRIPT_MAX_POLLS; i++) {
    await new Promise((r) => setTimeout(r, POLL_INTERVAL_MS));
    const pollRes = await fetch(`/api/script/parse/${taskId}`);
    if (!pollRes.ok) {
      const err = await pollRes.json().catch(() => ({}));
      throw new Error(err?.error ?? `轮询失败 (HTTP ${pollRes.status})`);
    }
    const data = (await pollRes.json()) as {
      status: string;
      result?: { scriptId: string } & DramaScriptArtifact;
      rejectedDraft?: DramaScriptArtifact;
      error?: string;
    };
    if (data.status === "COMPLETED" && data.result) {
      return data.result;
    }
    if (data.status === "FAILED") {
      throw new DramaScriptGenerationError(
        data.error ?? "短剧脚本生成失败",
        data.rejectedDraft,
        taskId
      );
    }
  }
  throw new Error("生成超时，请稍后在脚本列表中查看");
}

/** 通用 task 轮询（复用 /api/script/parse/[taskId]，所有创作链 task 均 SCRIPT_PARSE 类型） */
async function pollTask<T>(
  startUrl: string,
  body?: unknown,
  options?: {
    signal?: AbortSignal;
    onTaskCreated?: (taskId: string) => void;
    maxPolls?: number;
  }
): Promise<T> {
  const startRes = await fetch(startUrl, {
    signal: options?.signal,
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: body ? JSON.stringify(body) : undefined,
  });
  if (!startRes.ok) {
    const err = await startRes.json().catch(() => ({}));
    throw new Error(err?.error ?? `请求失败 (HTTP ${startRes.status})`);
  }
  const { taskId } = (await startRes.json()) as { taskId: string };
  if (!/^[A-Za-z0-9_-]{1,128}$/.test(taskId))
    throw new Error("任务编号无效，请重试");
  options?.onTaskCreated?.(taskId);

  for (let i = 0; i < (options?.maxPolls ?? MAX_POLLS); i++) {
    await new Promise((resolve) => setTimeout(resolve, POLL_INTERVAL_MS));
    options?.signal?.throwIfAborted();
    const pollRes = await fetch(`/api/script/parse/${taskId}`, {
      signal: options?.signal,
    });
    if (!pollRes.ok) {
      const err = await pollRes.json().catch(() => ({}));
      throw new Error(err?.error ?? `轮询失败 (HTTP ${pollRes.status})`);
    }
    const data = (await pollRes.json()) as {
      status: string;
      result?: T;
      error?: string;
    };
    if (data.status === "COMPLETED" && data.result) return data.result;
    if (data.status === "FAILED") throw new Error(data.error ?? "生成失败");
  }
  throw new Error("生成超时，请稍后刷新查看");
}

/** 显式研究与生成脚本共用异步任务状态接口；这里只返回真实完成任务。 */
export async function researchDramaMarket(
  projectId: string,
  input: DramaResearchInput,
  signal?: AbortSignal
): Promise<{ taskId: string; report: DramaMarketResearch }> {
  let taskId = "";
  const report = await pollTask<DramaMarketResearch>(
    `/api/projects/${encodeURIComponent(projectId)}/drama-research`,
    input,
    {
      signal,
      maxPolls: 180, // 来源搜索与分析各有独立超时，研究单独允许6分钟。
      onTaskCreated: (id) => {
        taskId = id;
      },
    }
  );
  return { taskId, report };
}

/** 短剧脚本创作 hook：生成 + 列表查询 + 打磨更新 + 九宫格分镜表 + 九宫格图 */
export function useDramaScript(
  projectId: string,
  { enabled = true, recoverTask = false } = {}
) {
  const queryClient = useQueryClient();
  const toast = useToast();
  const queryKey = ["drama-script", projectId];

  // 统一失败反馈：此前 5 个 mutation 全部无 onError，生成/保存失败对
  // 用户完全静默——干等或误以为成功（ux-crosscut P0-2）
  const reportError = (error: unknown, fallback: string) => {
    const fe = toFriendlyError(error, fallback);
    toast.error(fe.message, fe.cta);
  };

  const listQuery = useQuery<{
    scripts: ShortDramaScriptRecord[];
    task?: {
      id: string;
      status: string;
      error?: string;
      rejectedDraft?: DramaScriptArtifact;
    } | null;
  }>({
    queryKey: recoverTask ? [...queryKey, "task"] : queryKey,
    queryFn: async () => {
      const res = await fetch(
        `/api/projects/${projectId}/drama-script${recoverTask ? "?task=latest" : ""}`
      );
      if (!res.ok) throw new Error("获取脚本列表失败");
      return res.json();
    },
    enabled,
    refetchInterval: (query) =>
      isDramaScriptProcessing(query.state.data?.task?.status)
        ? POLL_INTERVAL_MS
        : false,
  });

  const generateMutation = useMutation({
    mutationFn: (input: DramaScriptRequest) =>
      generateDramaScript(projectId, input),
    onSuccess: () => queryClient.invalidateQueries({ queryKey }),
    onError: (error) => {
      if (recoverTask) void queryClient.invalidateQueries({ queryKey });
      reportError(error, "短剧脚本生成失败");
    },
  });

  const updateMutation = useMutation({
    mutationFn: async (args: {
      scriptId: string;
      data: Partial<ShortDramaScriptRecord>;
    }) => {
      const res = await fetch(
        `/api/projects/${projectId}/drama-script/${args.scriptId}`,
        {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(args.data),
        }
      );
      if (!res.ok) {
        const err = await res.json().catch(() => ({}));
        throw new Error(err?.error ?? "更新失败");
      }
      return res.json();
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey });
    },
    onError: (error) => reportError(error, "脚本保存失败，请重试"),
  });

  // 阶段2：生成九宫格分镜表（消费已生成的脚本）
  const generateStoryboardMutation = useMutation({
    mutationFn: (scriptId: string) =>
      pollTask<StoryboardTableArtifact & { scriptId: string }>(
        `/api/projects/${projectId}/drama-script/${scriptId}/storyboard`
      ),
    onSuccess: () => queryClient.invalidateQueries({ queryKey }),
    onError: (error) => reportError(error, "九宫格分镜表生成失败"),
  });

  // 阶段2：逐格打磨分镜表（提交完整 9 格）
  const updateStoryboardMutation = useMutation({
    mutationFn: async (args: {
      scriptId: string;
      cells: StoryboardCell[];
      expectedSourceBasis: string;
      expectedVersion: number;
    }) => {
      const res = await fetch(
        `/api/projects/${projectId}/drama-script/${args.scriptId}/storyboard`,
        {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            storyboard: { cells: args.cells },
            expectedSourceBasis: args.expectedSourceBasis,
            expectedVersion: args.expectedVersion,
          }),
        }
      );
      if (!res.ok) {
        const err = await res.json().catch(() => ({}));
        throw new Error(err?.error ?? "更新失败");
      }
      return res.json();
    },
    onSuccess: () => queryClient.invalidateQueries({ queryKey }),
    onError: (error) => reportError(error, "分镜表保存失败，请重试"),
  });

  // 阶段3：一键生成九宫格合成图（扣积分，复用 generate 流程同步返回）
  const generateGridImageMutation = useMutation({
    mutationFn: async (args: { scriptId: string; imageConfigId?: string }) => {
      const res = await fetch(
        `/api/projects/${projectId}/drama-script/${args.scriptId}/grid-image`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ imageConfigId: args.imageConfigId }),
        }
      );
      if (!res.ok) {
        const err = await res.json().catch(() => ({}));
        throw new Error(err?.error ?? "生成九宫格图失败");
      }
      return res.json() as Promise<{ gridImageUrl: string; cost: number }>;
    },
    onSuccess: () => queryClient.invalidateQueries({ queryKey }),
    onError: (error) => reportError(error, "九宫格图生成失败"),
  });

  return {
    scripts: listQuery.data?.scripts ?? [],
    isLoading: listQuery.isLoading,
    listError: listQuery.error,
    retryList: listQuery.refetch,
    task: listQuery.data?.task,
    taskProcessing: isDramaScriptProcessing(listQuery.data?.task?.status),
    generateMutation,
    updateMutation,
    generateStoryboardMutation,
    updateStoryboardMutation,
    generateGridImageMutation,
  };
}

function isDramaScriptProcessing(status?: string) {
  return status === "PENDING" || status === "PROCESSING";
}
