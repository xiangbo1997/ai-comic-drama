import { ToastProvider } from "@/components/ui/toast";
import { createRoot } from "react-dom/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { EditStudio } from "@/components/video-edit/EditStudio";
import "@/app/globals.css";

createRoot(document.getElementById("root")!).render(
  <QueryClientProvider
    client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}
  >
    <ToastProvider>
      <EditStudio projectId="video-edit-fixture" />
    </ToastProvider>
  </QueryClientProvider>
);
