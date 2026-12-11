import { createRoot } from "react-dom/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { ProducerWizardDialog } from "@/app/(dashboard)/projects/components/ProducerWizardDialog";
import "@/app/globals.css";
createRoot(document.getElementById("root")!).render(
  <QueryClientProvider
    client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}
  >
    <ProducerWizardDialog
      onClose={() => {
        document.body.dataset.closed = "true";
      }}
    />
  </QueryClientProvider>
);
