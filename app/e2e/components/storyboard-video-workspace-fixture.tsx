import { createRoot } from "react-dom/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { StoryboardVideoWorkspace } from "@/app/(dashboard)/editor/[id]/components/StoryboardVideoWorkspace";
import { ToastProvider } from "@/components/ui/toast";
import {
  modelConfigs,
  projectId,
  sampleProject,
  storyboard,
} from "./storyboard-video-workspace-data";
import "@/app/globals.css";

const preview = new URLSearchParams(location.search).has("preview");
const client = new QueryClient({
  defaultOptions: { queries: { retry: false } },
});

if (preview) {
  const project = sampleProject();
  project.scenes[0].imageUrl =
    "data:image/gif;base64,R0lGODlhAQABAPAAAL++sgAAACH5BAAAAAAALAAAAAABAAEAAAICRAEAOw==";
  for (const [queryKey, data] of [
    [["project", projectId], project],
    [["video-storyboard", projectId], storyboard],
    [["ai-configs"], modelConfigs],
  ] as const) {
    client.setQueryDefaults(queryKey, { staleTime: Infinity });
    client.setQueryData(queryKey, data);
  }
}

createRoot(document.getElementById("root")!).render(
  <QueryClientProvider client={client}>
    <ToastProvider>
      <StoryboardVideoWorkspace projectId={projectId} />
    </ToastProvider>
  </QueryClientProvider>
);
