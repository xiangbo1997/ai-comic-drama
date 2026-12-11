import { useState } from "react";
import { createRoot } from "react-dom/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { StoryboardSegmentVideo } from "@/components/storyboard/StoryboardSegmentVideo";
import "@/app/globals.css";

function SegmentVideoFixture() {
  const params = new URLSearchParams(window.location.search);
  const [configId, setConfigId] = useState<string | undefined>("seedance");
  const [sceneId, setSceneId] = useState(params.has("long") ? "long" : "s1");

  return (
    <main className="mx-auto max-w-5xl p-2 md:p-5">
      <StoryboardSegmentVideo
        projectId="video"
        sceneId={sceneId}
        configId={configId}
        onConfigChange={setConfigId}
        onChoose={setSceneId}
        onOpenShot={() => {}}
      />
    </main>
  );
}

const client = new QueryClient({
  defaultOptions: { queries: { retry: false } },
});

createRoot(document.getElementById("root")!).render(
  <QueryClientProvider client={client}>
    <SegmentVideoFixture />
  </QueryClientProvider>
);
