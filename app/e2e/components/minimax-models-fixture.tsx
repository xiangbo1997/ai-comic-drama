import { createRoot } from "react-dom/client";
import { ToastProvider } from "@/components/ui/toast";
import { ConfigDialog } from "@/app/(dashboard)/settings/ai-models/components/ConfigDialog";
import type {
  AIProvider,
  UserConfig,
} from "@/app/(dashboard)/settings/ai-models/components/types";
import "@/app/globals.css";
const query = new URLSearchParams(location.search);
const provider: AIProvider = {
  id: "minimax-provider",
  name: "MiniMax2API 视频",
  slug: query.has("custom") ? "custom-minimax" : "minimax2api",
  category: "VIDEO",
  description: null,
  baseUrl: "https://minimax2api.cloudsentryai.com/v1",
  apiProtocol: "minimax2api",
  models: [
    { id: "minimax-h3-max", name: "H3 Max · 原生声音" },
    { id: "minimax-h3", name: "H3 · 多图参考" },
  ],
  configSchema: {
    fields: [
      { key: "apiKey", label: "API Key", type: "password", required: true },
      {
        key: "resolution",
        label: "视频分辨率（H3 Max:480P/768P；H3:768P/2K）",
        type: "text",
        required: false,
      },
    ],
  },
};
const config: UserConfig = {
  id: "kling-config",
  providerId: provider.id,
  provider,
  selectedModel: "minimax-h3-max",
  customBaseUrl: null,
  apiProtocol: null,
  customModels: null,
  authType: "API_KEY",
  tokenExpiresAt: null,
  isEnabled: true,
  isDefault: true,
  testStatus: null,
  lastTestedAt: null,
  hasApiKey: true,
  apiKeyMasked: "save****-key",
};
createRoot(document.getElementById("root")!).render(
  <ToastProvider>
    <ConfigDialog
      provider={provider}
      existingConfig={query.has("edit") ? config : null}
      onClose={() => {}}
      onSuccess={() => {}}
    />
  </ToastProvider>
);
