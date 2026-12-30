import { createRoot } from "react-dom/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { ToastProvider } from "@/components/ui/toast";
import AIModelsPage from "@/app/(dashboard)/settings/ai-models/page";
import { ConfigDialog } from "@/app/(dashboard)/settings/ai-models/components/ConfigDialog";
import type {
  AIProvider,
  UserConfig,
} from "@/app/(dashboard)/settings/ai-models/components/types";
import "@/app/globals.css";
const testProvider = new URLSearchParams(location.search).get("provider");
const chatgpt = testProvider === "chatgpt";
const openai = testProvider === "openai" || chatgpt;
const model = chatgpt
  ? "gpt-tts"
  : openai
    ? "chatgpt-tts"
    : "grok-voice-latest";
const provider: AIProvider = {
  id: "tts-provider",
  name: openai ? "OpenAI TTS" : "grok",
  slug: openai ? "openai-tts" : "custom-grok",
  category: "TTS",
  description: null,
  baseUrl: chatgpt
    ? "https://chatgpt2api.cloudsentryai.com/v1"
    : openai
      ? "https://chatgpt2api.example/v1"
      : "https://grok2api.example/v1",
  apiProtocol: "openai",
  models: [
    {
      id: model,
      name: model,
    },
  ],
  configSchema: null,
};
if (new URLSearchParams(location.search).get("provider") === "search") {
  Object.assign(provider, {
    id: "search-provider",
    name: "共用搜索模型",
    slug: "custom-search",
    category: "LLM",
    baseUrl: "https://search.example/v1",
    apiProtocol: "openai",
    models: [{ id: "search-model", name: "搜索模型" }],
  });
}
const config: UserConfig = {
  id: "tts-config",
  providerId: provider.id,
  provider,
  selectedModel: provider.models[0].id,
  customBaseUrl: provider.baseUrl,
  apiProtocol: "openai",
  customModels: null,
  authType: "API_KEY",
  tokenExpiresAt: null,
  isEnabled: true,
  isDefault: true,
  testStatus: "FAILED",
  lastTestedAt: null,
  hasApiKey: true,
  apiKeyMasked: "test****only",
};
createRoot(document.getElementById("root")!).render(
  <ToastProvider>
    {testProvider === "settings" ? (
      <QueryClientProvider client={new QueryClient()}>
        <AIModelsPage />
      </QueryClientProvider>
    ) : (
      <ConfigDialog
        provider={provider}
        existingConfig={config}
        onClose={() => {}}
        onSuccess={() => {}}
      />
    )}
  </ToastProvider>
);
