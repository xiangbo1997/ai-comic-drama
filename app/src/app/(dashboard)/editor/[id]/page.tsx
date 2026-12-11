import { Suspense } from "react";
import { EditorSkeleton } from "@/components/ui/query-state";
import { VideoBoardWorkspace } from "@/components/video-board/VideoBoardWorkspace";
import { StoryboardVideoWorkspace } from "./components/StoryboardVideoWorkspace";

export default async function EditorPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ legacy?: string; workspace?: string }>;
}) {
  const { id } = await params;
  const query = await searchParams;
  if (query.legacy === "1") {
    const { default: LegacyEditor } = await import("./LegacyEditor");
    return (
      <Suspense fallback={<EditorSkeleton />}>
        <LegacyEditor />
      </Suspense>
    );
  }
  return (
    <Suspense fallback={<EditorSkeleton />}>
      {query.workspace === "shots" ? (
        <StoryboardVideoWorkspace key={id} projectId={id} />
      ) : (
        <VideoBoardWorkspace key={id} projectId={id} />
      )}
    </Suspense>
  );
}
