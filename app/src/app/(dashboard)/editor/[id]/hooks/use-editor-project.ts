"use client";

import { useState, useCallback } from "react";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import type { Scene, Character, ProjectDetail, ParsedScript } from "@/types";
import { useToast } from "@/components/ui/toast";

// ============ API 函数 ============

async function fetchProject(id: string): Promise<ProjectDetail> {
  const res = await fetch(`/api/projects/${id}`);
  if (!res.ok) throw new Error("Failed to fetch project");
  return res.json();
}

async function apiUpdateProject(
  id: string,
  data: Partial<ProjectDetail>,
  baseParams?: ProjectDetail["generationParams"]
) {
  const res = await fetch(`/api/projects/${id}`, {
    method: "PATCH",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      ...data,
      ...(data.generationParams !== undefined && baseParams !== undefined
        ? { generationParamsBase: baseParams ?? {} }
        : {}),
    }),
  });
  if (!res.ok) {
    const body = await res.json().catch(() => null);
    throw new Error(body?.error ?? "项目保存失败，请稍后重试");
  }
  return res.json();
}

/**
 * 解析轮询超时（毫秒）按提交文本长度自适应。
 *
 * 背景：长篇小说（≤20 万字）先分块压缩再解析，可能远超原 5 分钟。
 * 公式：≤10000 字维持 5 分钟基线；每多 2 万字 +2 分钟；上限 20 分钟。
 * 抽成纯函数便于单测。
 */
export function parsePollTimeoutMs(textLength: number): number {
  const BASE_MS = 5 * 60 * 1000; // 5 分钟基线
  const BASE_THRESHOLD = 10000; // 该长度内维持基线
  const STEP_CHARS = 20000; // 每 2 万字
  const STEP_MS = 2 * 60 * 1000; // 加 2 分钟
  const MAX_MS = 20 * 60 * 1000; // 上限 20 分钟

  if (textLength <= BASE_THRESHOLD) return BASE_MS;
  const extraSteps = Math.ceil((textLength - BASE_THRESHOLD) / STEP_CHARS);
  return Math.min(MAX_MS, BASE_MS + extraSteps * STEP_MS);
}

/**
 * Hotfix2 方案 B (2026-05-21)：剧本解析异步化 + 轮询
 *
 * 旧行为：单次 POST 等响应（30-120 秒）→ Cloudflare 100s 超时切断 → 用户看到 524
 * 新行为：
 *   1) POST 拿 taskId（< 100ms 完成）
 *   2) 每 2s GET /api/script/parse/[taskId] 轮询
 *   3) status === "COMPLETED" 返回 result；"FAILED" 抛错；"PROCESSING" 继续轮询
 *   4) 超时按提交文本长度自适应（长篇小说压缩+解析可能远超 5 分钟）
 */
async function parseScript(
  text: string,
  projectId?: string
): Promise<ParsedScript> {
  // 步骤 1：POST 立即拿 taskId。带 projectId：系列续集时服务端注入既定设定，
  // 让解析结果不与前作矛盾（人物名/状态/世界观）。
  const startRes = await fetch("/api/script/parse", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(projectId ? { text, projectId } : { text }),
  });
  if (!startRes.ok) {
    const errBody = await startRes.json().catch(() => ({}));
    throw new Error(errBody?.error ?? "Failed to start script parse task");
  }
  // 服务端返回 { taskId, status: "PROCESSING" }；兼容 ?sync=true 直接返回 ParsedScript
  const startData = (await startRes.json()) as
    | { taskId: string; status: "PROCESSING" }
    | ParsedScript;

  // 兼容：sync 路径直接返回完整 ParsedScript（无 taskId 字段）
  if (!("taskId" in startData)) {
    return startData;
  }

  // 步骤 2：轮询任务状态
  const taskId = startData.taskId;
  const POLL_INTERVAL_MS = 2000;
  // 超时按提交文本长度自适应：短文 5 分钟，长篇小说最长 20 分钟
  const MAX_POLL_MS = parsePollTimeoutMs(text.length);
  const deadline = Date.now() + MAX_POLL_MS;

  while (Date.now() < deadline) {
    await new Promise((r) => setTimeout(r, POLL_INTERVAL_MS));

    const pollRes = await fetch(`/api/script/parse/${taskId}`);
    if (!pollRes.ok) {
      const errBody = await pollRes.json().catch(() => ({}));
      throw new Error(errBody?.error ?? `Poll failed (HTTP ${pollRes.status})`);
    }

    const pollData = (await pollRes.json()) as {
      status: "PENDING" | "PROCESSING" | "COMPLETED" | "FAILED";
      result?: ParsedScript;
      error?: string;
    };

    if (pollData.status === "COMPLETED" && pollData.result) {
      return pollData.result;
    }
    if (pollData.status === "FAILED") {
      throw new Error(pollData.error ?? "Script parse failed");
    }
    // PENDING / PROCESSING → 继续等
  }

  const waitedMinutes = Math.round(MAX_POLL_MS / 60000);
  throw new Error(`剧本解析超时（已等待 ${waitedMinutes} 分钟）`);
}

