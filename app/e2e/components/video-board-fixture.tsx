import { ToastProvider } from "@/components/ui/toast";
import { createRoot } from "react-dom/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { VideoBoardWorkspace } from "@/components/video-board/VideoBoardWorkspace";
import "@/app/globals.css";
const client = new QueryClient({
  defaultOptions: { queries: { retry: false } },
});
createRoot(document.getElementById("root")!).render(
  <QueryClientProvider client={client}>
    <ToastProvider>
      <VideoBoardWorkspace
        projectId={
          new URLSearchParams(location.search).get("workspace") ===
          "video-generation"
            ? "video-generation-board-project"
            : "board-project"
        }
      />
    </ToastProvider>
  </QueryClientProvider>
);
