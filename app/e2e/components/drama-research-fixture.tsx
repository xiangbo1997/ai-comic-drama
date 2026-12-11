import { useState } from "react";
import { createRoot } from "react-dom/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { ToastProvider } from "@/components/ui/toast";
import { DramaScriptPanel } from "@/app/(dashboard)/editor/[id]/components/DramaScriptPanel";
import { ProjectDramaWorkspace } from "@/components/screenplay/ProjectDramaWorkspace";
import type { ProjectDetail } from "@/types";
import "@/app/globals.css";
const client = new QueryClient({
  defaultOptions: { queries: { retry: false } },
});
function Fixture() {
  const [genre, setGenre] = useState("家庭逆袭");
  const [style, setStyle] = useState("realistic");
  const project = {
    id: "drama-project",
    title: "账本",
    style,
    aspectRatio: "9:16",
    generationParams: { genre },
    characters: [],
    scenes: [],
    series: { worldview: "一家即将关门的老饭店", protagonist: "林秀兰" },
  } as unknown as ProjectDetail;
  return (
    <main className="mx-auto max-w-2xl">
      <button onClick={() => setGenre("悬疑")}>更换题材</button>
      <button onClick={() => setStyle("anime")}>更换画风</button>
      <DramaScriptPanel
        projectId={project.id}
        project={project}
        onApplyToScenes={(scenes) => {
          document.body.dataset.applied = String(scenes.length);
        }}
        onApplyAsInput={() => {
          document.body.dataset.appliedInput = "true";
        }}
      />
    </main>
  );
}
const mode = new URLSearchParams(window.location.search).get("mode");
createRoot(document.getElementById("root")!).render(
  <QueryClientProvider client={client}>
    <ToastProvider>
      {mode === "writing" || mode === "storyboard" ? (
        <ProjectDramaWorkspace projectId="drama-project" mode={mode} />
      ) : (
        <Fixture />
      )}
    </ToastProvider>
  </QueryClientProvider>
);
