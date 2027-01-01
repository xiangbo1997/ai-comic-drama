import { StoryboardHome } from "@/components/storyboard/StoryboardHome";
import { TimedStoryboardWorkspace } from "@/components/storyboard/TimedStoryboardWorkspace";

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
  if (!query.size) return <StoryboardHome />;
  return (
    <TimedStoryboardWorkspace
      query={query.toString()}
      initialEpisodeId={
        typeof values.episodeId === "string" ? values.episodeId : undefined
      }
      initialTool={typeof values.tool === "string" ? values.tool : undefined}
    />
  );
}
