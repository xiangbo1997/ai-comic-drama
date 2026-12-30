"use client";

import { useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import {
  Globe,
  Loader2,
  RefreshCw,
  Save,
  TestTube,
  Trash2,
} from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { ErrorState, LoadingState } from "@/components/ui/query-state";
import { useToast } from "@/components/ui/toast";

type Fields = {
  baseUrl: string;
  model: string;
  reasoningEffort: "auto" | "low" | "medium" | "high";
  isEnabled: boolean;
};
type SearchConfig = Fields & {
  apiKeyMasked: string;
  testStatus: null | "PENDING" | "SUCCESS" | "FAILED";
  lastTestedAt: string | null;
  testMessage: string | null;
  updatedAt: string;
};
type Draft = Fields & { apiKey: string; updatedAt: string | null };
type Action = "save" | "test" | "delete" | "models";
type SearchData = { config: SearchConfig | null };
const endpoint = "/api/ai-models/search";
const queryKey = ["ai-search-settings"];
const selectClass =
  "bg-background border-input h-9 w-full min-w-0 rounded-md border px-3 text-sm";

async function request<T>(
  path: string,
  method = "GET",
  body?: object
): Promise<T> {
  const response = await fetch(path, {
    method,
    headers: body ? { "Content-Type": "application/json" } : undefined,
    body: body ? JSON.stringify(body) : undefined,
    cache: "no-store",
  }).catch(() => null);
  const data = await response?.json().catch(() => null);
  if (!response?.ok || !data)
    throw new Error(data?.error || "请求失败，请检查网络后重试。");
  return data;
}

export function useSearchSettings() {
  return useQuery({
    queryKey,
    queryFn: () => request<SearchData>(endpoint),
    refetchInterval: (query) =>
      query.state.data?.config?.testStatus === "PENDING" ? 2500 : false,
    retry: 1,
  });
}

function toDraft(config: SearchConfig | null): Draft {
  return {
    baseUrl: config?.baseUrl ?? "",
    model: config?.model ?? "research",
    reasoningEffort: config?.reasoningEffort ?? "auto",
    isEnabled: config?.isEnabled ?? true,
    apiKey: "",
    updatedAt: config?.updatedAt ?? null,
  };
}

export function SearchModelSettings({
  query,
}: {
  query: ReturnType<typeof useSearchSettings>;
}) {
  const toast = useToast();
  const client = useQueryClient();
  const [draft, setDraft] = useState<Draft | null>(null);
  const [models, setModels] = useState<string[]>([]);
  const [action, setAction] = useState<Action | null>(null);
  const [error, setError] = useState("");

  if (!query.data)
    return query.isError ? (
      <ErrorState
        message="读取搜索配置失败，请重试。"
        onRetry={() => void query.refetch()}
      />
    ) : (
      <LoadingState />
    );

  const saved = query.data.config;
  // 草稿固定编辑开始时的版本，后台刷新不能覆盖输入或把旧草稿提交成新版本。
  const original = toDraft(saved);
  const form = draft ?? original;
  const stale = form.updatedAt !== original.updatedAt;
  const dirty =
    !saved ||
    (Object.keys(original) as (keyof Draft)[]).some(
      (key) => form[key] !== original[key]
    );
  const testing = action === "test" || saved?.testStatus === "PENDING";
  const busy = !!action || testing;
  const baseUrl = form.baseUrl
    .trim()
    .replace(/\/+$/, "")
    .replace(/\/(models|responses)$/i, "");
  const needsKey = !saved || baseUrl !== saved.baseUrl;
  const missingCredentials = !baseUrl || (needsKey && !form.apiKey.trim());
  const canTest = !dirty && saved?.isEnabled;
  const change = (values: Partial<Draft>) => {
    if (values.baseUrl !== undefined || values.apiKey !== undefined)
      setModels([]);
    setDraft({ ...form, ...values });
    setError("");
  };

  async function run(next: Action) {
    if (busy || stale) return;
    if (
      next === "delete" &&
      !(await toast.confirm(
        "确定删除搜索配置和搜索密钥吗？删除后联网搜索将停用，对话模型保持不变。"
      ))
    )
      return;
    setAction(next);
    setError("");
    try {
      const connection = { baseUrl, apiKey: form.apiKey.trim() || undefined };
      if (next === "models") {
        const result = await request<{ models: string[] }>(
          endpoint + "/models",
          "POST",
          connection
        );
        setModels(result.models);
        if (!result.models.length)
          setError("网关没有返回模型，请手动填写搜索模型 ID。");
        return;
      }
      const result = await request<SearchData>(
        endpoint,
        next === "save" ? "PUT" : next === "test" ? "POST" : "DELETE",
        next === "save"
          ? { ...form, ...connection, model: form.model.trim() }
          : { updatedAt: form.updatedAt }
      );
      await client.cancelQueries({ queryKey });
      client.setQueryData(queryKey, result);
      setDraft(null);
      if (next === "delete") {
        setModels([]);
        toast.success("搜索配置已删除");
      }
      if (next === "save") toast.success("搜索配置已保存");
    } catch (err) {
      setError(err instanceof Error ? err.message : "请求失败，请重试。");
      // 网络中断时，测试可能仍在服务器运行。只读取状态，避免重复计费。
      if (next !== "models") void query.refetch();
    } finally {
      setAction(null);
    }
  }

  return (
    <form
      className="border-border bg-card space-y-5 rounded-xl border p-4 text-sm sm:p-6"
      onSubmit={(e) => {
        e.preventDefault();
        if (dirty && !missingCredentials && form.model.trim()) void run("save");
      }}
    >
      <div className="space-y-1.5">
        <div className="flex flex-wrap items-center gap-2">
          <Globe size={19} className="text-primary" />
          <h2 className="text-lg font-semibold">搜索模型</h2>
          {testing ? (
            <Badge variant="info">测试中</Badge>
          ) : !saved ? (
            <Badge variant="secondary">未配置</Badge>
          ) : !saved.isEnabled ? (
            <Badge variant="secondary">已停用</Badge>
          ) : saved.testStatus === "SUCCESS" ? (
            <Badge variant="success">已启用</Badge>
          ) : saved.testStatus === "FAILED" ? (
            <Badge variant="destructive">测试失败</Badge>
          ) : (
            <Badge variant="warning">待测试</Badge>
          )}
        </div>
        <p className="text-muted-foreground">
          用于创作
          Agent、选题和受众分析的联网检索。修改此处不会影响对话与推理模型。
        </p>
      </div>

      <fieldset className="grid min-w-0 gap-4 md:grid-cols-2" disabled={busy}>
        <div className="min-w-0 space-y-1.5">
          <label htmlFor="search-gateway">网关地址</label>
          <Input
            id="search-gateway"
            type="url"
            placeholder="https://api.example.com/v1"
            value={form.baseUrl}
            onChange={(e) => change({ baseUrl: e.target.value })}
            required
            autoComplete="off"
          />
          <p className="text-muted-foreground text-xs">
            网关需支持 OpenAI Responses 的 web_search 工具和来源引用。
          </p>
        </div>
        <div className="min-w-0 space-y-1.5">
          <label htmlFor="search-key">搜索 API Key</label>
          <Input
            id="search-key"
            type="password"
            autoComplete="new-password"
            value={form.apiKey}
            required={needsKey}
            placeholder={needsKey ? "请输入搜索网关的密钥" : saved.apiKeyMasked}
            onChange={(e) => change({ apiKey: e.target.value })}
          />
          <p className="text-muted-foreground text-xs">
            {!saved
              ? "密钥将独立加密保存。"
              : needsKey
                ? "网关地址已更改，请重新输入密钥。"
                : "留空保留已保存的密钥。"}
          </p>
        </div>
        <div className="min-w-0 space-y-1.5">
          <label htmlFor="search-model">搜索模型 ID</label>
          <div className="flex gap-2">
            <Input
              id="search-model"
              required
              placeholder="例如 research"
              autoComplete="off"
              value={form.model}
              onChange={(e) => change({ model: e.target.value })}
            />
            <Button
              type="button"
              variant="secondary"
              disabled={busy || stale || missingCredentials}
              aria-busy={action === "models"}
              onClick={() => void run("models")}
            >
              <RefreshCw
                className={action === "models" ? "animate-spin" : ""}
              />
              {action === "models" ? "正在获取模型" : "获取模型"}
            </Button>
          </div>
          {models.length > 0 ? (
            <select
              className={selectClass}
              aria-label="从网关选择搜索模型"
              value={models.includes(form.model) ? form.model : ""}
              onChange={(e) => change({ model: e.target.value })}
            >
              <option disabled value="">
                从 {models.length} 个模型中选择
              </option>
              {models.map((model) => (
                <option key={model} value={model}>
                  {model}
                </option>
              ))}
            </select>
          ) : (
            <p className="text-muted-foreground text-xs">
              可直接输入 ID，或填写网关地址和密钥后获取模型列表。
            </p>
          )}
        </div>
        <div className="min-w-0 space-y-1.5">
          <label htmlFor="search-effort">搜索推理强度</label>
          <select
            id="search-effort"
            className={selectClass}
            value={form.reasoningEffort}
            onChange={(e) =>
              change({
                reasoningEffort: e.target.value as Fields["reasoningEffort"],
              })
            }
          >
            <option value="auto">模型默认值</option>
            <option value="low">低</option>
            <option value="medium">中</option>
            <option value="high">高</option>
          </select>
        </div>
        <label className="flex items-center gap-2">
          <input
            type="checkbox"
            className="accent-primary size-4"
            checked={form.isEnabled}
            onChange={(e) => change({ isEnabled: e.target.checked })}
          />
          启用联网搜索
        </label>
      </fieldset>

      <div className="border-border space-y-3 border-t pt-4">
        <div
          role="status"
          className="text-muted-foreground space-y-1 break-words"
        >
          {testing ? (
            <p>正在检查联网工具和来源引用，请稍候。刷新页面可查看进度。</p>
          ) : dirty ? (
            <p>先保存配置，再测试联网搜索。</p>
          ) : !saved?.isEnabled ? (
            <p>要使用联网搜索，请勾选启用并保存。</p>
          ) : (
            <p
              className={
                saved.testStatus === "FAILED" ? "text-destructive" : ""
              }
            >
              {saved.testMessage || "请测试搜索模型，通过后即可使用。"}
            </p>
          )}
          {!dirty && !testing && saved?.lastTestedAt && (
            <p className="text-xs">
              上次测试 {new Date(saved.lastTestedAt).toLocaleString()}
            </p>
          )}
          <p className="text-xs">
            测试会发起一次实际的联网请求，供应方可能计费。
          </p>
        </div>
        {error && (
          <p className="text-destructive break-words" role="alert">
            {error}
          </p>
        )}
        {stale && (
          <p role="alert">
            配置已在其他页面更新。请核对后
            <button
              className="text-primary underline"
              type="button"
              onClick={() => {
                setDraft(null);
                setError("");
                setModels([]);
              }}
            >
              放弃草稿并载入新配置
            </button>
            。
          </p>
        )}
        {query.isError && (
          <ErrorState
            className="py-1"
            message="暂时无法刷新搜索配置，请重新加载。"
            onRetry={() => void query.refetch()}
          />
        )}
        <div className="flex flex-wrap gap-2">
          <Button
            type="submit"
            disabled={
              busy ||
              stale ||
              !dirty ||
              missingCredentials ||
              !form.model.trim()
            }
            aria-busy={action === "save"}
          >
            {action === "save" ? (
              <Loader2 className="animate-spin" />
            ) : (
              <Save />
            )}
            {action === "save" ? "正在保存配置" : "保存搜索配置"}
          </Button>
          <Button
            type="button"
            variant="outline"
            disabled={busy || !canTest}
            aria-busy={testing}
            onClick={() => void run("test")}
          >
            {testing ? <Loader2 className="animate-spin" /> : <TestTube />}
            {testing ? "正在测试搜索" : "测试联网搜索"}
          </Button>
          {saved && (
            <Button
              type="button"
              variant="ghost"
              className="text-destructive sm:ml-auto"
              disabled={busy || stale}
              aria-busy={action === "delete"}
              onClick={() => void run("delete")}
            >
              {action === "delete" ? (
                <Loader2 className="animate-spin" />
              ) : (
                <Trash2 />
              )}
              {action === "delete" ? "正在删除配置" : "删除搜索配置"}
            </Button>
          )}
        </div>
      </div>
    </form>
  );
}
