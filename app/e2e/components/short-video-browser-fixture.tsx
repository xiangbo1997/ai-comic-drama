import { createRoot } from "react-dom/client";
import { BrowserAccounts } from "@/components/short-video/browser-accounts";
import "@/app/globals.css";
createRoot(document.getElementById("root")!).render(
  <div className="p-4">
    <BrowserAccounts />
  </div>
);
