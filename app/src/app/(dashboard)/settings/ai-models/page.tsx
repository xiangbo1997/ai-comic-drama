"use client";

import { useState, useSyncExternalStore } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Globe } from "lucide-react";
import type { AIProvider, UserConfig } from "./components/types";
import { categoryIcons, categoryLabels } from "./components/types";
import { ProviderCard } from "./components/ProviderCard";
import { ConfigDialog } from "./components/ConfigDialog";
import { ModelMetrics } from "@/components/ai-models/model-metrics";
import { PreferenceSettings } from "./components/PreferenceSettings";
import { CustomProviderDialog } from "./components/CustomProviderDialog";
import { Button } from "@/components/ui/button";
import { ErrorState, LoadingState } from "@/components/ui/query-state";
import { useToast } from "@/components/ui/toast";
import {
  SearchModelSettings,
  useSearchSettings,
} from "./components/SearchModelSettings";

const categories = ["LLM", "SEARCH", "IMAGE", "VIDEO", "TTS"] as const;

function subscribeCategory(update: () => void) {
  window.addEventListener("hashchange", update);
  return () => window.removeEventListener("hashchange", update);
}

function selectedCategory() {
  return (
    categories.find((c) => window.location.hash === "#" + c.toLowerCase()) ??
    "LLM"
  );
}

