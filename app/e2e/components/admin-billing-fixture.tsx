import { createRoot } from "react-dom/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import AdminBillingPage from "@/app/(dashboard)/admin/billing/page";
import AdminShell from "@/app/(dashboard)/admin/admin-shell";
import "@/app/globals.css";

const client = new QueryClient({
  defaultOptions: { queries: { retry: false } },
});

createRoot(document.getElementById("root")!).render(
  <QueryClientProvider client={client}>
    <AdminShell role="ADMIN">
      <AdminBillingPage />
    </AdminShell>
  </QueryClientProvider>
);
