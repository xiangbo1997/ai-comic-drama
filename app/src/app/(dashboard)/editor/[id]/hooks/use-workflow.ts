"use client";

import { useState, useCallback, useRef, useEffect } from "react";
import type { WorkflowStatus, WorkflowEvent } from "@/services/agents/types";

interface UseWorkflowReturn {
  /** 当前 workflow 状态 */
  status: WorkflowStatus | null;
  /** 实时事件日志 */
  events: WorkflowEvent[];
  /** 是否正在运行 */
  isRunning: boolean;
  isCancelling: boolean;
  /** 启动 workflow */
  start: (text: string, options?: WorkflowStartOptions) => Promise<void>;
  /** 取消 workflow */
  cancel: () => Promise<void>;
  /** 错误信息 */
  error: string | null;
}

interface WorkflowStartOptions {
  mode?: "auto" | "step_by_step";
  maxImageReflectionRounds?: number;
  style?: string;
}

export function useWorkflow(
  projectId: string,
  // Workflow 成功完成后的回调（用于刷新项目分镜数据）。
  onComplete?: () => void
): UseWorkflowReturn {
  const [status, setStatus] = useState<WorkflowStatus | null>(null);
  const [events, setEvents] = useState<WorkflowEvent[]>([]);
  const [isRunning, setIsRunning] = useState(false);
  const [isCancelling, setIsCancelling] = useState(false);
  const cancelling = useRef(false);
  const launch = useRef(0);
  const readSequence = useRef(0);
  const [error, setError] = useState<string | null>(null);
  const eventSourceRef = useRef<EventSource | null>(null);
  const workflowIdRef = useRef<string | null>(null);
  const onCompleteRef = useRef(onComplete);
  // 渲染期间写 ref 会被 react-hooks/refs 拦下（且并发渲染下不安全）；改为提交后
  // 同步最新回调。SSE 事件必然发生在提交之后，取到的仍是最新 onComplete。
  useEffect(() => {
    onCompleteRef.current = onComplete;
  }, [onComplete]);

  // 清理 SSE 连接
  const closeSSE = useCallback(() => {
    if (eventSourceRef.current) {
      eventSourceRef.current.close();
      eventSourceRef.current = null;
    }
  }, []);

  useEffect(() => closeSSE, [closeSSE]);

  // 拉取 workflow 最终状态。必须声明在 subscribeEvents 之前：后者在回调里引用它，
  // 先用后声明会被 react-hooks 判为「访问未声明变量」（拿不到后续更新）。
  const fetchStatus = useCallback(
    async (workflowRunId: string) => {
      const sequence = ++readSequence.current;
      try {
        const res = await fetch(`/api/workflow/${workflowRunId}`);
        if (res.ok) {
          const data = (await res.json()) as WorkflowStatus;
          if (
            workflowIdRef.current !== workflowRunId ||
            readSequence.current !== sequence
          )
            return;
          setStatus(data);
          if (data.status === "COMPLETED" || data.status === "FAILED") {
            setIsRunning(false);
            closeSSE();
          } else {
            setIsRunning(true);
          }
        }
      } catch {
        // 静默失败
      }
    },
    [closeSSE]
  );

  // 订阅 SSE 事件
  const subscribeEvents = useCallback(
    (workflowRunId: string) => {
      closeSSE();

      const es = new EventSource(`/api/workflow/${workflowRunId}/events`);
      eventSourceRef.current = es;

      es.onmessage = (e) => {
        try {
          const event = JSON.parse(e.data) as
            | WorkflowEvent
            | { type: "connected" };
          if (event.type === "connected") return;
          setEvents((prev) => [...prev, event]);

          if (event.type === "workflow:completed") {
            setIsRunning(false);
            closeSSE();
            // 获取最终状态
            fetchStatus(workflowRunId);
            // 刷新项目分镜数据，否则 Agent 全自动跑完后列表不更新
            onCompleteRef.current?.();
          } else if (event.type === "workflow:failed") {
            setIsRunning(false);
            setError(
              (event.data as { error?: string }).error ?? "Workflow 执行失败"
            );
            closeSSE();
            fetchStatus(workflowRunId);
          }
        } catch {
          // 忽略解析错误（如心跳）
        }
      };

      es.onopen = () => void fetchStatus(workflowRunId);
      es.onerror = () => {
        // EventSource 自行重连。连接中断时先回读持久状态。
        void fetchStatus(workflowRunId);
      };
    },
    [closeSSE, fetchStatus]
  );

  useEffect(() => {
    const currentLaunch = launch.current;
    const controller = new AbortController();
    void fetch(`/api/workflow?projectId=${encodeURIComponent(projectId)}`, {
      signal: controller.signal,
    })
      .then(async (response) => {
        if (!response.ok) return;
        const [latest] = (await response.json()) as Array<
          Pick<WorkflowStatus, "id" | "status">
        >;
        if (
          controller.signal.aborted ||
          currentLaunch !== launch.current ||
          !latest
        )
          return;
        workflowIdRef.current = latest.id;
        if (latest.status === "RUNNING" || latest.status === "PENDING")
          subscribeEvents(latest.id);
        await fetchStatus(latest.id);
      })
      .catch(() => {});
    return () => controller.abort();
  }, [projectId, subscribeEvents, fetchStatus]);

  const start = useCallback(
    async (text: string, options?: WorkflowStartOptions) => {
      launch.current++;
      workflowIdRef.current = null;
      closeSSE();
      setError(null);
      setEvents([]);
      setStatus(null);
      setIsRunning(true);

      try {
        const res = await fetch("/api/workflow", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            projectId,
            text,
            mode: options?.mode ?? "auto",
            maxImageReflectionRounds: options?.maxImageReflectionRounds ?? 2,
            style: options?.style ?? "anime",
          }),
        });

        if (!res.ok) {
          const data = await res.json();
          throw new Error(data.error ?? "启动失败");
        }

        const { id } = (await res.json()) as { id: string };
        workflowIdRef.current = id;

        // 订阅实时事件
        subscribeEvents(id);

        // 获取初始状态
        await fetchStatus(id);
      } catch (err) {
        setIsRunning(false);
        setError(err instanceof Error ? err.message : "启动 workflow 失败");
      }
    },
    [projectId, closeSSE, subscribeEvents, fetchStatus]
  );

  const cancel = useCallback(async () => {
    const id = workflowIdRef.current;
    if (!id || cancelling.current) return;
    cancelling.current = true;
    setIsCancelling(true);
    setError(null);
    try {
      const response = await fetch(`/api/workflow/${id}`, { method: "DELETE" });
      if (!response.ok) {
        const data = await response.json().catch(() => null);
        if (response.status === 409) await fetchStatus(id);
        throw new Error(data?.error || "停止自动制作失败，请重试");
      }
      readSequence.current++;
      setStatus(
        (previous) =>
          previous && {
            ...previous,
            status: "FAILED",
            error: "用户取消",
          }
      );
      setIsRunning(false);
      closeSSE();
      await fetchStatus(id);
    } catch (cause) {
      setError(
        cause instanceof Error ? cause.message : "停止自动制作失败，请重试"
      );
    } finally {
      cancelling.current = false;
      setIsCancelling(false);
    }
  }, [closeSSE, fetchStatus]);

  return { status, events, isRunning, isCancelling, start, cancel, error };
}
