import { TimedStoryboardWorkspace } from "@/components/storyboard/TimedStoryboardWorkspace";
import { ProjectWorkflowNav } from "@/components/project/ProjectWorkflowNav";

export default async function StoryboardPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const values = await searchParams;
  const query = new URLSearchParams();
  for (const key of ["project", "writing", "unitKey", "board", "version"]) {
    const value = values[key];
    if (typeof value === "string") query.set(key, value);
  }
  return (
    <>
      {query.get("project") && (
        <ProjectWorkflowNav
          projectId={query.get("project")!}
          active="storyboard"
        />
      )}
      <TimedStoryboardWorkspace
        query={query.toString()}
        initialEpisodeId={
          typeof values.episodeId === "string" ? values.episodeId : undefined
        }
        initialAssetSetId={
          typeof values.assetSet === "string" ? values.assetSet : undefined
        }
      />
    </>
  );
}
