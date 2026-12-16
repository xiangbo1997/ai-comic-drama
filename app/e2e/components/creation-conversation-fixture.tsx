import { createRoot } from "react-dom/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { CreationAgentWorkspace } from "@/components/creation-agent/CreationAgentWorkspace";
import "@/app/globals.css";

const client = new QueryClient({
  defaultOptions: { queries: { retry: false } },
});
createRoot(document.getElementById("root")!).render(
  <QueryClientProvider client={client}>
    <CreationAgentWorkspace accountId="creation-conversation-test" />
  </QueryClientProvider>
);
