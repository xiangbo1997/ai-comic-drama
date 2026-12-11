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
      initialProjectId={params.get("projectId") ?? undefined}
      initialScope={params.get("scope") ?? undefined}
      initialVersion={params.get("version") ?? undefined}
      initialEpisodeId={params.get("episodeId") ?? undefined}
      initialKind={params.get("kind") ?? undefined}
      initialAssetId={params.get("assetId") ?? undefined}
    />
  </QueryClientProvider>
);
