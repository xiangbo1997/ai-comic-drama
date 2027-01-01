import { createRoot } from "react-dom/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { AssetCreationWorkspace } from "@/components/assets/AssetCreationWorkspace";
import { AssetsHome } from "@/components/assets/AssetsHome";
import "@/app/globals.css";

createRoot(document.getElementById("root")!).render(
  <QueryClientProvider
    client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}
  >
    {new URLSearchParams(location.search).get("page") === "all" ? (
      <AssetsHome tab="all" tool="import" />
    ) : (
      <AssetCreationWorkspace userId="fixture-user" />
    )}
  </QueryClientProvider>
);
