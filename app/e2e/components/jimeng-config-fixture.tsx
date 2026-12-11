import { createRoot } from "react-dom/client";
import { useState } from "react";
import { CustomProviderDialog } from "@/app/(dashboard)/settings/ai-models/components/CustomProviderDialog";
import { ToastProvider } from "@/components/ui/toast";
import { ConfigDialog } from "@/app/(dashboard)/settings/ai-models/components/ConfigDialog";
import type { AIProvider } from "@/app/(dashboard)/settings/ai-models/components/types";
import "@/app/globals.css";
const provider: AIProvider = {
  id: "jimeng-provider",
  name: "即梦视频",
  slug: "jimeng-cli",
  category: "VIDEO",
  description: null,
  baseUrl: null,
  apiProtocol: "jimeng-cli",
  configSchema: null,
  models: [{ id: "seedance2.0_fast_vision", name: "Seedance 2.0 Fast" }],
};
function Fixture() {
  const [creating, setCreating] = useState(
    new URLSearchParams(location.search).has("new")
  );
  return creating ? (
    <CustomProviderDialog
      category="VIDEO"
      existingProvider={null}
      onClose={() => {}}
      onSuccess={() => setCreating(false)}
    />
  ) : (
    <ConfigDialog
      provider={provider}
      existingConfig={null}
      onClose={() => {}}
      onSuccess={() => {}}
    />
  );
}
createRoot(document.getElementById("root")!).render(
  <ToastProvider>
    <Fixture />
  </ToastProvider>
);