async function saveScenes(
  projectId: string,
  scenes: Record<string, unknown>[]
) {
  const res = await fetch(`/api/projects/${projectId}/scenes`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ scenes }),
  });
  if (!res.ok) throw new Error("Failed to save scenes");
  return res.json();
}

export async function apiUpdateScene(
  projectId: string,
  sceneId: string,
  data: Partial<Scene>
) {
  const res = await fetch(`/api/projects/${projectId}/scenes/${sceneId}`, {
    method: "PATCH",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(data),
  });
  if (!res.ok) {
    const body = await res.json().catch(() => null);
    throw new Error(body?.error ?? "分镜保存失败，请重试");
  }
  return res.json();
}

/**
 * 编辑器的角色选择器需要用户「全部」角色，故刻意不带 `limit`，
 * 走 GET /api/characters 的旧版全量数组形状（见 types/pagination.ts）。
 */
async function fetchAllCharacters(): Promise<Character[]> {
  const res = await fetch("/api/characters");
  if (!res.ok) throw new Error("Failed to fetch characters");
  return res.json();
}

async function updateProjectCharacters(
  projectId: string,
  characterIds: string[]
) {
  const res = await fetch(`/api/projects/${projectId}/characters`, {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ characterIds }),
  });
  if (!res.ok) throw new Error("Failed to update project characters");
  return res.json();
}

// ============ Hook ============

