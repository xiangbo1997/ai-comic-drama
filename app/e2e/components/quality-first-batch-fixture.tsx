import { useState } from "react";
import { createRoot } from "react-dom/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { ToastProvider } from "@/components/ui/toast";
import { StoryboardTablePanel } from "@/app/(dashboard)/editor/[id]/components/StoryboardTablePanel";
import { ReviewReportSection } from "@/app/(dashboard)/editor/[id]/components/export-dialog/ReviewReportSection";
import { ExportVerificationSummary } from "@/components/export-verification-summary";
import { buildStoryboardSourceBasis } from "@/lib/storyboard-coverage";
import { useExport } from "@/app/(dashboard)/editor/[id]/hooks/use-export";
import type { ShortDramaScriptRecord } from "@/app/(dashboard)/editor/[id]/hooks/use-drama-script";
import "@/app/globals.css";

const doc = {
  filmTitle: "交接",
  scenes: Array.from({ length: 12 }, (_, i) => ({
    index: i + 1,
    title: `交接${i + 1}`,
    description: "阿宁把钥匙放在桌上",
    dialogue: null,
  })),
};
const table = {
  sourceBasis: buildStoryboardSourceBasis(doc),
  cells: Array.from({ length: 9 }, (_, i) => ({
    index: i + 1,
    sourceSceneIndex: i + 1,
    sceneTitle: `交接${i + 1}`,
    dialogue: null,
    shot: "近景·静止",
    closeup: "钥匙接触桌面",
    transition: "切",
  })),
};
function Fixture() {
  const [changed, setChanged] = useState(false);
  const { exportStatus, recoverExport } = useExport("quality-project");
  const script = {
    id: "script1",
    version: changed ? 2 : 1,
    scriptDoc: changed ? { ...doc, filmTitle: "修改后的交接" } : doc,
    storyboard: table,
  } as unknown as ShortDramaScriptRecord;
  return (
    <main className="mx-auto max-w-2xl p-2">
      <button onClick={() => setChanged(true)}>修改剧本</button>
      <StoryboardTablePanel projectId="quality-project" script={script} />
      <ReviewReportSection
        projectId="quality-project"
        onJumpToScene={() => {}}
        onClose={() => {}}
      />
      <button onClick={() => void recoverExport()}>恢复最近成片</button>
      {exportStatus.videoUrl && (
        <>
          <a href={exportStatus.videoUrl}>下载成片</a>
          <ExportVerificationSummary verification={exportStatus.verification} />
        </>
      )}
    </main>
  );
}
const client = new QueryClient({
  defaultOptions: { queries: { retry: false } },
});
createRoot(document.getElementById("root")!).render(
  <QueryClientProvider client={client}>
    <ToastProvider>
      <Fixture />
    </ToastProvider>
  </QueryClientProvider>
);
