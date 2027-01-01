import { createRoot } from "react-dom/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { AssetCreationWorkspace } from "@/components/assets/AssetCreationWorkspace";
import "@/app/globals.css";

createRoot(document.getElementById("root")!).render(
  <QueryClientProvider
    client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}
  >
    <AssetCreationWorkspace userId="fixture-user" />
  </QueryClientProvider>
);
