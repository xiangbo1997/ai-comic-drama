import { createRoot } from "react-dom/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { ProjectOverviewPanel } from "@/components/project-overview/ProjectOverviewPanel";
import "@/app/globals.css";

const client = new QueryClient({
  defaultOptions: { queries: { retry: false } },
});

createRoot(document.getElementById("root")!).render(
  <QueryClientProvider client={client}>
    <ProjectOverviewPanel projectId="overview-project" />
  </QueryClientProvider>
);
