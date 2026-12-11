import { createRoot } from "react-dom/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { VideoEditWorkspace } from "@/app/(dashboard)/editor/[id]/video-edit/workspace";
import "@/app/globals.css";

createRoot(document.getElementById("root")!).render(
  <QueryClientProvider
    client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}
  >
    <VideoEditWorkspace projectId="video-edit-fixture" />
  </QueryClientProvider>
);
