"use client";

import { useState } from "react";
import { Check, Loader2 } from "lucide-react";
import type { AIProvider, UserConfig } from "./types";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { useToast } from "@/components/ui/toast";
import { usesChatGPTSpeechTest } from "@/lib/tts-connectivity";

interface ProviderCardProps {
  provider: AIProvider;
  config?: UserConfig;
  /** 生成时实际会用的那一个 */
  inUse?: boolean;
  onConfigure: () => void;
  onRefresh: () => void;
  onEditProvider?: () => void;
  onDeleteProvider?: () => void;
}

export function ProviderCard({
  provider,
  config,
  inUse = false,
  onConfigure,
  onRefresh,
  onEditProvider,
  onDeleteProvider,
}: ProviderCardProps) {
  const [testing, setTesting] = useState(false);
  const toast = useToast();
  const isJimengCli =
    (config?.apiProtocol || provider.apiProtocol) === "jimeng-cli";
  const testSpeech =
    provider.category === "TTS" &&
    usesChatGPTSpeechTest(
      config?.apiProtocol ||
        provider.apiProtocol ||
        (provider.slug === "openai-tts" ? "openai" : provider.slug),
      config?.customBaseUrl || provider.baseUrl
    );

  const testConnection = async () => {
    if (!config) return;
    setTesting(true);
    try {
      const res = await fetch(`/api/ai-models/configs/${config.id}/test`, {
        method: "POST",
      });
      const data = await res.json();
      if (data.success) {
        toast.success(
          testSpeech || isJimengCli ? data.message : "连接成功，可以使用"
        );
      } else {
        toast.error(
          `连接失败: ${data.message || data.error || "请检查配置后重试"}`
        );
      }
      onRefresh();
    } catch {
      toast.error("测试失败");
    } finally {
      setTesting(false);
    }
  };

  const setAsDefault = async () => {
    if (!config) return;
    try {
      // 补 res.ok 检查：此前 4xx/5xx 也会弹「已设为默认」的假成功提示
      const res = await fetch(`/api/ai-models/configs/${config.id}`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ isDefault: true }),
      });
      if (!res.ok) throw new Error("设置失败");
      onRefresh();
      toast.success(`以后用${provider.name}`);
    } catch {
      toast.error("设置失败");
    }
  };

  const toggleEnabled = async () => {
    if (!config) return;
    const nextEnabled = !config.isEnabled;
    try {
      const res = await fetch(`/api/ai-models/configs/${config.id}`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ isEnabled: nextEnabled }),
      });
      if (!res.ok) throw new Error("操作失败");
      onRefresh();
      toast.success(nextEnabled ? "已重新启用" : "已停用，生成时不会再用它");
    } catch {
      toast.error("操作失败");
    }
  };

  const deleteConfig = async () => {
    if (!config) return;
    // 删默认配置单独告知后果：该分类将失去默认模型，后续生成可能失败
    const ok = await toast.confirm(
      inUse
        ? "现在正在用这个服务。删除后要另选一个，这类内容才能继续生成。确定删除吗？"
        : "确定删除这个服务的密钥和设置吗？"
    );
    if (!ok) return;
    try {
      const res = await fetch(`/api/ai-models/configs/${config.id}`, {
        method: "DELETE",
      });
      if (!res.ok) throw new Error("删除失败");
      onRefresh();
      toast.success("已删除");
    } catch {
      toast.error("删除失败");
    }
  };

  const protocol = config?.apiProtocol || provider.apiProtocol;
  const expiresAt =
    config?.authType === "CHATGPT_TOKEN" ? config.tokenExpiresAt : null;
  // 倒计时只在打开页面时算一次
  const [now] = useState(() => Date.now());
  const daysLeft = expiresAt
    ? Math.ceil((new Date(expiresAt).getTime() - now) / 86_400_000)
    : null;
  const model =
    provider.models.find((m) => m.id === config?.selectedModel)?.name ||
    config?.selectedModel;
  const testLabel = isJimengCli
    ? "检查授权和模型"
    : testSpeech
      ? "测试语音合成"
      : "测试连接";

  if (!config)
    return (
      <li className="flex items-center justify-between gap-3 py-3">
        <div className="min-w-0">
          <h3 className="font-medium">{provider.name}</h3>
          {provider.description && (
            <p className="text-muted-foreground mt-0.5 text-sm">
              {provider.description}
            </p>
          )}
        </div>
        <div className="flex shrink-0 gap-2">
          {(onEditProvider || onDeleteProvider) && (
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button
                  type="button"
                  variant="ghost"
                  className="h-11"
                  aria-label={`${provider.name}的更多操作`}
                >
                  更多
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end">
                <DropdownMenuItem onSelect={onEditProvider}>
                  修改服务信息
                </DropdownMenuItem>
                <DropdownMenuSeparator />
                <DropdownMenuItem
                  variant="destructive"
                  onSelect={onDeleteProvider}
                >
                  删除这个服务
                </DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
          )}
          <Button
            type="button"
            variant="outline"
            className="h-11"
            aria-label={`接入${provider.name}`}
            onClick={onConfigure}
          >
            接入
          </Button>
        </div>
      </li>
    );

  return (
    <li className="border-border bg-card rounded-xl border p-4 sm:p-5">
      <div className="flex flex-wrap items-center gap-2">
        <h3 className="text-lg font-semibold">{provider.name}</h3>
        {!config.isEnabled ? (
          <Badge variant="secondary">已停用</Badge>
        ) : inUse ? (
          <Badge variant="success">
            <Check size={12} />
            正在使用
          </Badge>
        ) : (
          <Badge variant="secondary">备用</Badge>
        )}
        {config.testStatus === "FAILED" ? (
          <Badge variant="destructive">连接失败</Badge>
        ) : config.testStatus !== "SUCCESS" ? (
          <Badge variant="warning">还没测试</Badge>
        ) : null}
      </div>
      <p className="text-muted-foreground mt-2 text-sm break-words">
        {model ? `模型 ${model}` : "还没选模型"}
        {protocol !== "jimeng-cli" &&
          config.apiKeyMasked &&
          `，密钥 ${config.apiKeyMasked}`}
        {protocol === "jimeng-cli" && "，使用服务器上已登录的即梦账号"}
      </p>
      {daysLeft !== null && daysLeft <= 7 && (
        <p className="text-destructive mt-1 text-sm">
          {daysLeft <= 0
            ? "ChatGPT 登录凭证已过期，请点“修改”重新填写。"
            : `ChatGPT 登录凭证还有 ${daysLeft} 天过期。`}
        </p>
      )}
      {testSpeech && (
        <p className="text-muted-foreground mt-1 text-sm" role="status">
          {testing
            ? "正在测试语音合成…"
            : "语音测试会生成一小段音频，供应方可能计费。"}
        </p>
      )}
      <div className="mt-3 flex flex-wrap gap-2">
        {config.isEnabled && !inUse && (
          <Button type="button" className="h-11" onClick={setAsDefault}>
            改用这个
          </Button>
        )}
        {!config.isEnabled && (
          <Button type="button" className="h-11" onClick={toggleEnabled}>
            重新启用
          </Button>
        )}
        <Button
          type="button"
          variant="outline"
          className="h-11"
          onClick={testConnection}
          disabled={testing}
          aria-busy={testing || undefined}
        >
          {testing && <Loader2 className="animate-spin" />}
          {testing ? "正在测试…" : testLabel}
        </Button>
        <Button
          type="button"
          variant="outline"
          className="h-11"
          onClick={onConfigure}
        >
          修改
        </Button>
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button
              type="button"
              variant="ghost"
              className="h-11"
              aria-label={`${provider.name}的更多操作`}
            >
              更多
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end">
            {onEditProvider && (
              <DropdownMenuItem onSelect={onEditProvider}>
                修改服务信息
              </DropdownMenuItem>
            )}
            {config.isEnabled && (
              <DropdownMenuItem onSelect={toggleEnabled}>
                停用，保留设置
              </DropdownMenuItem>
            )}
            <DropdownMenuSeparator />
            <DropdownMenuItem
              variant="destructive"
              onSelect={onDeleteProvider ?? deleteConfig}
            >
              {onDeleteProvider ? "删除这个服务" : "删除密钥和设置"}
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      </div>
    </li>
  );
}