export default function AIModelsPage() {
  const queryClient = useQueryClient();
  const toast = useToast();
  const activeCategory = useSyncExternalStore(
    subscribeCategory,
    selectedCategory,
    () => "LLM" as const
  );
  const search = useSearchSettings();
  const searchConfig = search.data?.config;
  const [configDialogOpen, setConfigDialogOpen] = useState(false);
  const [selectedProvider, setSelectedProvider] = useState<AIProvider | null>(
    null
  );
  const [editingConfig, setEditingConfig] = useState<UserConfig | null>(null);
  const [customProviderDialogOpen, setCustomProviderDialogOpen] =
    useState(false);
  const [editingProvider, setEditingProvider] = useState<AIProvider | null>(
    null
  );

  const {
    data: providersData,
    isLoading: providersLoading,
    isError: providersError,
  } = useQuery({
    queryKey: ["ai-providers"],
    queryFn: async () => {
      const res = await fetch("/api/ai-models/providers");
      if (!res.ok) throw new Error("读取服务列表失败");
      return res.json();
    },
  });

  const {
    data: configsData,
    isLoading: configsLoading,
    isError: configsError,
  } = useQuery({
    queryKey: ["ai-configs"],
    queryFn: async () => {
      const res = await fetch("/api/ai-models/configs");
      if (!res.ok) throw new Error("获取配置失败");
      return res.json();
    },
  });

  const { data: preferenceData } = useQuery({
    queryKey: ["ai-preferences"],
    queryFn: async () => {
      const res = await fetch("/api/ai-models/preferences");
      if (!res.ok) throw new Error("获取偏好失败");
      return res.json();
    },
  });

  const providers = providersData?.categories?.[activeCategory] || [];
  const configs = configsData?.configs || [];
  const preference = preferenceData?.preference;

  const getConfigForProvider = (providerId: string) => {
    return configs.find((c: UserConfig) => c.providerId === providerId);
  };

  // 没选过“改用这个”时，后台用最早接入的。只有一个就是它
  const enabled: UserConfig[] = configs.filter(
    (c: UserConfig) => c.provider.category === activeCategory && c.isEnabled
  );
  const inUse =
    enabled.find((c) => c.isDefault) ??
    (enabled.length === 1 ? enabled[0] : undefined);

  const mine = providers.filter((p: AIProvider) => getConfigForProvider(p.id));
  const others = providers.filter(
    (p: AIProvider) => !getConfigForProvider(p.id)
  );

  const openConfigDialog = (
    provider: AIProvider,
    existingConfig?: UserConfig
  ) => {
    setSelectedProvider(provider);
    setEditingConfig(existingConfig || null);
    setConfigDialogOpen(true);
  };

  const openCustomProviderDialog = (provider?: AIProvider) => {
    setEditingProvider(provider || null);
    setCustomProviderDialogOpen(true);
  };

  const deleteCustomProvider = async (provider: AIProvider) => {
    const ok = await toast.confirm(
      `确定删除「${provider.name}」吗？它的密钥和设置会一起删除。`
    );
    if (!ok) return;
    try {
      const res = await fetch(`/api/ai-models/providers/${provider.id}`, {
        method: "DELETE",
      });
      if (!res.ok) throw new Error("删除失败");
      queryClient.invalidateQueries({ queryKey: ["ai-providers"] });
      queryClient.invalidateQueries({ queryKey: ["ai-configs"] });
      toast.success("已删除");
    } catch {
      toast.error("删除失败");
    }
  };

  const card = (provider: AIProvider) => {
    const config = getConfigForProvider(provider.id);
    return (
      <ProviderCard
        key={provider.id}
        provider={provider}
        config={config}
        inUse={Boolean(config && config.id === inUse?.id)}
        onConfigure={() => openConfigDialog(provider, config)}
        onRefresh={() =>
          queryClient.invalidateQueries({ queryKey: ["ai-configs"] })
        }
        onEditProvider={
          provider.isCustom
            ? () => openCustomProviderDialog(provider)
            : undefined
        }
        onDeleteProvider={
          provider.isCustom ? () => deleteCustomProvider(provider) : undefined
        }
      />
    );
  };

  return (
    <div className="container mx-auto max-w-4xl px-4 py-6 sm:px-6 sm:py-8">
      <div className="mb-5">
        <h1 className="text-foreground mb-2 text-2xl font-bold">模型配置</h1>
        <p className="text-muted-foreground">
          每一类接入一个服务就能用。密钥加密保存，页面上只显示打码后的样子。
        </p>
      </div>

      <div className="bg-card mb-5 grid grid-cols-5 gap-1 rounded-lg p-1">
        {categories.map((category) => {
          const Icon = category === "SEARCH" ? Globe : categoryIcons[category];
          const label =
            category === "SEARCH" ? "联网搜索" : categoryLabels[category];
          const isActive = activeCategory === category;
          // 每一类都写明接没接，避免写完剧本到出视频时才发现没配
          const ready =
            category === "SEARCH"
              ? searchConfig?.isEnabled && searchConfig.testStatus === "SUCCESS"
              : configs.some(
                  (c: UserConfig) =>
                    c.provider.category === category && c.isEnabled
                );
          const loading =
            category === "SEARCH" ? search.isPending : configsLoading;
          return (
            <button
              key={category}
              type="button"
              onClick={() => {
                window.location.hash = category.toLowerCase();
              }}
              aria-pressed={isActive}
              aria-label={label}
              className={`flex min-h-14 flex-col items-center justify-center rounded-md px-1 py-2 text-sm transition ${
                isActive
                  ? "bg-primary text-primary-foreground"
                  : "text-muted-foreground hover:bg-secondary hover:text-foreground"
              }`}
            >
              <span className="flex items-center gap-1.5">
                <Icon size={16} className="hidden sm:block" />
                {label}
              </span>
              <span className="mt-0.5 text-xs">
                {loading
                  ? "…"
                  : ready
                    ? "已接入"
                    : category === "SEARCH"
                      ? "可不接"
                      : "没接入"}
              </span>
            </button>
          );
        })}
      </div>

      <div hidden={activeCategory !== "SEARCH"}>
        <SearchModelSettings query={search} />
      </div>
      {activeCategory !== "SEARCH" &&
        (providersLoading || configsLoading ? (
          <LoadingState />
        ) : providersError || configsError ? (
          <ErrorState
            message="模型配置加载失败，请重试"
            onRetry={() => {
              queryClient.invalidateQueries({ queryKey: ["ai-providers"] });
              queryClient.invalidateQueries({ queryKey: ["ai-configs"] });
            }}
          />
        ) : (
          <div className="space-y-5">
            {mine.length > 0 && <ul className="space-y-3">{mine.map(card)}</ul>}
            <details
              key={activeCategory}
              open={mine.length === 0}
              className="bg-card rounded-xl px-4 sm:px-5"
            >
              <summary className="min-h-12 cursor-pointer py-3 font-medium">
                {mine.length > 0
                  ? "接入其他服务"
                  : `选一个${categoryLabels[activeCategory]}服务接入`}
              </summary>
              <ul className="divide-border divide-y pb-2">
                {others.map(card)}
                <li className="flex items-center justify-between gap-3 py-3">
                  <div>
                    <h3 className="font-medium">自己的服务或中转站</h3>
                    <p className="text-muted-foreground mt-0.5 text-sm">
                      上面没有的服务，填接口地址就能加
                    </p>
                  </div>
                  <Button
                    type="button"
                    variant="outline"
                    className="h-11 shrink-0"
                    onClick={() => openCustomProviderDialog()}
                  >
                    添加
                  </Button>
                </li>
              </ul>
            </details>
          </div>
        ))}

      {["IMAGE", "VIDEO", "TTS"].includes(activeCategory) && (
        <ModelMetrics key={activeCategory} category={activeCategory} />
      )}

      {activeCategory === "IMAGE" && preference && (
        <details className="bg-card mt-6 rounded-xl px-4 pb-4 sm:px-5">
          <summary className="min-h-12 cursor-pointer pt-3 font-medium">
            更多设置
          </summary>
          <div className="mt-3">
            <PreferenceSettings preference={preference} />
          </div>
        </details>
      )}

      {configDialogOpen && selectedProvider && (
        <ConfigDialog
          provider={selectedProvider}
          existingConfig={editingConfig}
          useByDefault={!enabled.some((c) => c.isDefault)}
          onClose={() => {
            setConfigDialogOpen(false);
            setSelectedProvider(null);
            setEditingConfig(null);
          }}
          onSuccess={() => {
            queryClient.invalidateQueries({ queryKey: ["ai-configs"] });
            setConfigDialogOpen(false);
            setSelectedProvider(null);
            setEditingConfig(null);
          }}
        />
      )}

      {activeCategory !== "SEARCH" && customProviderDialogOpen && (
        <CustomProviderDialog
          category={activeCategory}
          existingProvider={editingProvider}
          onClose={() => {
            setCustomProviderDialogOpen(false);
            setEditingProvider(null);
          }}
          onSuccess={() => {
            queryClient.invalidateQueries({ queryKey: ["ai-providers"] });
            setCustomProviderDialogOpen(false);
            setEditingProvider(null);
          }}
        />
      )}
    </div>
  );
}
