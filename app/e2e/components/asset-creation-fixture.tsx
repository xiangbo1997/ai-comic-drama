import { createRoot } from "react-dom/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { AssetCreationWorkspace } from "@/components/assets/AssetCreationWorkspace";
import "@/app/globals.css";

const params = new URLSearchParams(location.search);
createRoot(document.getElementById("root")!).render(
  <QueryClientProvider
    client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}
  >
    <AssetCreationWorkspace
      userId="fixture-user"
      initialKind={params.get("kind") ?? undefined}
      initialAssetId={params.get("assetId") ?? undefined}
    />
  </QueryClientProvider>
);
