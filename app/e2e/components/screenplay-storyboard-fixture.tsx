import { createRoot } from "react-dom/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { TimedStoryboardWorkspace } from "@/components/storyboard/TimedStoryboardWorkspace";
import { StoryboardHome } from "@/components/storyboard/StoryboardHome";
import "@/app/globals.css";

const params = new URLSearchParams(location.search);
createRoot(document.getElementById("root")!).render(
  <QueryClientProvider client={new QueryClient()}>
    {params.has("home") ? (
      <StoryboardHome />
    ) : (
      <TimedStoryboardWorkspace query={params.get("scope") ?? ""} />
    )}
  </QueryClientProvider>
);
