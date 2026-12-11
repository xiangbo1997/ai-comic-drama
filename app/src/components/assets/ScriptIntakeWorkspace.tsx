"use client";

import Link from "next/link";
import { useCallback, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { ArrowLeft, FileText, Loader2, Upload } from "lucide-react";
import { ModelSelector } from "@/components/ai-models/model-selector";
import { Button } from "@/components/ui/button";
import {
  SCRIPT_INTAKE_MAX_BYTES,
  SCRIPT_INTAKE_MAX_CHARS,
  SCRIPT_INTAKE_MAX_UNITS,
  SCRIPT_INTAKE_URL,
  ScriptIntakeSourceZ,
  type ScriptIntakeTask,
  type ScriptIntakeWritingUnit,
} from "@/lib/assets/script-intake";
import {
  ASSET_INPUT,
  ASSET_PANEL,
  assetRequest,
  fetchAssetProjects,
} from "./asset-api";
import { projectAssetsHref } from "@/lib/assets/sets";
import { ScriptIntakeReview } from "./ScriptIntakeReview";

type SourceKind = "upload" | "writing" | "project";
type TaskSummary = Omit<ScriptIntakeTask, "saved" | "result"> & {
  candidateCount?: number;
  savedCount: number;
};
const sources: Record<SourceKind, string> = {
  upload: "上传剧本",
  writing: "内部编剧作品",
  project: "已有制作项目",
};
const waiting = (task?: ScriptIntakeTask) =>
  task?.status === "PENDING" || task?.status === "PROCESSING";
const statusLabel = {
  PENDING: "等待启动",
  PROCESSING: "分析中",
  COMPLETED: "分析完成",
  FAILED: "需要处理",
};

export function ScriptIntakeWorkspace({
  initialProjectId,
  initialTaskId,
  workspaceProjectId,
}: {
  initialProjectId?: string;
  initialTaskId?: string;
  workspaceProjectId?: string;
}) {
  const client = useQueryClient();
  const [kind, setKind] = useState<SourceKind>(
    initialProjectId || workspaceProjectId ? "project" : "upload"
  );
  const [projectId, setProjectId] = useState(
    workspaceProjectId ?? initialProjectId ?? ""
  );
  const [workspaceId, setWorkspaceId] = useState("");
  const [selected, setSelected] = useState<Record<string, string>>({});
  const [file, setFile] = useState<{ filename: string; text: string }>();
  const [fileError, setFileError] = useState("");
  const [reading, setReading] = useState(false);
  const [configId, setConfigId] = useState("");
  const selectModel = useCallback((id: string) => setConfigId(id), []);
  const [taskId, setTaskId] = useState(initialTaskId ?? "");
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState("");

  const projects = useQuery({
    queryKey: ["asset-projects"],
    queryFn: fetchAssetProjects,
    enabled: kind === "project",
    retry: false,
  });
  const workspaces = useQuery({
    queryKey: ["script-intake-workspaces"],
    queryFn: () =>
      assetRequest<{ id: string; title: string }[]>(
        `${SCRIPT_INTAKE_URL}?view=sources`
      ),
    enabled: kind === "writing",
    retry: false,
  });
  const units = useQuery({
    queryKey: ["script-intake-units", workspaceId],
    queryFn: () =>
      assetRequest<ScriptIntakeWritingUnit[]>(
        `${SCRIPT_INTAKE_URL}?view=units&workspaceId=${encodeURIComponent(workspaceId)}`
      ),
    enabled: kind === "writing" && !!workspaceId,
    retry: false,
  });
  const task = useQuery({
    queryKey: ["script-intake-task", taskId],
    queryFn: () =>
      assetRequest<ScriptIntakeTask>(
        `${SCRIPT_INTAKE_URL}?view=task&taskId=${encodeURIComponent(taskId)}`
      ),
    enabled: !!taskId,
    retry: false,
    refetchInterval: (query) => (waiting(query.state.data) ? 2000 : false),
  });
  const history = useQuery({
    queryKey: ["script-intake-history", workspaceProjectId],
    queryFn: () =>
      assetRequest<TaskSummary[]>(
        workspaceProjectId
          ? `${SCRIPT_INTAKE_URL}?projectId=${encodeURIComponent(workspaceProjectId)}`
          : SCRIPT_INTAKE_URL
      ),
    retry: false,
    refetchInterval: (query) =>
      query.state.data?.some(
        ({ status }) => status === "PENDING" || status === "PROCESSING"
      )
        ? 5000
        : false,
  });
  const busy =
    submitting ||
    waiting(task.data) ||
    (!!taskId && task.isPending && !task.isError);
  const selectedRevisions = Object.values(selected).filter(Boolean);
  const source =
    kind === "upload"
      ? file && { kind, ...file }
      : kind === "project"
        ? projectId && { kind, projectId }
        : workspaceId && selectedRevisions.length
          ? { kind, workspaceId, revisionIds: selectedRevisions }
          : null;

  const openTask = (id: string) => {
    setTaskId(id);
    const url = new URL(window.location.href);
    url.searchParams.set("task", id);
    window.history.replaceState(null, "", url);
  };
  const readFile = async (selectedFile?: File) => {
    setFileError("");
    setFile(undefined);
    if (!selectedFile) return;
    if (
      !/\.(txt|md)$/i.test(selectedFile.name) ||
      selectedFile.size > SCRIPT_INTAKE_MAX_BYTES
    ) {
      setFileError("请选择小于 320 KB 的 TXT 或 Markdown 文件。");
      return;
    }
    setReading(true);
    try {
      const text = new TextDecoder("utf-8", { fatal: true })
        .decode(await selectedFile.arrayBuffer())
        .trim();
      if (
        !text ||
        text.length > SCRIPT_INTAKE_MAX_CHARS ||
        !ScriptIntakeSourceZ.safeParse({
          kind: "upload",
          filename: selectedFile.name,
          text,
        }).success
      )
        throw new Error("Invalid script");
      setFile({ filename: selectedFile.name, text });
    } catch {
      setFileError(
        "文件为空、超过 8 万字符或无法读取。请以 UTF-8 保存剧本后重新选择。"
      );
    } finally {
      setReading(false);
    }
  };
  const submit = async (resume = false) => {
    if (!resume && (!source || !configId)) return;
    setError("");
    setSubmitting(true);
    try {
      const data = await assetRequest<ScriptIntakeTask>(
        resume
          ? `${SCRIPT_INTAKE_URL}?action=resume&taskId=${encodeURIComponent(taskId)}`
          : SCRIPT_INTAKE_URL,
        resume ? {} : { source, llmConfigId: configId, workspaceProjectId }
      );
      client.setQueryData(
        ["script-intake-task", data.id],
        (prior: ScriptIntakeTask | undefined) =>
          data.status === "COMPLETED" && prior?.status === "COMPLETED"
            ? prior
            : data
      );
      openTask(data.id);
      void client.invalidateQueries({
        queryKey: ["script-intake-task", data.id],
      });
      void client.invalidateQueries({ queryKey: ["script-intake-history"] });
    } catch (failure) {
      setError(
        failure instanceof Error
          ? failure.message
          : "分析提交未完成，请检查最近分析后重试。"
      );
      void history.refetch();
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <main className="container mx-auto max-w-6xl space-y-6 px-4 py-6 sm:px-6">
      <header className="space-y-3">
        <Link
          href={
            workspaceProjectId
              ? projectAssetsHref(workspaceProjectId)
              : "/assets"
          }
          className="text-muted-foreground hover:text-foreground inline-flex items-center gap-2 text-sm"
        >
          <ArrowLeft size={16} />{" "}
          {workspaceProjectId ? "返回剧内资产" : "返回资产库"}
        </Link>
        <h1 className="text-2xl font-bold sm:text-3xl">从剧本生成资产</h1>
        <p className="text-muted-foreground text-sm">
          {workspaceProjectId
            ? "提取角色、场景和道具，确认后保存到本剧。"
            : "提取人物、场景和道具，核对原文后保存到资产库。"}
        </p>
      </header>

      <div className="grid items-start gap-5 lg:grid-cols-[minmax(0,1fr)_300px]">
        <section
          className={`${ASSET_PANEL} space-y-5`}
          aria-labelledby="script-source"
        >
          <h2 id="script-source" className="text-lg font-semibold">
            剧本来源
          </h2>
          <fieldset disabled={busy || reading} className="space-y-4">
            <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
              {(Object.keys(sources) as SourceKind[]).map((option) => (
                <label
                  key={option}
                  className={`flex min-h-11 cursor-pointer items-center gap-2 rounded-lg border px-3 py-2 text-sm ${kind === option ? "border-primary bg-primary/10 font-medium" : "border-border"}`}
                >
                  <input
                    name="script-source"
                    type="radio"
                    value={option}
                    checked={kind === option}
                    onChange={() => {
                      setKind(option);
                      setError("");
                    }}
                  />
                  {sources[option]}
                </label>
              ))}
            </div>
            {kind === "upload" && (
              <label className="border-border flex cursor-pointer flex-wrap items-center gap-3 rounded-lg border border-dashed p-4">
                <Upload size={20} />
                <span className="min-w-0 flex-1">
                  <span className="block text-sm font-medium break-all">
                    {reading
                      ? "正在读取剧本…"
                      : (file?.filename ?? "选择剧本文件")}
                  </span>
                  <span className="text-muted-foreground text-xs">
                    UTF-8 的 TXT、Markdown，最多 8 万字符
                  </span>
                </span>
                <input
                  aria-label="上传剧本文件"
                  type="file"
                  accept=".txt,.md,text/plain,text/markdown"
                  className="w-full text-sm file:mr-3 file:rounded file:border-0 file:px-3 file:py-2 sm:w-auto"
                  onChange={(event) => void readFile(event.target.files?.[0])}
                />
              </label>
            )}
            {kind === "upload" && fileError && (
              <p role="alert" className="text-destructive text-sm">
                {fileError}
              </p>
            )}
            {kind === "project" && (
              <label className="block space-y-1 text-sm">
                <span>{workspaceProjectId ? "本剧原稿" : "制作项目"}</span>
                <select
                  className={ASSET_INPUT}
                  disabled={!!workspaceProjectId}
                  value={projectId}
                  onChange={(event) => setProjectId(event.target.value)}
                >
                  <option value="">
                    {projects.isFetching
                      ? "正在读取制作项目…"
                      : "选择已有制作项目"}
                  </option>
                  {projects.data?.map(({ id, title }) => (
                    <option key={id} value={id}>
                      {title}
                    </option>
                  ))}
                </select>
              </label>
            )}
            {kind === "writing" && (
              <>
                <label className="block space-y-1 text-sm">
                  <span>编剧作品</span>
                  <select
                    className={ASSET_INPUT}
                    value={workspaceId}
                    onChange={(event) => {
                      setWorkspaceId(event.target.value);
                      setSelected({});
                    }}
                  >
                    <option value="">
                      {workspaces.isFetching
                        ? "正在读取编剧作品…"
                        : "选择有已保存正文的作品"}
                    </option>
                    {workspaces.data?.map(({ id, title }) => (
                      <option key={id} value={id}>
                        {title}
                      </option>
                    ))}
                  </select>
                </label>
                {workspaces.data?.length === 0 && (
                  <p className="text-muted-foreground text-sm">
                    请先保存一集编剧正文，或选择上传剧本。
                  </p>
                )}
                {units.isFetching && (
                  <p role="status" className="text-sm">
                    正在读取正文版本…
                  </p>
                )}
                {units.data?.length === 0 && (
                  <p className="text-muted-foreground text-sm">
                    这个作品暂无可分析的已保存正文。
                  </p>
                )}
                {!!units.data?.length && (
                  <div className="space-y-2">
                    <p className="text-muted-foreground text-sm">
                      已选择 {selectedRevisions.length} /{" "}
                      {SCRIPT_INTAKE_MAX_UNITS} 个集段。按集段选择版本。
                    </p>
                    <div className="max-h-72 space-y-2 overflow-y-auto">
                      {units.data.map(({ key, title, revisions }) => (
                        <label
                          key={key}
                          className="grid items-center gap-1 text-sm sm:grid-cols-2"
                        >
                          <span>{title}</span>
                          <select
                            className={ASSET_INPUT}
                            value={selected[key] ?? ""}
                            disabled={
                              !selected[key] &&
                              selectedRevisions.length ===
                                SCRIPT_INTAKE_MAX_UNITS
                            }
                            onChange={(event) =>
                              setSelected({
                                ...selected,
                                [key]: event.target.value,
                              })
                            }
                          >
                            <option value="">不分析此集段</option>
                            {revisions.map((revision) => (
                              <option key={revision.id} value={revision.id}>
                                第 {revision.number} 版
                                {revision.current ? "（当前）" : ""}
                              </option>
                            ))}
                          </select>
                        </label>
                      ))}
                    </div>
                  </div>
                )}
              </>
            )}
          </fieldset>
          {((kind === "project" && projects.isError) ||
            (kind === "writing" && (workspaces.isError || units.isError))) && (
            <div className="flex flex-wrap items-center gap-2">
              <p role="alert" className="text-destructive text-sm">
                剧本列表读取失败。
              </p>
              <Button
                variant="outline"
                size="sm"
                onClick={() =>
                  void (kind === "project"
                    ? projects.refetch()
                    : units.isError
                      ? units.refetch()
                      : workspaces.refetch())
                }
              >
                重新读取
              </Button>
            </div>
          )}
          <div className="space-y-2">
            <p className="text-sm font-medium">文字模型</p>
            <ModelSelector
              category="LLM"
              value={configId}
              onChange={selectModel}
              autoSelect
              disabled={busy}
            />
            <p className="text-muted-foreground text-xs">
              分析会向所选模型发送剧本文字，供应商可能计费。
            </p>
          </div>
          <Button
            disabled={busy || reading || !source || !configId}
            onClick={() => void submit()}
          >
            {busy && <Loader2 size={16} className="animate-spin" />}
            {busy ? "正在分析剧本…" : "分析剧本"}
          </Button>
          {error && (
            <p role="alert" className="text-destructive text-sm">
              {error}
            </p>
          )}
          {task.data?.result && (
            <a
              href="#script-intake-review"
              className="text-primary block text-sm underline underline-offset-4"
            >
              查看本次分析候选
            </a>
          )}
        </section>
        <aside
          className={`${ASSET_PANEL} space-y-3`}
          aria-labelledby="analysis-history"
        >
          <h2 id="analysis-history" className="text-base font-semibold">
            最近分析
          </h2>
          {history.isError && (
            <Button
              size="sm"
              variant="outline"
              onClick={() => void history.refetch()}
            >
              重新读取分析记录
            </Button>
          )}
          {history.isPending && (
            <p role="status" className="text-muted-foreground text-sm">
              正在读取分析记录…
            </p>
          )}
          {history.data?.length === 0 && (
            <p className="text-muted-foreground text-sm">
              提交分析后，可从这里重新打开结果。
            </p>
          )}
          {history.data?.map((item) => (
            <button
              key={item.id}
              type="button"
              aria-current={taskId === item.id ? "true" : undefined}
              disabled={submitting}
              onClick={() => {
                setError("");
                openTask(item.id);
              }}
              className="border-border hover:bg-muted aria-current:border-primary flex w-full items-start gap-2 rounded-lg border p-2 text-left"
            >
              <FileText size={16} className="mt-0.5 shrink-0" />
              <span className="min-w-0">
                <span className="block text-sm font-medium break-words">
                  {item.label}
                </span>
                <span className="text-muted-foreground text-xs">
                  {statusLabel[item.status]}
                  {item.candidateCount !== undefined &&
                    ` · ${item.savedCount}/${item.candidateCount} 项已保存`}
                </span>
              </span>
            </button>
          ))}
        </aside>
      </div>
      {task.isError && taskId && (
        <section className={`${ASSET_PANEL} space-y-2`} role="alert">
          <p className="text-destructive text-sm">{task.error.message}</p>
          <Button
            variant="outline"
            size="sm"
            onClick={() => void task.refetch()}
          >
            重新读取当前分析
          </Button>
        </section>
      )}
      {task.data && (
        <section className="space-y-3" aria-label="当前分析">
          {waiting(task.data) && (
            <div className={`${ASSET_PANEL} space-y-2`} role="status">
              <p className="text-sm break-words">
                {task.data.label} · {statusLabel[task.data.status]}
                。刷新后可继续查看。
              </p>
              {task.data.status === "PENDING" && (
                <Button
                  variant="outline"
                  size="sm"
                  disabled={submitting}
                  onClick={() => void submit(true)}
                >
                  {submitting ? "正在启动…" : "继续启动分析"}
                </Button>
              )}
            </div>
          )}
          {task.data.status === "FAILED" && (
            <p
              className={`${ASSET_PANEL} text-destructive text-sm`}
              role="alert"
            >
              {task.data.error}
            </p>
          )}
          {task.data.result && (
            <ScriptIntakeReview key={task.data.id} task={task.data} />
          )}
        </section>
      )}
    </main>
  );
}
