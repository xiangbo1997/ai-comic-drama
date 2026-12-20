import { createRoot } from "react-dom/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { ScreenplaySeriesWorkspace } from "@/components/screenplay/ScreenplaySeriesWorkspace";
import "@/app/globals.css";

createRoot(document.getElementById("root")!).render(
  <QueryClientProvider client={new QueryClient()}>
    <ScreenplaySeriesWorkspace workspaceId="writing-1" accountId="writer" />
  </QueryClientProvider>
);
