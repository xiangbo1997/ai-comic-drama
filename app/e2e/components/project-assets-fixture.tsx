import { createRoot } from "react-dom/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { AssetsWorkspace } from "@/components/assets/AssetsWorkspace";
import { AssetSetsLibrary } from "@/components/assets/AssetSetsLibrary";
import { ScriptIntakeWorkspace } from "@/components/assets/ScriptIntakeWorkspace";
import { TimedStoryboardWorkspace } from "@/components/storyboard/TimedStoryboardWorkspace";
import { ToastProvider } from "@/components/ui/toast";
import "@/app/globals.css";

const params = new URLSearchParams(location.search);
const project = { id: "play-1", title: "老字号" };
const kind = params.get("kind") === "location" ? "location" : "prop";
createRoot(document.getElementById("root")!).render(
  <QueryClientProvider
    client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}
  >
    {params.get("mode") === "storyboard" ? (
      <ToastProvider>
        <TimedStoryboardWorkspace query={`project=${project.id}`} />
      </ToastProvider>
    ) : params.get("mode") === "sets" ? (
      <AssetSetsLibrary />
    ) : params.get("mode") === "intake" ? (
      <ScriptIntakeWorkspace
        workspaceProjectId={project.id}
        initialTaskId={params.get("task") ?? undefined}
      />
    ) : (
      <AssetsWorkspace projectWorkspace={project} initialKind={kind} />
    )}
  </QueryClientProvider>
);
