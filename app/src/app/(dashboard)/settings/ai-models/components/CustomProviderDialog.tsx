"use client";

import { useState } from "react";
import { Loader2, Plus, X, AlertTriangle } from "lucide-react";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
} from "@/components/ui/dialog";
import type { AICategory, AIProvider } from "./types";
import {
  API_PROTOCOLS,
  categoryLabels,
  getProtocolsForCategory,
  normalizeBaseUrl,
  generateUrlPreview,
} from "./types";
import { useToast } from "@/components/ui/toast";
import { JIMENG_VIDEO_MODELS } from "@/lib/jimeng-cli-settings";

interface CustomProviderDialogProps {
  category: AICategory;
  existingProvider: AIProvider | null;
  onClose: () => void;
  onSuccess: () => void;
}

export function CustomProviderDialog({
  category,
  existingProvider,
  onClose,
  onSuccess,
}: CustomProviderDialogProps) {
  const toast = useToast();
  const [name, setName] = useState(existingProvider?.name || "");
  const [description, setDescription] = useState(
    existingProvider?.description || ""
  );
  const [baseUrl, setBaseUrl] = useState(existingProvider?.baseUrl || "");
  const [apiProtocol, setApiProtocol] = useState(
    existingProvider?.apiProtocol || "openai"
  );
  const [models, setModels] = useState<Array<{ id: string; name: string }>>(
    (existingProvider?.models as Array<{ id: string; name: string }>) || []
  );
  const [saving, setSaving] = useState(false);

  const [newModelId, setNewModelId] = useState("");
  const [newModelName, setNewModelName] = useState("");

  const isJimengCli = apiProtocol === "jimeng-cli";
  const cliModels = Object.keys(JIMENG_VIDEO_MODELS).map((id) => ({
    id,
    name:
      id === "seedance2.0_fast_vision"
        ? "Seedance 2.0 Fast"
        : "Seedance 2.5 Flash",
  }));
  const urlValidation =
    !isJimengCli && baseUrl ? normalizeBaseUrl(baseUrl) : null;
  const currentProtocol = API_PROTOCOLS.find((p) => p.id === apiProtocol);

  // 已填写但还没点添加的模型也要算进去，否则直接保存会静默丢掉。
  const withPendingModel = () => {
    const id = newModelId.trim();
    if (!id || models.some((model) => model.id === id)) return models;
    return [...models, { id, name: newModelName.trim() || id }];
  };
  const handleAddModel = () => {
    setModels(withPendingModel());
    setNewModelId("");
    setNewModelName("");
  };

  const handleRemoveModel = (index: number) => {
    setModels(models.filter((_, i) => i !== index));
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();

    if (!name.trim()) {
      toast.warning("请输入提供商名称");
      return;
    }

    if (!isJimengCli && !baseUrl.trim()) {
      toast.warning("请输入 API 基础地址");
      return;
    }

    setSaving(true);

    try {
      const body = {
        name: name.trim(),
        category,
        description: description.trim() || null,
        baseUrl: isJimengCli
          ? null
          : urlValidation?.normalized || baseUrl.trim(),
        apiProtocol,
        models: isJimengCli ? cliModels : withPendingModel(),
      };

      const url = existingProvider
        ? `/api/ai-models/providers/${existingProvider.id}`
        : "/api/ai-models/providers";
      const method = existingProvider ? "PUT" : "POST";

      const res = await fetch(url, {
        method,
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });

      if (!res.ok) {
        const data = await res.json();
        throw new Error(data.error || "保存失败");
      }

      onSuccess();
      toast.success("已保存");
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "保存失败");
    } finally {
      setSaving(false);
    }
  };

  // 组件仅在父级为真时挂载，故恒为打开；关闭统一走 onClose。
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
    >
      <DialogContent className="flex max-h-[90vh] max-w-lg flex-col p-0">
        <DialogHeader className="border-border shrink-0 border-b p-6 text-left">
          <DialogTitle className="text-foreground text-xl">
            {existingProvider ? "编辑" : "添加"}自定义提供商
          </DialogTitle>
          <DialogDescription>
            添加到「{categoryLabels[category]}」分类
          </DialogDescription>
        </DialogHeader>

        <form
          onSubmit={handleSubmit}
          className="flex-1 space-y-4 overflow-y-auto p-6"
        >
          <div>
            <label className="text-muted-foreground mb-1 block text-sm">
              提供商名称 <span className="text-red-400">*</span>
            </label>
            <input
              type="text"
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="如：我的中转站"
              className="bg-secondary text-foreground placeholder-muted-foreground focus:ring-primary w-full rounded-lg px-4 py-2 focus:ring-2 focus:outline-none"
            />
          </div>

          <div>
            <label className="text-muted-foreground mb-1 block text-sm">
              描述
            </label>
            <input
              type="text"
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              placeholder="简短描述（可选）"
              className="bg-secondary text-foreground placeholder-muted-foreground focus:ring-primary w-full rounded-lg px-4 py-2 focus:ring-2 focus:outline-none"
            />
          </div>

          <div>
            <label className="text-muted-foreground mb-1 block text-sm">
              API 协议
            </label>
            {(() => {
              const availableProtocols = getProtocolsForCategory(category);
              if (availableProtocols.length <= 1) {
                const protocol = availableProtocols[0] || API_PROTOCOLS[0];
                return (
                  <div className="bg-secondary/50 text-muted-foreground w-full rounded-lg px-4 py-2">
                    {protocol.name}
                    <span className="text-muted-foreground ml-2 text-xs">
                      (该分类仅支持此协议)
                    </span>
                  </div>
                );
              }
              return (
                <select
                  aria-label="API 协议"
                  disabled={saving}
                  value={apiProtocol}
                  onChange={(e) => setApiProtocol(e.target.value)}
                  className="bg-secondary text-foreground focus:ring-primary w-full rounded-lg px-4 py-2 focus:ring-2 focus:outline-none"
                >
                  {availableProtocols.map((protocol) => (
                    <option key={protocol.id} value={protocol.id}>
                      {protocol.name}
                    </option>
                  ))}
                </select>
              );
            })()}
            {currentProtocol && (
              <p className="text-muted-foreground mt-1 text-xs">
                {currentProtocol.description}
              </p>
            )}
          </div>

          {isJimengCli ? (
            <div className="border-primary/20 bg-primary/10 space-y-2 rounded-lg border p-3 text-sm">
              <p>
                无需 API 地址或 API
                Key。创建后使用服务器已授权账号，并由管理员绑定当前网站账号。
              </p>
              <p className="text-muted-foreground text-xs">
                此通道目前用于视频画板的参考图模式。逐镜和按段生成暂不可用。
              </p>
            </div>
          ) : (
            <div>
              <label className="text-muted-foreground mb-1 block text-sm">
                API 基础地址 <span className="text-red-400">*</span>
              </label>
              <input
                type="url"
                value={baseUrl}
                onChange={(e) => setBaseUrl(e.target.value)}
                placeholder={
                  currentProtocol?.defaultBaseUrl ||
                  "https://api.example.com/v1"
                }
                className="bg-secondary text-foreground placeholder-muted-foreground focus:ring-primary w-full rounded-lg px-4 py-2 focus:ring-2 focus:outline-none"
              />

              {urlValidation && urlValidation.warnings.length > 0 && (
                <div className="mt-2 rounded-lg border border-yellow-500/30 bg-yellow-500/20 p-2">
                  <div className="flex items-start gap-2">
                    <AlertTriangle
                      size={14}
                      className="mt-0.5 flex-shrink-0 text-yellow-400"
                    />
                    <div className="space-y-1 text-xs text-yellow-300">
                      {urlValidation.warnings.map((warning, i) => (
                        <p key={i}>{warning}</p>
                      ))}
                    </div>
                  </div>
                </div>
              )}

              {baseUrl && currentProtocol && (
                <div className="bg-secondary/50 mt-2 rounded-lg p-2">
                  <p className="text-muted-foreground mb-1 text-xs">
                    API 地址预览：
                  </p>
                  <code className="bg-card rounded px-2 py-0.5 text-xs break-all text-green-400">
                    {generateUrlPreview(
                      baseUrl,
                      currentProtocol,
                      category,
                      "main"
                    )}
                  </code>
                </div>
              )}
            </div>
          )}

          {isJimengCli ? (
            <div className="text-sm">
              <p className="text-muted-foreground mb-1">预置视频模型</p>
              <p>{cliModels.map((model) => model.name).join("、")}</p>
            </div>
          ) : (
            <div>
              <label className="text-muted-foreground mb-1 block text-sm">
                预置模型
              </label>
              <p className="text-muted-foreground mb-2 text-xs">
                添加常用模型，方便后续快速选择
              </p>

              {models.length > 0 && (
                <div className="mb-3 space-y-1">
                  {models.map((model, index) => (
                    <div
                      key={index}
                      className="bg-secondary/50 flex items-center gap-2 rounded p-2 text-sm"
                    >
                      <span className="text-foreground flex-1 truncate">
                        {model.name}
                      </span>
                      <code className="bg-secondary text-muted-foreground rounded px-1.5 py-0.5 text-xs">
                        {model.id}
                      </code>
                      <button
                        type="button"
                        onClick={() => handleRemoveModel(index)}
                        className="text-muted-foreground p-1 hover:text-red-400"
                      >
                        <X size={14} />
                      </button>
                    </div>
                  ))}
                </div>
              )}

              <div className="flex gap-2">
                <input
                  type="text"
                  value={newModelId}
                  onChange={(e) => setNewModelId(e.target.value)}
                  placeholder="模型 ID"
                  className="bg-secondary text-foreground placeholder-muted-foreground focus:ring-primary flex-1 rounded px-3 py-1.5 text-sm focus:ring-1 focus:outline-none"
                />
                <input
                  type="text"
                  value={newModelName}
                  onChange={(e) => setNewModelName(e.target.value)}
                  placeholder="显示名称（可选）"
                  className="bg-secondary text-foreground placeholder-muted-foreground focus:ring-primary flex-1 rounded px-3 py-1.5 text-sm focus:ring-1 focus:outline-none"
                />
                <button
                  type="button"
                  onClick={handleAddModel}
                  aria-label="添加模型"
                  disabled={!newModelId.trim()}
                  className="bg-secondary text-foreground hover:bg-secondary/80 rounded px-3 py-1.5 text-sm disabled:cursor-not-allowed disabled:opacity-50"
                >
                  <Plus size={16} aria-hidden="true" />
                </button>
              </div>
            </div>
          )}

          <div className="flex gap-3 pt-4">
            <button
              type="button"
              onClick={onClose}
              className="bg-secondary text-foreground hover:bg-secondary/80 rounded-lg px-4 py-2 transition"
            >
              取消
            </button>
            <button
              type="submit"
              disabled={saving}
              aria-busy={saving || undefined}
              className="bg-primary text-foreground hover:bg-primary/90 flex flex-1 items-center justify-center gap-2 rounded-lg px-4 py-2 transition disabled:opacity-50"
            >
              {saving && <Loader2 size={16} className="animate-spin" />}
              {saving
                ? existingProvider
                  ? "正在保存提供商…"
                  : "正在创建提供商…"
                : existingProvider
                  ? "保存修改"
                  : "创建提供商"}
            </button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  );
}