export function useEditorProject(projectId: string) {
  const queryClient = useQueryClient();
  const toast = useToast();

  const [inputText, setInputText] = useState("");
  const [selectedSceneId, setSelectedSceneId] = useState<string | null>(null);
  const [editingTitle, setEditingTitle] = useState(false);
  const [title, setTitle] = useState("");
  const [showCharacterManager, setShowCharacterManager] = useState(false);
  const [selectedCharacterIds, setSelectedCharacterIds] = useState<Set<string>>(
    new Set()
  );

  const {
    data: project,
    dataUpdatedAt: projectUpdatedAt,
    isLoading,
    error,
  } = useQuery({
    queryKey: ["project", projectId],
    queryFn: () => fetchProject(projectId),
    enabled: projectId !== "new",
    // 有任一分镜处于 PROCESSING 时每 5s 轮询，全部结束自动停。
    // 修复：视频/配音等异步任务此前无轮询 + staleTime 60s + 不 refetchOnFocus，
    // 卡片一直停在「生成中」直到用户手动操作才刷新（perf-frontend P1）。
    refetchInterval: (query) => {
      const data = query.state.data as ProjectDetail | undefined;
      const hasProcessing = data?.scenes?.some(
        (s) =>
          s.imageStatus === "PROCESSING" ||
          s.videoStatus === "PROCESSING" ||
          s.audioStatus === "PROCESSING"
      );
      return hasProcessing ? 5000 : false;
    },
  });

  const characterQuery = useQuery({
    queryKey: ["characters"],
    queryFn: fetchAllCharacters,
    enabled: showCharacterManager,
  });
  const allCharacters = characterQuery.data ?? [];

  const invalidateProject = useCallback(() => {
    queryClient.invalidateQueries({ queryKey: ["project", projectId] });
  }, [queryClient, projectId]);

  // 更新项目角色关联
  const updateCharactersMutation = useMutation({
    mutationFn: (characterIds: string[]) =>
      updateProjectCharacters(projectId, characterIds),
    onSuccess: () => {
      invalidateProject();
      setShowCharacterManager(false);
    },
  });

  // 对话框打开时快照项目角色 → 初始化 selectedCharacterIds
  // 参考 React 19 指南 "Adjusting some state when a prop changes"：
  // 用渲染期间同步 state（追踪前值），避免 useEffect 里的级联渲染。
  // https://react.dev/reference/react/useState#storing-information-from-previous-renders
  const [prevShowCharacterManager, setPrevShowCharacterManager] =
    useState(false);
  if (showCharacterManager !== prevShowCharacterManager) {
    setPrevShowCharacterManager(showCharacterManager);
    if (showCharacterManager && project) {
      setSelectedCharacterIds(
        new Set(project.characters.map((c) => c.character.id))
      );
    }
  }

  // project 首次加载（或切换到不同项目）时初始化 title/inputText/selectedSceneId
  // 同模式：渲染期间按 project.id 的变化同步本地 form state
  const [prevProjectId, setPrevProjectId] = useState<string | undefined>(
    undefined
  );
  if (project && project.id !== prevProjectId) {
    setPrevProjectId(project.id);
    setTitle(project.title);
    if (project.inputText) {
      setInputText(project.inputText);
    }
    if (project.scenes.length > 0 && !selectedSceneId) {
      setSelectedSceneId(project.scenes[0].id);
    }
  }

  const parseMutation = useMutation({
    mutationFn: () =>
      parseScript(inputText, projectId !== "new" ? projectId : undefined),
    onSuccess: async (result) => {
      // SceneScript[] 与 saveScenes 期望的 Record<string, unknown>[] 在序列化层等价；
      // 仅为 TypeScript 索引签名校验做 cast，运行时无影响
      await saveScenes(
        projectId,
        result.scenes as unknown as Record<string, unknown>[]
      );
      await apiUpdateProject(projectId, {
        inputText,
        title: result.title || title,
      });
      invalidateProject();
    },
  });

  // 短剧脚本「直接生成分镜列表」：结构化直转（零 LLM/零积分），
  // 与 parse 共用 saveScenes 通道（事务重建 + sceneId 配置桥接），
  // 同时把脚本原文回写 inputText，保持「原文 ↔ 分镜」同源
  const applyScenesMutation = useMutation({
    mutationFn: async ({
      scenes,
      sourceText,
    }: {
      scenes: Record<string, unknown>[];
      sourceText: string;
    }) => {
      await saveScenes(projectId, scenes);
      await apiUpdateProject(projectId, { inputText: sourceText });
    },
    onSuccess: () => invalidateProject(),
  });

  const updateTitleMutation = useMutation({
    mutationFn: (newTitle: string) =>
      apiUpdateProject(projectId, { title: newTitle }),
    onSuccess: () => {
      invalidateProject();
      setEditingTitle(false);
    },
  });

  const updateSceneMutation = useMutation({
    mutationFn: ({
      sceneId,
      data,
    }: {
      sceneId: string;
      data: Partial<Scene>;
    }) => apiUpdateScene(projectId, sceneId, data),
    // 乐观更新：避免改一个分镜字段就全量重拉整个 project（含所有分镜+角色+媒体URL）。
    onMutate: async ({ sceneId, data }) => {
      await queryClient.cancelQueries({ queryKey: ["project", projectId] });
      const previous = queryClient.getQueryData<ProjectDetail>([
        "project",
        projectId,
      ]);
      if (previous) {
        queryClient.setQueryData<ProjectDetail>(["project", projectId], {
          ...previous,
          scenes: previous.scenes.map((sc) =>
            sc.id === sceneId ? { ...sc, ...data } : sc
          ),
        });
      }
      return { previous };
    },
    onError: (_err, _vars, context) => {
      // 失败回滚到快照
      if (context?.previous) {
        queryClient.setQueryData(["project", projectId], context.previous);
      }
    },
    onSuccess: (updatedScene, { sceneId }) => {
      // 用服务端返回的 scene 精确合并对应项，无需整 project 重拉
      const current = queryClient.getQueryData<ProjectDetail>([
        "project",
        projectId,
      ]);
      if (current && updatedScene && typeof updatedScene === "object") {
        queryClient.setQueryData<ProjectDetail>(["project", projectId], {
          ...current,
          scenes: current.scenes.map((sc) =>
            sc.id === sceneId
              ? { ...sc, ...(updatedScene as Partial<Scene>) }
              : sc
          ),
        });
      }
    },
  });

  const handleSceneDurationChange = useCallback(
    (sceneId: string, duration: number) => {
      updateSceneMutation.mutate({ sceneId, data: { duration } });
    },
    [updateSceneMutation]
  );

  const updateProject = useCallback(
    (data: Partial<ProjectDetail>) =>
      apiUpdateProject(projectId, data, project?.generationParams)
        .then((res) => {
          // 修复：此前 fire-and-forget 不刷新缓存，导致 style/aspectRatio 改后 UI 不更新
          invalidateProject();
          return res;
        })
        .catch((error: unknown) => {
          invalidateProject();
          toast.error(
            error instanceof Error ? error.message : "项目保存失败，请重试"
          );
          throw error;
        }),
    [projectId, invalidateProject, project?.generationParams, toast]
  );

  const selectedScene = project?.scenes.find((s) => s.id === selectedSceneId);

  return {
    // 数据
    project,
    projectUpdatedAt,
    isLoading,
    error,
    allCharacters,
    characterQuery,
    selectedScene,

    // UI 状态
    inputText,
    setInputText,
    selectedSceneId,
    setSelectedSceneId,
    editingTitle,
    setEditingTitle,
    title,
    setTitle,
    showCharacterManager,
    setShowCharacterManager,
    selectedCharacterIds,
    setSelectedCharacterIds,

    // mutations
    parseMutation,
    applyScenesMutation,
    updateTitleMutation,
    updateSceneMutation,
    updateCharactersMutation,

    // actions
    handleSceneDurationChange,
    updateProject,
    invalidateProject,
    projectId,
    queryClient,
  };
}
