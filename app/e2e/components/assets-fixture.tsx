import { EpisodeListPanel } from "@/components/assets/EpisodeListPanel";
import { createRoot } from "react-dom/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { AssetsWorkspace } from "@/components/assets/AssetsWorkspace";
import { SceneAssetPanel } from "@/components/assets/SceneAssetPanel";
import "@/app/globals.css";

createRoot(document.getElementById("root")!).render(
  <QueryClientProvider
    client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}
  >
    {new URLSearchParams(location.search).get("workspace") ? (
      <main className="mx-auto max-w-4xl px-3 py-6">
        <h1 className="mb-4 text-xl font-semibold">素材库 · 旧围裙</h1>
        <EpisodeListPanel
          workspaceId={new URLSearchParams(location.search).get("workspace")!}
          episode={1}
        />
      </main>
    ) : new URLSearchParams(location.search).get("mode") === "scene" ? (
      <div className="mx-auto max-w-md p-4">
        <SceneAssetPanel
          sceneId="scene-1"
          projectId="project-1"
          sceneNumber={1}
          aspectRatio="9:16"
        />
      </div>
    ) : (
      <AssetsWorkspace
        initialAssetId={
          new URLSearchParams(location.search).get("assetId") ?? undefined
        }
      />
    )}
  </QueryClientProvider>
);
