import { createRoot } from "react-dom/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { MembershipCard } from "@/app/(dashboard)/credits/components/MembershipCard";
import { ModelMetrics } from "@/components/ai-models/model-metrics";
import "@/app/globals.css";

const client = new QueryClient({
  defaultOptions: { queries: { retry: false } },
});

createRoot(document.getElementById("root")!).render(
  <QueryClientProvider client={client}>
    <main className="p-4">
      <MembershipCard />
      <ModelMetrics category="VIDEO" />
      <div style={{ height: 1200 }} />
      <h2 id="membership-plans">会员订阅</h2>
    </main>
  </QueryClientProvider>
);
