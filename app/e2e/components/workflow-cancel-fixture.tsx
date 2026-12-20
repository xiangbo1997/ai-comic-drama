import { createRoot } from "react-dom/client";
import { WorkflowPanel } from "@/app/(dashboard)/editor/[id]/components/WorkflowPanel";
import { useWorkflow } from "@/app/(dashboard)/editor/[id]/hooks/use-workflow";
import "../../src/app/globals.css";

function Fixture() {
  const workflow = useWorkflow("fixture-project");
  return (
    <main>
      <button onClick={() => void workflow.start("创作一部用于测试的漫剧")}>
        开始制作
      </button>
      <WorkflowPanel {...workflow} onCancel={workflow.cancel} />
    </main>
  );
}

createRoot(document.getElementById("root")!).render(<Fixture />);
