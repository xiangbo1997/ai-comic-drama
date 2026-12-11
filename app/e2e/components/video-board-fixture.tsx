import { createRoot } from "react-dom/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { VideoBoardWorkspace } from "@/components/video-board/VideoBoardWorkspace";
import "@/app/globals.css";
const client = new QueryClient({
  defaultOptions: { queries: { retry: false } },
});
createRoot(document.getElementById("root")!).render(
  <QueryClientProvider client={client}>
    <VideoBoardWorkspace projectId="board-project" />
  </QueryClientProvider>
);
