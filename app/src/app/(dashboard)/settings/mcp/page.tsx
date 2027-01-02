"use client";

/**
 * MCP 接入设置页：签发/吊销密钥 + 接入引导。
 *
 * 安全要点：明文密钥只在签发响应里出现一次，页面用一次性卡片展示并提示立即保存；
 * 接入命令示范用环境变量展开而非把密钥硬编码进配置文件（配置文件常被提交进 git）。
 */

import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  AlertTriangle,
  Check,
  Copy,
  KeyRound,
  Loader2,
  Plus,
} from "lucide-react";
import { ErrorState } from "@/components/ui/query-state";
import { useToast } from "@/components/ui/toast";

interface McpKey {
  id: string;
  name: string;
  keyPrefix: string;
  lastUsedAt: string | null;
  expiresAt: string | null;
  createdAt: string;
  expired: boolean;
}

export default function McpSettingsPage() {
  const queryClient = useQueryClient();
  const toast = useToast();
  const [newKeyName, setNewKeyName] = useState("");
  // 刚签发的明文密钥：仅存在于本次渲染，刷新即消失（后端也取不回）
  const [freshKey, setFreshKey] = useState<string | null>(null);
  const [copied, setCopied] = useState<string | null>(null);

  const { data, isLoading, isError } = useQuery<{ keys: McpKey[] }>({
    queryKey: ["mcp-keys"],
    queryFn: async () => {
      const res = await fetch("/api/user/mcp-keys");
      if (!res.ok) throw new Error("获取密钥列表失败");
      return res.json();
    },
  });

  const createMutation = useMutation({
    mutationFn: async (name: string) => {
      const res = await fetch("/api/user/mcp-keys", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || "创建密钥失败");
      return json as { plaintext: string };
    },
    onSuccess: (json) => {
      setFreshKey(json.plaintext);
      setNewKeyName("");
      queryClient.invalidateQueries({ queryKey: ["mcp-keys"] });
      toast.success("密钥已创建，请立即保存");
    },
    onError: (err: Error) => toast.error(err.message),
  });

  const revokeMutation = useMutation({
    mutationFn: async (id: string) => {
      const res = await fetch(`/api/user/mcp-keys/${id}`, { method: "DELETE" });
      if (!res.ok) {
        const json = await res.json().catch(() => ({}));
        throw new Error(json.error || "删除失败");
      }
    },
    onSuccess: () => {
      // 刚建的那把可能就是删掉的，别再留着让人复制。
      setFreshKey(null);
      queryClient.invalidateQueries({ queryKey: ["mcp-keys"] });
      toast.success("密钥已删除");
    },
    onError: (err: Error) => toast.error(err.message),
  });

  const copy = async (text: string, label: string) => {
    try {
      await navigator.clipboard.writeText(text);
    } catch {
      toast.error("没能自动复制，请手动选中复制");
      return;
    }
    setCopied(label);
    setTimeout(() => setCopied(null), 2000);
  };

  const handleRevoke = async (key: McpKey) => {
    const ok = await toast.confirm(
      `确定删除「${key.name}」吗？正在用它的工具会马上断开。`,
      "删除"
    );
    if (!ok) return;
    revokeMutation.mutate(key.id);
  };

  if (isLoading) {
    return (
      <div className="flex min-h-[400px] items-center justify-center">
        <Loader2 className="text-muted-foreground h-8 w-8 animate-spin" />
      </div>
    );
  }

  if (isError) {
    return (
      <ErrorState
        message="密钥列表加载失败，请重试"
        onRetry={() =>
          queryClient.invalidateQueries({ queryKey: ["mcp-keys"] })
        }
        className="flex min-h-[400px] flex-col items-center justify-center"
      />
    );
  }

  const keys = data?.keys ?? [];

  return (
    <div className="container mx-auto max-w-4xl px-4 py-6 sm:px-6 sm:py-8">
      <div className="mb-8">
        <h1 className="text-foreground mb-2 text-2xl font-bold">
          连接外部工具
        </h1>
        <p className="text-muted-foreground">
          给会用命令行的人准备的。接上以后，可以在 Claude Code 这类支持 MCP
          的助手里写剧本、拆分镜。平时在网站里创作不用管这一页。
        </p>
      </div>

      {/* 新签发的密钥：一次性展示 */}
      {freshKey && (
        <div className="border-primary/40 bg-primary/5 mb-6 rounded-xl border p-5">
          <div className="mb-3 flex items-start gap-2">
            <AlertTriangle className="text-primary mt-0.5 h-5 w-5 shrink-0" />
            <div>
              <p className="text-foreground font-medium">
                请立即保存，此密钥只显示这一次
              </p>
              <p className="text-muted-foreground mt-1 text-sm">
                关闭后无法再次查看。密钥等同账号密码，别人拿到就能用你的账号。
              </p>
            </div>
          </div>
          <div className="bg-card flex items-center gap-2 rounded-lg p-3">
            <code className="text-foreground flex-1 font-mono text-sm break-all">
              {freshKey}
            </code>
            <button
              onClick={() => copy(freshKey, "fresh")}
              className="bg-primary hover:bg-primary/90 text-primary-foreground flex min-h-11 shrink-0 items-center gap-1.5 rounded-lg px-3 text-xs transition"
            >
              {copied === "fresh" ? <Check size={13} /> : <Copy size={13} />}
              {copied === "fresh" ? "已复制" : "复制"}
            </button>
          </div>
          <button
            onClick={() => setFreshKey(null)}
            className="text-muted-foreground hover:text-foreground mt-3 text-xs transition"
          >
            我已保存，关闭
          </button>
        </div>
      )}

      {/* 密钥列表 */}
      <div className="bg-card mb-6 rounded-xl p-4 sm:p-5">
        <h2 className="text-foreground mb-4 flex items-center gap-2 text-lg font-semibold">
          <KeyRound size={18} />
          接入密钥
        </h2>

        <div className="mb-4 flex flex-col gap-2 sm:flex-row">
          <input
            aria-label="密钥用途"
            value={newKeyName}
            onChange={(e) => setNewKeyName(e.target.value)}
            placeholder="密钥用途，如「我的 MacBook」"
            maxLength={50}
            className="border-border bg-background text-foreground placeholder:text-muted-foreground flex-1 rounded-lg border px-3 py-2.5 text-sm outline-none focus:ring-1"
          />
          <button
            onClick={() => createMutation.mutate(newKeyName.trim())}
            disabled={!newKeyName.trim() || createMutation.isPending}
            className="bg-primary hover:bg-primary/90 text-primary-foreground flex min-h-11 items-center justify-center gap-1.5 rounded-lg px-4 py-2 text-sm transition disabled:cursor-not-allowed disabled:opacity-50"
          >
            {createMutation.isPending ? (
              <Loader2 size={14} className="animate-spin" />
            ) : (
              <Plus size={14} />
            )}
            创建密钥
          </button>
        </div>

        <p className="text-muted-foreground -mt-2 mb-4 text-xs">
          先写这把密钥给哪台电脑或哪个工具用，再点创建。
        </p>

        {keys.length === 0 ? (
          <p className="text-muted-foreground py-6 text-center text-sm">
            还没有密钥，先创建一个。
          </p>
        ) : (
          <div className="space-y-2">
            {keys.map((key) => (
              <div
                key={key.id}
                className="border-border flex items-center justify-between rounded-lg border p-3"
              >
                <div className="min-w-0">
                  <div className="flex items-center gap-2">
                    <span className="text-foreground text-sm font-medium">
                      {key.name}
                    </span>
                    {key.expired && (
                      <span className="rounded bg-red-500/10 px-1.5 py-0.5 text-xs text-red-500">
                        已过期
                      </span>
                    )}
                  </div>
                  <p className="text-muted-foreground mt-0.5 font-mono text-xs">
                    {key.keyPrefix}••••••••
                  </p>
                  <p className="text-muted-foreground mt-0.5 text-xs">
                    创建于 {new Date(key.createdAt).toLocaleDateString("zh-CN")}
                    {key.lastUsedAt
                      ? ` · 最近使用 ${new Date(key.lastUsedAt).toLocaleDateString("zh-CN")}`
                      : " · 从未使用"}
                  </p>
                </div>
                <button
                  onClick={() => handleRevoke(key)}
                  disabled={revokeMutation.isPending}
                  className="text-muted-foreground hover:text-destructive min-h-11 shrink-0 rounded-lg px-3 text-sm transition"
                  aria-label={`删除密钥${key.name}`}
                >
                  删除
                </button>
              </div>
            ))}
          </div>
        )}
      </div>

      {/* 接入引导 */}
      <div className="bg-card rounded-xl p-4 sm:p-5">
        <h2 className="text-foreground mb-4 text-lg font-semibold">怎么接</h2>

        <p className="text-muted-foreground mb-3 text-sm">
          把下面的命令复制到终端运行，把第一行换成刚才的密钥：
        </p>
        <CommandBlock
          label="cli"
          copied={copied}
          onCopy={copy}
          command={`export COMIC_DRAMA_KEY="粘贴你的密钥"
claude mcp add --transport http comic-drama ${getOrigin()}/api/mcp \\
  --header "Authorization: Bearer $COMIC_DRAMA_KEY"`}
        />

        <div className="border-border mt-6 border-t pt-4">
          <h3 className="text-foreground mb-2 text-sm font-medium">
            接上以后能做什么
          </h3>
          <ul className="text-muted-foreground list-disc space-y-1.5 pl-5 text-sm">
            <li>从一句话想法写出世界观、主角、题材和片名</li>
            <li>写分集剧本，并检查钩子和节奏</li>
            <li>把剧本拆成分镜，起草人物设定</li>
            <li>读取作品、分镜、人物和系列设定</li>
          </ul>
          <p className="text-muted-foreground mt-3 text-sm">
            这些都是文字工作，不花积分。出图、配音、视频和导出要看画面，仍在网站里做，每一步都会给出网站链接。
          </p>
        </div>
      </div>
    </div>
  );
}

/** 站点地址：客户端直接读当前 origin，保证复制出来的命令可用 */
function getOrigin(): string {
  if (typeof window === "undefined") return "https://<你的域名>";
  return window.location.origin;
}

function CommandBlock({
  command,
  label,
  copied,
  onCopy,
}: {
  command: string;
  label: string;
  copied: string | null;
  onCopy: (text: string, label: string) => void;
}) {
  return (
    <div className="bg-background border-border relative rounded-lg border p-3">
      <pre className="text-foreground overflow-x-auto pr-16 font-mono text-xs leading-relaxed whitespace-pre-wrap">
        {command}
      </pre>
      <button
        onClick={() => onCopy(command, label)}
        className="bg-secondary hover:bg-secondary/80 absolute top-2 right-2 flex items-center gap-1 rounded px-2 py-1 text-xs transition"
      >
        {copied === label ? <Check size={11} /> : <Copy size={11} />}
        {copied === label ? "已复制" : "复制"}
      </button>
    </div>
  );
}
