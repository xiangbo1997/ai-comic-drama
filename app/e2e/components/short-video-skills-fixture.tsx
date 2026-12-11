import { createRoot } from "react-dom/client";
import { ShortVideoNavigation } from "@/components/short-video/navigation";
import { ShortVideoSkillLibrary } from "@/components/short-video/skill-library";
import "@/app/globals.css";

createRoot(document.getElementById("root")!).render(
  <main className="mx-auto max-w-7xl space-y-5 p-4">
    <ShortVideoNavigation />
    <ShortVideoSkillLibrary />
  </main>
);
