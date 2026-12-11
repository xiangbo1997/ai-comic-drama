import { createRoot } from "react-dom/client";
import { ShortVideoAutomations } from "@/components/short-video/automations";
import "@/app/globals.css";
createRoot(document.getElementById("root")!).render(
  <ShortVideoAutomations
    legacy={new URL(location.href).searchParams.has("legacy")}
  />
);
