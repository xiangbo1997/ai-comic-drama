import { createRoot } from "react-dom/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { WritingWorkspace } from "@/components/screenplay/WritingWorkspace";
import { WritingList } from "@/components/screenplay/WritingList";
import { NewWritingWorkspace } from "@/components/screenplay/NewWritingWorkspace";
import "@/app/globals.css";
const mode = new URLSearchParams(location.search).get("mode");
createRoot(document.getElementById("root")!).render(
  <QueryClientProvider
    client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}
  >
    {mode === "list" ? (
      <WritingList />
    ) : mode === "new" ? (
      <NewWritingWorkspace accountId="component" />
    ) : (
      <WritingWorkspace
        id={
          new URLSearchParams(location.search).get("workspace") ?? "writing-1"
        }
      />
    )}
  </QueryClientProvider>
);
