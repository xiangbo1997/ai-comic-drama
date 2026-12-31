"use client";

import { useState, useSyncExternalStore } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Globe, Plus, Settings } from "lucide-react";
import type { AIProvider, UserConfig } from "./components/types";
import { categoryIcons, categoryLabels } from "./components/types";
import { ProviderCard } from "./components/ProviderCard";
import { ConfigDialog } from "./components/ConfigDialog";
import { ModelMetrics } from "@/components/ai-models/model-metrics";
import { PreferenceSettings } from "./components/PreferenceSettings";
import { CustomProviderDialog } from "./components/CustomProviderDialog";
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
      if (!res.ok) throw new Error("获取提供商失败");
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
      `确定要删除自定义提供商「${provider.name}」吗？相关配置也会被删除。`
    );
    if (!ok) return;
    try {
      const res = await fetch(`/api/ai-models/providers/${provider.id}`, {
        method: "DELETE",
      });
      if (!res.ok) throw new Error("删除失败");
      queryClient.invalidateQueries({ queryKey: ["ai-providers"] });
      queryClient.invalidateQueries({ queryKey: ["ai-configs"] });
      toast.success("提供商已删除");
    } catch {
      toast.error("删除失败");
    }
  };

  return (
    <div className="container mx-auto max-w-5xl px-3 py-6 sm:px-6 sm:py-8">
      <div className="mb-8">
        <h1 className="text-foreground mb-2 text-2xl font-bold">AI 模型配置</h1>
        <p className="text-muted-foreground">
          配置你的 AI 服务 API Key，选择默认模型
        </p>
      </div>

      <div className="bg-card mb-6 flex flex-wrap gap-1 rounded-lg p-1 lg:w-fit lg:gap-2">
        {categories.map((category) => {
          const Icon = category === "SEARCH" ? Globe : categoryIcons[category];
          const label =
            category === "SEARCH" ? "搜索模型" : categoryLabels[category];
          const isActive = activeCategory === category;
          // 分类级配置状态点：一眼看出哪个分类还没配默认模型，
          // 避免用户配好 LLM 就去创作、走到视频/TTS 步骤才发现没配
          const hasDefault =
            category === "SEARCH"
              ? searchConfig?.isEnabled && searchConfig.testStatus === "SUCCESS"
              : configs.some(
                  (c: UserConfig) =>
                    c.provider.category === category &&
                    c.isDefault &&
                    c.isEnabled
                );
          return (
            <button
              key={category}
              onClick={() => {
                window.location.hash = category.toLowerCase();
              }}
              aria-pressed={isActive}
              title={
                category === "SEARCH"
                  ? "配置联网搜索模型"
                  : hasDefault
                    ? `${label}已配置默认模型`
                    : `${label}尚未配置默认模型`
              }
              className={`flex min-h-10 flex-auto flex-col items-center justify-center gap-1 rounded-md px-1 py-2 text-xs transition sm:flex-row sm:px-2 sm:text-sm lg:gap-2 lg:px-4 lg:text-base ${
                isActive
                  ? "bg-primary text-primary-foreground"
                  : "text-muted-foreground hover:bg-secondary hover:text-foreground"
              }`}
            >
              <Icon size={18} />
              <span>{label}</span>
              <span
                className={`hidden h-1.5 w-1.5 rounded-full sm:inline-block ${
                  hasDefault ? "bg-green-400" : "bg-muted-foreground/40"
                }`}
                aria-hidden
              />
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
          <div className="space-y-4">
            {providers.map((provider: AIProvider) => {
              const config = getConfigForProvider(provider.id);
              return (
                <ProviderCard
                  key={provider.id}
                  provider={provider}
                  config={config}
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
                    provider.isCustom
                      ? () => deleteCustomProvider(provider)
                      : undefined
                  }
                />
              );
            })}

            <button
              onClick={() => openCustomProviderDialog()}
              className="border-border bg-card/50 text-muted-foreground hover:border-primary hover:bg-card hover:text-primary flex w-full items-center justify-center gap-2 rounded-xl border-2 border-dashed p-5 transition"
            >
              <Plus size={20} />
              <span>添加自定义提供商</span>
            </button>
          </div>
        ))}

      {["IMAGE", "VIDEO", "TTS"].includes(activeCategory) && (
        <ModelMetrics key={activeCategory} category={activeCategory} />
      )}

      {activeCategory !== "SEARCH" && preference && (
        <div className="bg-card mt-8 rounded-xl p-6">
          <h2 className="text-foreground mb-4 flex items-center gap-2 text-lg font-semibold">
            <Settings size={20} />
            生成策略
          </h2>
          <PreferenceSettings preference={preference} />
        </div>
      )}

      {configDialogOpen && selectedProvider && (
        <ConfigDialog
          provider={selectedProvider}
          existingConfig={editingConfig}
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
